// MCP 端点（/mcp）：官方 SDK v2 无状态模式，每个请求按令牌档位新建一个 server。
// 只调用账本服务的现有查询，不直接写表；鉴权失败、来源不合法、限流都在交给 SDK 之前处理。
import { createMcpHandler, McpServer, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo, type CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { isIsoDate } from '../../shared/dates.ts';
import { toMajor, type Currency } from '../../shared/money.ts';
import type { DB } from '../db/index.ts';
import { logger } from '../logger.ts';
import { findApiToken, touchApiToken, type ApiTokenInfo } from '../services/api-tokens.ts';
import { RuleError } from '../services/errors.ts';
import { AI_CONFIRM_MAX, AI_SUBMIT_MAX, ATTACHMENT_NAME_MAX, ATTACHMENTS_PER_DRAFT, CATEGORY_NAME_MAX, IDEMPOTENCY_KEY_MAX, IDEMPOTENCY_KEY_MIN, MERCHANT_ALIAS_MAX, SOURCE_NOTE_MAX, type AiProposal, type AiSubmitMeta, type LedgerService } from '../services/ledger.ts';
import { msg } from '../services/messages.ts';

export const MCP_RATE_PER_MINUTE = 60;
const VERSION = '1.0.0';

export interface McpRouteDeps {
  db: DB;
  now: () => Date;
  ledgerFor: (userId: string, ledgerId: string) => LedgerService;
  /** 附件以 base64 内联上传（约膨胀 4/3），请求体上限按上传上限放大，另留 64 KiB 给 JSON 外壳 */
  maxUploadBytes: number;
}

const TX_PAGE_MAX = 200;
const TX_PAGE_DEFAULT = 50;

const json = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const fail = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] });
const amount = (minor: number, cur: Currency) => toMajor(minor, cur).toFixed(cur === 'JPY' ? 0 : 2);

/**
 * 宽松参数：类型不对的值换成 null 放行，由 badParam 返回中文错误（否则 SDK 直接回英文校验信息）；
 * 发给客户端的 JSON Schema 仍是原类型，default 置空免得被当成默认值 null。
 */
const lenient = <T extends z.ZodType>(schema: T, description: string) => schema.optional().catch(null as never).meta({ description, default: undefined });
const REQUIRED = new WeakSet<z.ZodType>();
/**
 * 必填参数：解析同 lenient（缺失为 undefined、传了但不合法为 null），badParam 据此分别报「必填」与类型错误；
 * 按缺失与否换值的 catch 转不成 JSON Schema，所以由 toolArgs 在对象上补 required 列表发给客户端
 */
const required = <T extends z.ZodType>(schema: T, description: string) => {
  const s = lenient(schema, description);
  REQUIRED.add(s);
  // 类型上仍按必填：badParam 已挡住缺失与不合法的值，处理函数拿到的一定是原类型
  return s as unknown as z.ZodCatch<T>;
};
/** 工具参数对象：保留未知参数交给 badParam 报错，并把 required() 标记的参数写进 JSON Schema 的 required */
const toolArgs = <S extends Record<string, z.ZodType>>(shape: S) => {
  const need = Object.keys(shape).filter((k) => REQUIRED.has(shape[k]));
  return need.length ? z.looseObject(shape).meta({ required: need }) : z.looseObject(shape);
};
const PARAM_TYPE = {
  string: '字符串', date: 'YYYY-MM-DD 格式的日期字符串', fxCurrency: 'USD 或 JPY', number: '数字', boolean: 'true 或 false', items: '由对象组成的数组', object: '对象',
  draftIds: '由草稿 id 字符串组成的数组',
  idempotencyKey: `${IDEMPOTENCY_KEY_MIN}–${IDEMPOTENCY_KEY_MAX} 个字符的幂等键字符串`, sourceNote: `不超过 ${SOURCE_NOTE_MAX} 字符的来源说明字符串`,
};
const FX_CURRENCIES = ['USD', 'JPY'] as const;
/** 取值固定的参数类型：传了不在其中的值时列出可选值 */
const PARAM_ENUM = { fxCurrency: FX_CURRENCIES } as const;
/**
 * 配合 lenient / required 与 z.looseObject：不认识的参数名（避免筛选条件被悄悄忽略）、类型不对或缺少必填的值都给出中文错误。
 * prefix 用于数组里的第几条。
 */
function badParam(args: Record<string, unknown>, types: Record<string, keyof typeof PARAM_TYPE>, need: readonly string[] = [], prefix = (m: string) => m): CallToolResult | null {
  for (const k of Object.keys(args)) {
    if (!Object.hasOwn(types, k)) return fail(prefix(msg.mcp.unknownParam(k, Object.keys(types))));
    if (args[k] === null) {
      const values = PARAM_ENUM[types[k] as keyof typeof PARAM_ENUM];
      return fail(prefix(values ? msg.mcp.badEnum(k, values) : msg.mcp.badParamType(k, PARAM_TYPE[types[k]])));
    }
  }
  for (const k of need) if (args[k] === undefined) return fail(prefix(msg.mcp.requiredParam(k, PARAM_TYPE[types[k]])));
  return null;
}
/** 账本服务按规则拒绝（RuleError）时转成可读错误，其余异常照常抛出 */
function attempt(fn: () => unknown): CallToolResult {
  try {
    return json(fn());
  } catch (err) {
    if (err instanceof RuleError) return fail(err.message);
    throw err;
  }
}
const TX_PARAMS = { from: 'date', to: 'date', accountId: 'string', categoryId: 'string', merchantId: 'string', keyword: 'string', limit: 'number', offset: 'number' } as const;
const ACCOUNT_PARAMS = { includeArchived: 'boolean' } as const;
const FX_PARAMS = { date: 'date', currency: 'fxCurrency' } as const;
const SUB_PARAMS = { includeCancelled: 'boolean' } as const;
const AI_DRAFT_PARAMS = { status: 'string', batchId: 'string', limit: 'number', offset: 'number' } as const;
const DRAFT_STATUSES = ['pending', 'confirmed', 'discarded'] as const;
const SUBMIT_META = { idempotencyKey: 'idempotencyKey', sourceNote: 'sourceNote' } as const;
const TX_ITEM_PARAMS = {
  kind: 'string', date: 'date', time: 'string', amount: 'number', currency: 'string', accountId: 'string', merchantName: 'string', categoryId: 'string', note: 'string',
} as const;
const TX_ITEM_REQUIRED = ['kind', 'date', 'amount', 'accountId'] as const;
const SUB_DRAFT_PARAMS = {
  ...SUBMIT_META, name: 'string', amount: 'number', currency: 'string', accountId: 'string', cycleUnit: 'string', cycleEvery: 'number', startDate: 'date', trialEnd: 'date', categoryId: 'string', note: 'string',
  autoPost: 'boolean', remindDays: 'number',
} as const;
const SUB_DRAFT_REQUIRED = ['idempotencyKey', 'sourceNote', 'name', 'amount', 'accountId', 'cycleUnit', 'startDate'] as const;
const PROPOSAL_PARAMS = { ...SUBMIT_META, targetType: 'string', targetId: 'string', changes: 'object', reason: 'string' } as const;
const PROPOSAL_TARGETS = ['transaction', 'subscription'] as const;
const badTarget = (v: unknown) => (PROPOSAL_TARGETS.includes(v as (typeof PROPOSAL_TARGETS)[number]) ? null : fail(msg.mcp.badEnum('targetType', PROPOSAL_TARGETS)));
const TX_CHANGE_PARAMS = { date: 'date', amount: 'number', merchantName: 'string', categoryId: 'string', accountId: 'string', note: 'string' } as const;
const SUB_CHANGE_PARAMS = {
  name: 'string', amount: 'number', accountId: 'string', cycleUnit: 'string', cycleEvery: 'number', startDate: 'date', trialEnd: 'date', categoryId: 'string', note: 'string',
  autoPost: 'boolean', remindDays: 'number',
} as const;
const JS_TYPE = { string: 'string', date: 'string', number: 'number', boolean: 'boolean' } as const;
/** changes 里的字段：宽松 schema 管不到对象内部，这里按目标类型检查字段名与值类型，报错带 changes. 前缀 */
function badFields(changes: Record<string, unknown>, types: Record<string, keyof typeof JS_TYPE>): CallToolResult | null {
  for (const [k, v] of Object.entries(changes)) {
    if (!Object.hasOwn(types, k)) return fail(msg.mcp.unknownParam(`changes.${k}`, Object.keys(types)));
    if (typeof v !== JS_TYPE[types[k]]) return fail(msg.mcp.badParamType(`changes.${k}`, PARAM_TYPE[types[k]]));
  }
  return null;
}
const IDEMPOTENCY_DESC = `幂等键，${IDEMPOTENCY_KEY_MIN}–${IDEMPOTENCY_KEY_MAX} 个字符，账本内唯一。网络出错重试时用同一个键和同样的内容，会返回第一次的结果而不会重复提交；新的提交要换新键`;
const SOURCE_NOTE_DESC = `来源说明，不超过 ${SOURCE_NOTE_MAX} 字符，例如「招行信用卡 12 月账单截图」；草稿箱显示为「AI · 令牌名 · 来源说明」`;

const CATEGORY_KINDS = ['expense', 'income'] as const;
const CATALOG_KEY = { idempotencyKey: 'idempotencyKey' } as const;
const CREATE_CATEGORY_PARAMS = { ...CATALOG_KEY, name: 'string', kind: 'string', parentId: 'string' } as const;
const RENAME_CATEGORY_PARAMS = { ...CATALOG_KEY, categoryId: 'string', name: 'string' } as const;
const MOVE_CATEGORY_PARAMS = { ...CATALOG_KEY, categoryId: 'string', parentId: 'string' } as const;
const MERCHANT_CATEGORY_PARAMS = { ...CATALOG_KEY, merchantId: 'string', categoryId: 'string' } as const;
const MERCHANT_ALIAS_PARAMS = { ...CATALOG_KEY, merchantId: 'string', alias: 'string' } as const;
const CATALOG_KEY_DESC = `幂等键，${IDEMPOTENCY_KEY_MIN}–${IDEMPOTENCY_KEY_MAX} 个字符，账本内唯一。网络出错重试时用同一个键和同样的参数，会返回第一次的结果而不会重复执行；新的操作要换新键`;

/** 与 list_merchants 的条目同形 */
const merchantView = (m: ReturnType<LedgerService['listMerchants']>[number]) =>
  ({ id: m.id, name: m.name, aliases: m.aliases.map((a) => a.alias), categoryId: m.autoCategoryId, categoryLabel: m.autoCategoryLabel });
function categoryView(ledger: LedgerService, id: string) {
  const all = ledger.listCategories();
  const c = all.find((x) => x.id === id)!;
  return { id: c.id, name: c.name, kind: c.kind, parentId: c.parentId, parentName: c.parentId ? (all.find((x) => x.id === c.parentId)?.name ?? null) : null };
}
const merchantById = (ledger: LedgerService, id: string) => merchantView(ledger.listMerchants().find((m) => m.id === id)!);

/** 查询工具：三档令牌都可见 */
function registerQueryTools(server: McpServer, ledger: LedgerService) {
  server.registerTool('list_accounts', {
    description: '列出账本里的来源（付款来源标签：id、名称、类型、币种、卡号后四位、是否归档），不含余额。',
    inputSchema: toolArgs({ includeArchived: lenient(z.boolean(), '是否包含已归档来源，默认不包含') }),
    annotations: { readOnlyHint: true },
  }, (q) => badParam(q, ACCOUNT_PARAMS) ?? json({
    items: ledger.listAccounts({ includeArchived: !!q.includeArchived }).map((a) => ({
      id: a.id, name: a.name, type: a.type, typeLabel: a.typeLabel, currency: a.currency, last4: a.last4, archived: a.archived,
    })),
  }));

  server.registerTool('list_categories', {
    description: '列出两级分类：一级分类带 children（二级分类）。kind 为 expense（支出）或 income（收入）。',
    inputSchema: toolArgs({}),
    annotations: { readOnlyHint: true },
  }, (q) => {
    const bad = badParam(q, {});
    if (bad) return bad;
    const all = ledger.listCategories();
    return json({
      items: all.filter((c) => !c.parentId).map((p) => ({
        id: p.id, name: p.name, kind: p.kind, children: all.filter((c) => c.parentId === p.id).map((c) => ({ id: c.id, name: c.name })),
      })),
    });
  });

  server.registerTool('list_merchants', {
    description: '列出商户及其别名（识别账单对方名称用）、自动归类的分类。',
    inputSchema: toolArgs({}),
    annotations: { readOnlyHint: true },
  }, (q) => badParam(q, {}) ?? json({ items: ledger.listMerchants().map(merchantView) }));

  server.registerTool('list_transactions', {
    description: '按条件分页查询交易，按日期从新到旧。条件可组合：日期范围（含两端）、来源、分类（一级分类包含其下二级）、商户、关键词（匹配商户名、备注、对方）。'
      + '金额为交易币种的金额字符串，amountCNY 为按交易日汇率折合的人民币。hasMore 为 true 时用 offset + limit 取下一页。',
    inputSchema: toolArgs({
      from: lenient(z.string(), '开始日期，YYYY-MM-DD'),
      to: lenient(z.string(), '结束日期，YYYY-MM-DD'),
      accountId: lenient(z.string(), '来源 id（list_accounts）'),
      categoryId: lenient(z.string(), '分类 id（list_categories）'),
      merchantId: lenient(z.string(), '商户 id（list_merchants）'),
      keyword: lenient(z.string(), '关键词'),
      limit: lenient(z.number(), `每页条数，1–${TX_PAGE_MAX}，默认 ${TX_PAGE_DEFAULT}`),
      offset: lenient(z.number(), '跳过前多少条，默认 0'),
    }),
    annotations: { readOnlyHint: true },
  }, (q) => {
    const bad = badParam(q, TX_PARAMS);
    if (bad) return bad;
    const limit = q.limit ?? TX_PAGE_DEFAULT;
    const offset = q.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > TX_PAGE_MAX) return fail(msg.mcp.badPageLimit(TX_PAGE_MAX));
    if (!Number.isInteger(offset) || offset < 0) return fail(msg.mcp.badOffset);
    if ((q.from && !isIsoDate(q.from)) || (q.to && !isIsoDate(q.to))) return fail(msg.mcp.badDate);
    if (q.from && q.to && q.from > q.to) return fail(msg.mcp.badRange);
    // 多取一条判断是否还有下一页
    const rows = ledger.listTransactions({
      from: q.from || undefined, to: q.to || undefined, accountIds: q.accountId ? [q.accountId] : undefined, categoryId: q.categoryId || undefined,
      merchantId: q.merchantId || undefined, keyword: q.keyword || undefined, limit: limit + 1, offset,
    });
    return json({
      items: rows.slice(0, limit).map((x) => ({
        id: x.id, date: x.date, time: x.time, kind: x.kind, kindLabel: x.kindLabel, amount: amount(x.amount, x.currency), currency: x.currency, amountCNY: amount(x.amountCNY, 'CNY'),
        accountId: x.accountId, accountName: x.accountName,
        merchantId: x.merchantId, merchantName: x.merchantName, counterparty: x.counterparty, categoryId: x.categoryId, categoryLabel: x.categoryLabel,
        note: x.note, sourceLabel: x.sourceLabel, subscriptionId: x.subscriptionId, subscriptionName: x.subscriptionName, refundOf: x.refundOf,
      })),
      limit, offset, hasMore: rows.length > limit,
    });
  });

  server.registerTool('list_subscriptions', {
    description: '列出订阅（autoPost 为到期是否自动记一笔支出，remindDays 为提前几天提醒）及其各期状态（与网页订阅详情一致，各期从新到旧，含未来 90 天内的计划期）。'
      + 'period.status：upcoming 未到期、due 今天扣费、paid 已记账（matchedTxId 为自动记的那一笔）、skipped 已跳过、trial 试用中、expired 已到期（关掉自动记账、过了扣费日）；label 为网页上显示的文字。',
    inputSchema: toolArgs({ includeCancelled: lenient(z.boolean(), '是否包含已取消的订阅，默认不包含') }),
    annotations: { readOnlyHint: true },
  }, (q) => badParam(q, SUB_PARAMS) ?? json({
    items: ledger.listSubscriptions({ includeCancelled: !!q.includeCancelled }).map((s) => ({
      id: s.id, name: s.name, status: s.status, statusLabel: s.statusLabel, amount: amount(s.amount, s.currency), currency: s.currency, cycleLabel: s.cycleLabel,
      accountId: s.accountId, accountName: s.accountName, categoryId: s.categoryId, startDate: s.startDate, trialEnd: s.trialEnd, endsOn: s.endsOn,
      autoPost: s.autoPost, remindDays: s.remindDays,
      periods: ledger.subscriptionPeriodViews(s.id).map((p) => ({
        id: p.id, due: p.due, expected: amount(p.expected, p.currency), currency: p.currency, status: p.status, label: p.label, matchedTxId: p.matchedTxId,
      })),
    })),
  }));

  server.registerTool('list_ai_drafts', {
    description: '查询本账本里 AI 提交过的草稿及处理状态，新的在前。status：pending 待处理、confirmed 已确认（resultId 为生成的交易或订阅 id）、discarded 已丢弃。'
      + 'batchId 为提交时返回的批次 id。hasMore 为 true 时用 offset + limit 取下一页。',
    inputSchema: toolArgs({
      status: lenient(z.string(), '只看某种状态：pending、confirmed 或 discarded'),
      batchId: lenient(z.string(), '只看某一批（提交工具返回的 batchId）'),
      limit: lenient(z.number(), `每页条数，1–${TX_PAGE_MAX}，默认 ${TX_PAGE_DEFAULT}`),
      offset: lenient(z.number(), '跳过前多少条，默认 0'),
    }),
    annotations: { readOnlyHint: true },
  }, (q) => {
    const bad = badParam(q, AI_DRAFT_PARAMS);
    if (bad) return bad;
    if (q.status !== undefined && !DRAFT_STATUSES.includes(q.status as (typeof DRAFT_STATUSES)[number])) return fail(msg.mcp.badEnum('status', DRAFT_STATUSES));
    const limit = q.limit ?? TX_PAGE_DEFAULT;
    const offset = q.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > TX_PAGE_MAX) return fail(msg.mcp.badPageLimit(TX_PAGE_MAX));
    if (!Number.isInteger(offset) || offset < 0) return fail(msg.mcp.badOffset);
    const rows = ledger.listAiDrafts({ status: q.status as (typeof DRAFT_STATUSES)[number] | undefined, batchId: q.batchId || undefined, limit: limit + 1, offset });
    return json({ items: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
  });

  server.registerTool('get_fx_rate', {
    description: '查某天某外币对人民币的汇率（1 单位外币 = rate 人民币）。当天没有时用之前最近一天的，rateDate 为实际取用的日期；完全没有汇率时 rate 为 null。',
    inputSchema: toolArgs({
      date: required(z.string(), '日期，YYYY-MM-DD'),
      currency: required(z.enum(FX_CURRENCIES), '外币币种'),
    }),
    annotations: { readOnlyHint: true },
  }, (q) => {
    const bad = badParam(q, FX_PARAMS, ['date', 'currency']);
    if (bad) return bad;
    const { date, currency } = q as { date: string; currency: (typeof FX_CURRENCIES)[number] };
    if (!isIsoDate(date)) return fail(msg.mcp.badDate);
    const r = ledger.convertToCNY(1, currency, date);
    return json({ date, currency, rate: r.rate, rateDate: r.rateDate });
  });
}

/** 提交工具：提交档、确认档可见。只写草稿箱，不直接写正式账本 */
function registerSubmitTools(server: McpServer, ledger: LedgerService, tokenName: string) {
  const txItem = toolArgs({
    kind: required(z.string(), '类型：expense 支出、income 收入、refund 退款；不收转账、余额调整（信用卡还款、充值提现、自己来源之间的转账不是消费，不用提交）'),
    date: required(z.string(), '日期，YYYY-MM-DD'),
    time: lenient(z.string(), '时间，HH:MM'),
    amount: required(z.number(), '金额，主单位的正数（例如 12.5 表示 12.50 元），小数位不超过币种精度'),
    currency: lenient(z.string(), '币种 CNY、USD 或 JPY，默认用来源币种'),
    accountId: required(z.string(), '付款来源 id（list_accounts）'),
    merchantName: lenient(z.string(), '商户名称（必填），能对上已有商户或别名时自动归到该商户'),
    categoryId: lenient(z.string(), '分类 id（list_categories），不填时按商户的默认分类'),
    note: lenient(z.string(), '备注'),
  });
  server.registerTool('submit_transaction_drafts', {
    description: `把识别出的交易作为草稿提交到草稿箱，一次 1–${AI_SUBMIT_MAX} 条，同一次提交的草稿归为一个批次，由用户在网页上确认后才入账。`
      + '任意一条不合法则整次不提交，错误逐条列出第几条与原因。返回 batchId 与各条草稿 id，可用 list_ai_drafts 查处理结果。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), IDEMPOTENCY_DESC),
      sourceNote: required(z.string(), SOURCE_NOTE_DESC),
      items: required(z.array(txItem), `交易列表，1–${AI_SUBMIT_MAX} 条`),
    }),
  }, (args) => {
    const bad = badParam(args, { ...SUBMIT_META, items: 'items' }, ['idempotencyKey', 'sourceNote', 'items']);
    if (bad) return bad;
    const items = args.items as Record<string, unknown>[];
    // 参数类型不对的条目全部报出，不只第一条
    const itemErrors = items.map((x, i) => badParam(x, TX_ITEM_PARAMS, TX_ITEM_REQUIRED, (m) => msg.mcp.itemError(i + 1, m))).filter((r) => r !== null);
    if (itemErrors.length) return fail(itemErrors.map((r) => (r.content[0] as { text: string }).text).join('\n'));
    const meta: AiSubmitMeta = { idempotencyKey: args.idempotencyKey, sourceNote: args.sourceNote, tokenName };
    return attempt(() => ledger.submitAiTransactionDrafts(meta, items).data);
  });

  server.registerTool('submit_subscription_draft', {
    description: '把识别出的订阅作为草稿提交到草稿箱，用户确认后成为正式订阅（与网页新建订阅规则相同）。返回 batchId 与草稿 id。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), IDEMPOTENCY_DESC),
      sourceNote: required(z.string(), SOURCE_NOTE_DESC),
      name: required(z.string(), '订阅名称'),
      amount: required(z.number(), '每期金额，主单位的正数'),
      currency: lenient(z.string(), '币种 CNY、USD 或 JPY，默认用来源币种'),
      accountId: required(z.string(), '扣费来源 id（list_accounts）'),
      cycleUnit: required(z.string(), '周期单位：day、week、month 或 year'),
      cycleEvery: lenient(z.number(), '每几个周期单位扣一次，默认 1'),
      startDate: required(z.string(), '首次扣费日，YYYY-MM-DD'),
      trialEnd: lenient(z.string(), '试用结束日，YYYY-MM-DD'),
      categoryId: lenient(z.string(), '支出分类 id（list_categories）'),
      note: lenient(z.string(), '备注'),
      autoPost: lenient(z.boolean(), '到期自动记一笔：true 时扣费日当天自动记一笔支出；扣款会出现在导入账单里的订阅填 false（只提醒不记账）。默认 true'),
      remindDays: lenient(z.number(), '提前几天提醒，0–90 的整数，0 为扣费当天提醒，默认 3'),
    }),
  }, (args) => {
    const bad = badParam(args, SUB_DRAFT_PARAMS, SUB_DRAFT_REQUIRED);
    if (bad) return bad;
    const { idempotencyKey, sourceNote, ...sub } = args;
    return attempt(() => ledger.submitAiSubscriptionDraft({ idempotencyKey, sourceNote, tokenName }, sub as Parameters<LedgerService['submitAiSubscriptionDraft']>[1]).data);
  });

  server.registerTool('propose_modify', {
    description: '对已有交易或订阅提议修改：提议进草稿箱，用户在网页上看前后对比后单独确认才生效（AI 不能确认提议）。'
      + 'changes 只写要改的字段。交易可改：date、amount、merchantName、categoryId、accountId、note；订阅可改：name、amount、accountId、cycleUnit、cycleEvery、startDate、trialEnd、categoryId、note、autoPost（true / false）、remindDays（0–90 的整数）。'
      + 'amount 为原记录币种的主单位金额。原记录在提议后被用户改过时，确认会被拒绝并标为冲突。返回 batchId 与草稿 id。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), IDEMPOTENCY_DESC),
      sourceNote: required(z.string(), SOURCE_NOTE_DESC),
      targetType: required(z.string(), '目标类型：transaction 交易、subscription 订阅'),
      targetId: required(z.string(), '目标记录 id（list_transactions 或 list_subscriptions）'),
      changes: required(z.record(z.string(), z.unknown()), '要改的字段与新值，例如 {"amount": 35, "note": "午饭"}'),
      reason: lenient(z.string(), '修改理由，显示在草稿箱里'),
    }),
  }, (args) => {
    const bad = badParam(args, PROPOSAL_PARAMS, ['idempotencyKey', 'sourceNote', 'targetType', 'targetId', 'changes']) ?? badTarget(args.targetType);
    if (bad) return bad;
    const changes = args.changes as Record<string, unknown>;
    const fieldBad = badFields(changes, args.targetType === 'subscription' ? SUB_CHANGE_PARAMS : TX_CHANGE_PARAMS);
    if (fieldBad) return fieldBad;
    const { idempotencyKey, sourceNote, ...x } = args;
    return attempt(() => ledger.proposeAiModify({ idempotencyKey, sourceNote, tokenName }, x as AiProposal).data);
  });

  server.registerTool('propose_delete', {
    description: '提议删除一条已有交易（例如重复记录）：提议进草稿箱，用户在网页上确认才删除（AI 不能确认提议）。'
      + '订阅不能经 AI 删除，可改用 propose_modify。原交易在提议后被用户改过时，确认会被拒绝并标为冲突。返回 batchId 与草稿 id。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), IDEMPOTENCY_DESC),
      sourceNote: required(z.string(), SOURCE_NOTE_DESC),
      targetType: required(z.string(), '目标类型：只能是 transaction（交易）'),
      targetId: required(z.string(), '交易 id（list_transactions）'),
      reason: lenient(z.string(), '删除理由，显示在草稿箱里'),
    }),
  }, (args) => {
    const { changes: _, ...params } = PROPOSAL_PARAMS;
    const bad = badParam(args, params, ['idempotencyKey', 'sourceNote', 'targetType', 'targetId']) ?? badTarget(args.targetType);
    if (bad) return bad;
    const { idempotencyKey, sourceNote, ...x } = args;
    return attempt(() => ledger.proposeAiDelete({ idempotencyKey, sourceNote, tokenName }, x as AiProposal).data);
  });
}

const ATTACHMENT_PARAMS = { idempotencyKey: 'idempotencyKey', draftId: 'string', fileName: 'string', dataBase64: 'string' } as const;
/** 上传附件：提交档、确认档可见。只能挂到本账本的待处理草稿上 */
function registerAttachmentTool(server: McpServer, ledger: LedgerService, maxUploadBytes: number) {
  const mb = Math.round((maxUploadBytes / 1024 / 1024) * 10) / 10;
  server.registerTool('upload_attachment', {
    description: `给本账本的一条待处理草稿（交易、订阅草稿或修改、删除提议）挂一个附件，供用户在草稿箱里核对：截图或账单 PDF。`
      + `只收 PNG、JPEG、WebP、PDF（按文件内容判断，不看扩展名），单个不超过 ${mb} MB，每条草稿最多 ${ATTACHMENTS_PER_DRAFT} 个。`
      + '用户确认后附件跟着生成或被修改的交易、订阅保留；丢弃草稿时附件一并删除。返回 attachmentId。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), IDEMPOTENCY_DESC),
      draftId: required(z.string(), '草稿 id：提交工具返回的 draftIds 之一，或 list_ai_drafts 里待处理的草稿'),
      fileName: required(z.string(), `文件名，例如「12 月账单.pdf」，最多 ${ATTACHMENT_NAME_MAX} 个字符`),
      dataBase64: required(z.string(), '文件内容的 base64 编码'),
    }),
  }, (args) => badParam(args, ATTACHMENT_PARAMS, Object.keys(ATTACHMENT_PARAMS)) ?? attempt(() => ledger.uploadAiAttachment(args, maxUploadBytes).data));
}

/** 确认工具：只有确认档可见。只确认 AI 或手动来源的交易、订阅草稿，导入草稿与修改 / 删除提议在任何档位都不能经 MCP 确认 */
function registerConfirmTool(server: McpServer, ledger: LedgerService) {
  server.registerTool('confirm_drafts', {
    description: `确认本账本里的待处理草稿，一次 1–${AI_CONFIRM_MAX} 条，效果与用户在网页上确认相同：交易草稿入账（新商户记住分类），订阅草稿成为正式订阅。`
      + '只确认来源为 AI 或手动、没有阻碍项的交易、订阅草稿；有阻碍项的草稿、导入的账单草稿、修改或删除提议（只能由用户在网页上确认）、已处理或不存在的草稿逐条拒绝并给出原因，不影响其余草稿。'
      + '返回 items（与 draftIds 顺序一致）：status 为 confirmed 时 resultId 为生成的交易或订阅 id，为 rejected 时 reason 为原因。',
    inputSchema: toolArgs({
      draftIds: required(z.array(z.string()), `要确认的草稿 id 列表（提交工具返回的 draftIds，或 list_ai_drafts 里待处理的草稿），1–${AI_CONFIRM_MAX} 条`),
    }),
  }, (args, ctx) => {
    // 执行时按本次请求的鉴权信息再核对一次档位，不只靠注册时的判断
    if (!ctx.http?.authInfo?.scopes.includes('confirm')) return fail(msg.mcp.scopeDenied);
    return badParam(args, { draftIds: 'draftIds' }, ['draftIds']) ?? attempt(() => ledger.confirmAiDrafts(args.draftIds as string[]).data);
  });
}

/**
 * 分类与商户工具：提交档、确认档可见。分类与商户是整理用的标签，作为「AI 写操作一律进草稿箱」的例外直接生效（ADR 0001）；
 * 规则与网页相同（调用同一套服务方法），不提供删除
 */
function registerCatalogTools(server: McpServer, ledger: LedgerService) {
  /** 执行时按本次请求的档位再核对一次，参数检查后在幂等记录里执行，返回操作后的对象 */
  const run = (
    tool: string, args: Record<string, unknown>, ctx: { http?: { authInfo?: AuthInfo } }, params: Record<string, keyof typeof PARAM_TYPE>, need: readonly string[], op: () => unknown,
  ) => {
    const scopes = ctx.http?.authInfo?.scopes ?? [];
    if (!scopes.includes('submit') && !scopes.includes('confirm')) return fail(msg.mcp.scopeDenied);
    const bad = badParam(args, params, need) ?? (args.kind !== undefined && !CATEGORY_KINDS.includes(args.kind as (typeof CATEGORY_KINDS)[number]) ? fail(msg.mcp.badEnum('kind', CATEGORY_KINDS)) : null);
    if (bad) return bad;
    const { idempotencyKey, ...request } = args;
    return attempt(() => ledger.aiCatalogOp(idempotencyKey, { tool, ...request }, op));
  };

  server.registerTool('create_category', {
    description: '直接新建分类（不进草稿箱，立即生效）：不给 parentId 时新建一级分类，kind 为 expense（支出，默认）或 income（收入）；'
      + '给 parentId（一级分类 id，list_categories）时新建其下的二级分类，收支类型跟随一级分类（kind 不用填，填了要与一级一致）。最多两级；同一层不能重名（不分大小写）。返回新分类。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), CATALOG_KEY_DESC),
      name: required(z.string(), `分类名称，最多 ${CATEGORY_NAME_MAX} 个字`),
      kind: lenient(z.string(), '一级分类的收支类型：expense 支出或 income 收入，默认 expense'),
      parentId: lenient(z.string(), '上级（一级）分类 id；不填则新建一级分类'),
    }),
  }, (args, ctx) => run('create_category', args, ctx, CREATE_CATEGORY_PARAMS, ['idempotencyKey', 'name'], () => {
    const r = ledger.addCategory({ name: args.name, parentId: args.parentId ?? null, kind: args.kind as (typeof CATEGORY_KINDS)[number] | undefined });
    return categoryView(ledger, r.data!.id);
  }));

  server.registerTool('rename_category', {
    description: '直接给分类（一级或二级）改名，立即生效。返回改名后的分类。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), CATALOG_KEY_DESC),
      categoryId: required(z.string(), '分类 id（list_categories）'),
      name: required(z.string(), `新名称，最多 ${CATEGORY_NAME_MAX} 个字，不能与同一层的其他分类重名`),
    }),
  }, (args, ctx) => run('rename_category', args, ctx, RENAME_CATEGORY_PARAMS, ['idempotencyKey', 'categoryId', 'name'], () => {
    ledger.renameCategory(args.categoryId, args.name);
    return categoryView(ledger, args.categoryId);
  }));

  server.registerTool('move_category', {
    description: '直接把二级分类移到另一个一级分类下（排在最后），立即生效；只能移到同为支出或同为收入的一级分类下，一级分类不能变成二级。返回移动后的分类。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), CATALOG_KEY_DESC),
      categoryId: required(z.string(), '要移动的二级分类 id（list_categories）'),
      parentId: required(z.string(), '目标一级分类 id'),
    }),
  }, (args, ctx) => run('move_category', args, ctx, MOVE_CATEGORY_PARAMS, ['idempotencyKey', 'categoryId', 'parentId'], () => {
    ledger.moveCategory(args.categoryId, args.parentId);
    return categoryView(ledger, args.categoryId);
  }));

  server.registerTool('set_merchant_category', {
    description: '直接设置商户的默认分类（即网页「规则」里的商户 → 分类规则，已有规则时改那条），立即生效：以后记账、导入认到这个商户时自动归到该分类，已入账交易的分类不变。返回商户（同 list_merchants 的条目）。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), CATALOG_KEY_DESC),
      merchantId: required(z.string(), '商户 id（list_merchants）'),
      categoryId: required(z.string(), '分类 id（list_categories）'),
    }),
  }, (args, ctx) => run('set_merchant_category', args, ctx, MERCHANT_CATEGORY_PARAMS, ['idempotencyKey', 'merchantId', 'categoryId'], () => {
    const existing = ledger.listRules().find((r) => r.merchantId === args.merchantId);
    if (existing) ledger.updateRule(existing.id, args.categoryId);
    else ledger.addRule({ merchantId: args.merchantId, categoryId: args.categoryId });
    return merchantById(ledger, args.merchantId);
  }));

  server.registerTool('add_merchant_alias', {
    description: '直接给商户加一个别名（账单上的对方名称），立即生效：以后记账、导入遇到这个名字时认到该商户。同一个名字只能识别一个商户（不区分大小写）。返回商户（同 list_merchants 的条目）。',
    inputSchema: toolArgs({
      idempotencyKey: required(z.string(), CATALOG_KEY_DESC),
      merchantId: required(z.string(), '商户 id（list_merchants）'),
      alias: required(z.string(), `别名，最多 ${MERCHANT_ALIAS_MAX} 个字`),
    }),
  }, (args, ctx) => run('add_merchant_alias', args, ctx, MERCHANT_ALIAS_PARAMS, ['idempotencyKey', 'merchantId', 'alias'], () => {
    ledger.addMerchantAlias(args.merchantId, args.alias);
    return merchantById(ledger, args.merchantId);
  }));
}

function buildServer(info: ApiTokenInfo, deps: McpRouteDeps) {
  const server = new McpServer({ name: 'billing', version: VERSION });
  const ledger = deps.ledgerFor(info.userId, info.ledgerId);
  registerQueryTools(server, ledger);
  if (info.scope === 'submit' || info.scope === 'confirm') {
    registerSubmitTools(server, ledger, info.name);
    registerAttachmentTool(server, ledger, deps.maxUploadBytes);
    registerCatalogTools(server, ledger);
  }
  if (info.scope === 'confirm') registerConfirmTool(server, ledger);
  return server;
}

/** 每令牌每分钟固定窗口计数（进程内） */
function createRateLimiter(limit: number) {
  const windows = new Map<string, { start: number; n: number }>();
  return (key: string, ts: number) => {
    const w = windows.get(key);
    if (!w || ts - w.start >= 60_000) {
      windows.set(key, { start: ts, n: 1 });
      return true;
    }
    w.n += 1;
    return w.n <= limit;
  };
}

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }), { status, headers: { 'content-type': 'application/json', ...headers } });

export function createMcpRoute(deps: McpRouteDeps) {
  const allow = createRateLimiter(MCP_RATE_PER_MINUTE);
  const gate = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token): Promise<AuthInfo> {
        const info = findApiToken(deps.db, token);
        if (!info) throw new OAuthError(OAuthErrorCode.InvalidToken, 'invalid token');
        // 令牌不过期；SDK 要求 expiresAt 必填并用真实时钟比较，给一个一小时后的值（每次请求都重新校验）
        return { token, clientId: info.id, scopes: [info.scope], expiresAt: Math.floor(Date.now() / 1000) + 3600, extra: { info } };
      },
    },
  });
  const handler = createMcpHandler(({ authInfo }) => buildServer(authInfo!.extra!.info as ApiTokenInfo, deps), {
    maxRequestBodySize: Math.ceil((deps.maxUploadBytes * 4) / 3) + 64 * 1024,
    // 只记错误信息本身，不带请求头与请求体
    onerror: (err) => logger.warn('mcp request rejected', { error: err.message }),
  });

  /**
   * expectedOrigin：部署地址（配置了 PUBLIC_ORIGIN 时即它）。expectedHost 只在配置了 PUBLIC_ORIGIN 时给出，
   * 此时请求的 Host（信任代理时取 X-Forwarded-Host）必须与它一致，防 DNS 重绑定。
   */
  return async (request: Request, check: { expectedOrigin: string; expectedHost?: string; requestHost?: string }): Promise<globalThis.Response> => {
    if (check.expectedHost && check.requestHost?.toLowerCase() !== check.expectedHost.toLowerCase()) return rpcError(403, msg.mcp.forbiddenHost);
    const origin = request.headers.get('origin');
    if (origin && origin !== check.expectedOrigin) return rpcError(403, msg.mcp.forbiddenOrigin);
    const auth = await gate(request);
    if (auth instanceof Response) return auth;
    const info = auth.extra!.info as ApiTokenInfo;
    if (!allow(info.id, deps.now().getTime())) return rpcError(429, msg.mcp.tooManyRequests(MCP_RATE_PER_MINUTE), { 'retry-after': '60' });
    // 被限流的请求不算使用
    touchApiToken(deps.db, info.id, deps.now());
    return handler.fetch(request, { authInfo: auth });
  };
}
