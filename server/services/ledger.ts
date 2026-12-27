// 账本服务：一个账本内的全部业务操作。领域规则来自 server/domain 的纯函数，这里负责持久化与编排。
// 约定：每个修改操作都在一个 SQLite 事务里完成，并在结束前调用 settle()（生成扣费期、到期自动记账）。
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, getTableColumns, gte, inArray, isNull, like, lte, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias, type SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { addDays, dayOfMonth, diffDays, isIsoDate, isValidTimeZone, monthEnd, monthOf } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { SUB_DEFAULTS } from '../../shared/subscription.ts';
import { parseSubscriptionIcon, SUBSCRIPTION_ICON_MAX_BYTES, SUBSCRIPTION_ICON_TYPES, type SubscriptionIconType } from '../../shared/subscription-icons.ts';
import { isGlassTint, type GlassTint } from '../../shared/settings.ts';
import { CURRENCIES, CURRENCY_CODES, convertFromBase, convertToBase, formatMoney, isCurrency, toMajor, type Currency } from '../../shared/money.ts';
import type { DB } from '../db/index.ts';
import {
  accounts, aiCatalogOps, attachments, categories, categoryRules, drafts, fxOverrides, fxRates, importBatches, ledgers, merchantAliases, merchantMerges, merchants, payMethodMaps,
  reimbursements, reminders, subscriptionIcons, subscriptionPeriods, subscriptions, transactions, userSettings, isTheme, type AttachmentType, type MergeSnapshot, type Theme,
} from '../db/schema.ts';
import { classifyRow } from '../domain/classify.ts';
import { expectedFor, firstDueFrom, nextDue, perMonthFactor } from '../domain/cycle.ts';
import { subscriptionCosts, type LatestRates, type SubCost } from '../domain/sub-cost.ts';
import { blockers, isRefundOf, isSubscriptionTx, isSuspectedDuplicate, isSuspectedSubscriptionDuplicate, SUB_DUP_DAYS, SUBSCRIPTION_TX_SOURCES } from '../domain/drafts.ts';
import { canMarkPaid, periodStatus } from '../domain/periods.ts';
import { summarizeByCategory, summarizeByMonth, trendMonths, trendTotals, type CategoryShare, type StatItem } from '../domain/stats.ts';
import type { Cycle, DraftFlags, DraftKind, Platform, RowSkip, StandardRow, TxKind, TxSource } from '../domain/types.ts';
import { notFound, rule, RowsRuleError, RuleError, type Result, type RowError } from './errors.ts';
import { rateFor, type FxDay } from './fx.ts';
import { revokeAllApiTokens } from './api-tokens.ts';
import { exportChannels, restoreChannels } from './notify.ts';
import { exportReimbursements, parseReimbursementBackup, restoreReimbursements } from './reimbursements.ts';
import { reimbursementMessages } from './reimbursement-messages.ts';

export interface LedgerScope {
  ledgerId: string;
  userId: string;
  today: () => string;
}

type AccountRow = typeof accounts.$inferSelect;
type TxRow = typeof transactions.$inferSelect;
type DraftRow = typeof drafts.$inferSelect;
type AiDraftColumns = Partial<Pick<DraftRow, 'idempotencyKey' | 'tokenName' | 'sourceNote' | 'requestHash'>>;
type SubRow = typeof subscriptions.$inferSelect;
type PeriodRow = typeof subscriptionPeriods.$inferSelect;
type AccountType = AccountRow['type'];
/** 乐观锁：调用方带了版本号且与当前不一致时报 409 */
function assertVersion(current: number, expected: number | undefined) {
  if (expected != null && current !== expected) throw new RuleError(t.rule.versionConflict, undefined, 409);
}
/**
 * 名称必填的同一条规则（账户、分类、商户及别名、订阅共用）：不是字符串，或只含空白、默认可忽略字符（零宽字符等）、
 * 控制字符、U+FFF9 至 U+FFFB、U+070F 时算没填，返回空串；否则返回去掉首尾空白的名称，中间的格式字符原样保留
 */
function filledName(name: unknown): string {
  return typeof name !== 'string' || /^[\s\p{Default_Ignorable_Code_Point}\p{Cc}\uFFF9-\uFFFB\u070F]*$/u.test(name) ? '' : name.trim();
}

/** 交易草稿的负载（导入标准行或 AI 提交的内容） */
export interface TxPayload {
  kind: TxKind;
  date: string;
  time: string | null;
  amount: number;
  currency: Currency;
  accountId: string | null;
  merchantId: string | null;
  merchantName: string;
  categoryId: string | null;
  note: string;
  platform?: Platform | null;
  platformTxId?: string | null;
  merchantOrderId?: string | null;
  counterparty?: string | null;
  payMethodRaw?: string | null;
  statusRaw?: string | null;
  txType?: string | null;
  refundOfPlatformTxId?: string | null;
  raw?: Record<string, string> | null;
  original?: { amount: number; currency: Currency } | null;
}
/** 导入预览里的交易样例：导入页小票逐行打印 */
export type PreviewSample = Pick<TxPayload, 'merchantName' | 'amount' | 'currency' | 'date' | 'kind'>;
const PREVIEW_SAMPLE_MAX = 8;
/** 草稿负载的统一视图：交易字段，加上提议（targetId/before/after）与订阅草稿（name）字段 */
type DraftPayload = TxPayload & { targetType?: ProposalTarget; targetId?: string; targetVersion?: number; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string; name?: string };
export interface SubscriptionInput {
  name: string;
  icon?: string;
  amount: number;
  currency: Currency;
  accountId: string;
  cycle: Cycle;
  startDate: string;
  trialEnd?: string | null;
  trialAmount?: number;
  categoryId?: string | null;
  /** 到期自动记一笔，默认打开 */
  autoPost?: boolean;
  /** 提前几天提醒，默认 3 */
  remindDays?: number;
  note?: string;
  trackFrom?: string;
}
export interface TxInput {
  kind: TxKind;
  amount: number;
  accountId: string;
  date?: string;
  time?: string | null;
  merchantName?: string;
  categoryId?: string | null;
  note?: string;
  original?: { amount: number; currency: Currency } | null;
}
/** AI 经 MCP 提交的交易草稿（金额为主单位，币种缺省时用账户币种）；字段类型已由 MCP 层检查，取值在这里校验 */
export interface AiTxItem {
  kind?: string; date?: string; time?: string; amount?: number; currency?: string; accountId?: string;
  merchantName?: string; categoryId?: string; note?: string;
}
export interface AiSubItem {
  name?: string; amount?: number; currency?: string; accountId?: string; cycleUnit?: string; cycleEvery?: number; startDate?: string;
  trialEnd?: string; categoryId?: string; note?: string; autoPost?: boolean; remindDays?: number;
}
/** 同一次 AI 调用：幂等键与来源说明原样传入，在这里校验；tokenName 是令牌当前名称，存为快照 */
export interface AiSubmitMeta { idempotencyKey: unknown; sourceNote: unknown; tokenName: string }
export interface AiSubmitResult { batchId: string; draftIds: string[]; message: string }
/** AI 提议修改或删除的目标；targetType 缺省（P1 旧提议）视为交易 */
export type ProposalTarget = 'transaction' | 'subscription';
export interface AiAttachmentInput { idempotencyKey: unknown; draftId: unknown; fileName: unknown; dataBase64: unknown }
export interface AiAttachmentResult { attachmentId: string; draftId: string; fileName: string; mimeType: AttachmentType; size: number; message: string }
export interface AiProposal { targetType: ProposalTarget; targetId: string; changes?: Record<string, unknown>; reason?: string }
type ProposalPayload = { targetType?: ProposalTarget; targetId: string; targetVersion: number; before: Record<string, unknown>; after?: Record<string, unknown>; reason?: string };
export const AI_SUBMIT_MAX = 50;
export const AI_CONFIRM_MAX = 50;
/** AI 批量确认的逐条结果：已确认带生成的交易或订阅 id，被拒带原因 */
export type AiConfirmItem = { draftId: string; status: 'confirmed'; resultId: string; message: string } | { draftId: string; status: 'rejected'; reason: string };
export interface AiConfirmResult { confirmed: number; rejected: number; items: AiConfirmItem[]; message: string }
export const IDEMPOTENCY_KEY_MIN = 8;
export const IDEMPOTENCY_KEY_MAX = 128;
export const SOURCE_NOTE_MAX = 200;
export const ATTACHMENTS_PER_DRAFT = 5;
export const ATTACHMENT_NAME_MAX = 120;
export const CATEGORY_NAME_MAX = 20;
export const MERCHANT_ALIAS_MAX = 60;
/**
 * 严格的标准 base64（不含空白）；上传时先去掉空白和 data: 前缀再校验。
 * 不用分组重复的正则：几 MB 的输入会让正则引擎栈溢出
 */
const isBase64 = (s: string) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s);
/** 按文件头判断附件类型，不看文件名和调用方声称的类型；不认识时为 null */
export function sniffAttachmentType(b: Uint8Array): AttachmentType | null {
  const has = (at: number, bytes: number[]) => b.length >= at + bytes.length && bytes.every((x, i) => b[at + i] === x);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  if (has(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (has(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (has(0, ascii('RIFF')) && has(8, ascii('WEBP'))) return 'image/webp';
  if (has(0, ascii('%PDF-'))) return 'application/pdf';
  return null;
}
/** 附件元信息（不含内容），草稿、交易、订阅详情里列出用 */
const ATTACHMENT_META = {
  id: attachments.id, fileName: attachments.fileName, mimeType: attachments.mimeType, size: attachments.size, createdAt: attachments.createdAt,
  draftId: attachments.draftId, transactionId: attachments.transactionId, subscriptionId: attachments.subscriptionId,
};
type AttachmentOwner = 'draftId' | 'transactionId' | 'subscriptionId';
const AI_TX_KINDS = ['expense', 'income', 'refund'] as const;
/** 已删除的交易类型：AI 提交时给出专门的原因 */
const REMOVED_TX_KINDS = ['transfer', 'adjustment'];
/** 记一笔与草稿可选的交易类型；退款只由导入或 AI 提交产生 */
const MANUAL_TX_KINDS = ['expense', 'income'];
/** 导入时跳过的行计入哪个计数 */
const SKIP_COUNTER = { closed: 'skippedClosed', nonConsumption: 'skippedNonConsumption' } as const satisfies Record<RowSkip, string>;
const CYCLE_UNITS = ['day', 'week', 'month', 'year'] as const;
const DRAFT_STATUSES = ['pending', 'confirmed', 'discarded'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
const isHm = (x: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
/** 键排序后的 JSON：同内容不同键顺序得到同一个指纹 */
const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v);
export interface TxQuery {
  keyword?: string;
  from?: string;
  to?: string;
  /** 多个来源取并集；不传或为空表示全部来源 */
  accountIds?: string[];
  categoryId?: string;
  merchantId?: string;
  min?: number;
  max?: number;
  /** 多个类型取并集；不传或为空表示全部类型 */
  kinds?: TxKind[];
  limit?: number;
  offset?: number;
}
export type DraftFilter = 'all' | 'problems' | 'import' | 'ai';
/** 合并预览：迁移多少交易与待确认草稿、哪些名字并入为别名、规则怎么处理、默认分类是否不同 */
export interface MergePreview {
  keepName: string;
  txCount: number;
  draftCount: number;
  aliases: string[];
  /** keep：保留商户自己的规则；move：改用被并入商户中最近的一条；none：都没有规则 */
  rule: { kind: 'keep' | 'move' | 'none'; merchantName: string; categoryLabel: string; dropped: number };
  categoryDiffers: boolean;
}
export interface MergeRecordView {
  id: string; keepId: string; keepName: string; absorbed: string[]; txCount: number; aliasCount: number; ruleMoved: boolean; createdAt: string; undoneAt: string | null;
}

const PICK_KEYS = ['date', 'amount', 'merchantName', 'categoryId', 'accountId', 'note'] as const;
/** 订阅修改提议可改的字段（与订阅表列同名，前后对比按列取值） */
const SUB_PICK_KEYS = ['name', 'amount', 'accountId', 'cycleUnit', 'cycleEvery', 'startDate', 'trialEnd', 'categoryId', 'note', 'autoPost', 'remindDays'] as const;
const EDITABLE_TX = ['date', 'time', 'amount', 'merchantName', 'categoryId', 'note', 'accountId', 'originalAmount', 'originalCurrency'] as const;
const HORIZON_DAYS = 90;
/** 提前几天提醒的上限：只生成未来 90 天内的期 */
const REMIND_DAYS_MAX = HORIZON_DAYS;
/** 已删除的提醒类型：迁移 0013 只删了未读的，已读的留在库里，提醒中心列表与未读数不再显示 */
const REMOVED_REMINDER_KINDS = ['price-change', 'grace', 'missed', 'repayment', 'calibrate'];
/** 批量写入、删除汇率的单次上限 */
const FX_BATCH_MAX = 366;
/** 恢复时视为引用、需要改写的字段（表列与草稿负载、标记里的同名字段）；平台单号等普通字符串不在其中 */
const REF_KEYS = new Set([
  'id', 'accountId', 'batchId', 'categoryId', 'parentId', 'merchantId', 'draftId', 'resultId', 'subscriptionId',
  'matchedTxId', 'refundOf', 'targetId', 'refundCandidate', 'suspectedDuplicateOf', 'transactionId',
]);
const isRefKey = (k: string) => REF_KEYS.has(k);
/** 只存 'YYYY-MM-DD' 的列 */
const DATE_COLUMNS = new Set(['date', 'startDate', 'trackFrom', 'trialEnd', 'endsOn', 'autoPostFrom', 'due', 'learnedOn']);
/** 恢复数据逐列校验：必填、类型、整数金额、枚举取值、日期与币种 */
function restoreValueOk(key: string, col: SQLiteColumn, v: unknown) {
  if (v === undefined) return !col.notNull || col.hasDefault;
  if (v === null) return !col.notNull;
  switch (col.columnType) {
    case 'SQLiteInteger': return Number.isSafeInteger(v);
    case 'SQLiteReal': return typeof v === 'number' && Number.isFinite(v);
    case 'SQLiteBoolean': return typeof v === 'boolean';
    case 'SQLiteTextJson': return typeof v === 'object';
    // 导出里附件内容是 base64 文本
    case 'SQLiteBlobBuffer': return typeof v === 'string' && isBase64(v);
    case 'SQLiteText':
      if (typeof v !== 'string') return false;
      if (col.enumValues?.length && !col.enumValues.includes(v)) return false;
      if (DATE_COLUMNS.has(key) && !isIsoDate(v)) return false;
      if (key === 'currency' && !isCurrency(v)) return false;
      return true;
    default: return false;
  }
}
const nowIso = () => new Date().toISOString();
// 账单里付款方式为空的行（多为收入）：钱进了平台余额。这是账单格式的取值，不是界面文字
const DEFAULT_PAY_METHOD: Record<Platform, string> = { alipay: '余额', wechat: '零钱' };

function csvAmount(minor: number | null, currency: Currency | null) {
  return minor == null || !currency ? '' : toMajor(minor, currency).toFixed(CURRENCIES[currency].digits);
}
function csvLine(fields: (string | number | null | undefined)[]) {
  return fields.map((value) => {
    const s = String(value ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',');
}
function csvFile(header: string[], lines: string[]) {
  return `\uFEFF${[csvLine(header), ...lines].join('\r\n')}`;
}

export class LedgerService {
  readonly ledgerId: string;
  constructor(
    readonly db: DB,
    readonly scope: LedgerScope,
  ) {
    this.ledgerId = scope.ledgerId;
  }
  get today() {
    return this.scope.today();
  }
  private atomic<T>(fn: () => T): T {
    return this.db.transaction(() => fn());
  }

  // ───────────────────────── 分类与商户 ─────────────────────────
  listCategories() {
    // 支出在前、收入在后，各自按同层排序；调整顺序只在同一收支类型内重写 sort，两种类型的 sort 会重叠
    return this.db.select().from(categories).where(eq(categories.ledgerId, this.ledgerId)).orderBy(sql`case ${categories.kind} when 'expense' then 0 else 1 end`, asc(categories.sort)).all();
  }
  categoryIdByKey(key: string): string | null {
    return this.db.select({ id: categories.id }).from(categories).where(and(eq(categories.ledgerId, this.ledgerId), eq(categories.builtinKey, key))).get()?.id ?? null;
  }
  private categoryMap() {
    return new Map(this.listCategories().map((c) => [c.id, c]));
  }
  categoryPath(id: string | null, map = this.categoryMap()) {
    const c = id ? map.get(id) : null;
    if (!c) return t.uncategorized;
    const p = c.parentId ? map.get(c.parentId) : null;
    return p ? `${p.name} / ${c.name}` : c.name;
  }
  /** 分类所属的一级分类；没有分类时为 null */
  private topCategoryOf(id: string | null, map: Map<string, { id: string; name: string; parentId: string | null }>) {
    const c = id ? map.get(id) : null;
    if (!c) return null;
    return c.parentId ? (map.get(c.parentId) ?? c) : c;
  }
  private getCategory(id: string) {
    return this.db.select().from(categories).where(and(eq(categories.id, id), eq(categories.ledgerId, this.ledgerId))).get();
  }
  /**
   * 写入交易、订阅前校验分类引用：须存在、属于本账本、收支类型对得上（收入配收入分类，其余配支出分类）。
   * 分类迁移不升版本号，旧表单带回已删分类的 ID 只能靠这里拦住。空值表示未分类，放行
   */
  private assertCategoryFor(categoryId: string | null | undefined, kind: TxKind | 'subscription') {
    const problem = this.categoryProblem(categoryId, kind);
    if (problem) rule(problem, 'categoryId');
  }
  /** 分类引用不合法的原因；合法或未分类时为 null。草稿用它生成阻止项，批量确认据此跳过 */
  private categoryProblem(categoryId: string | null | undefined, kind: TxKind | 'subscription') {
    if (!categoryId) return null;
    const c = this.getCategory(categoryId);
    if (!c) return t.rule.categoryGone;
    const want = kind === 'income' ? 'income' : 'expense';
    return c.kind === want ? null : t.rule.categoryKindMismatch(t.kind[want]);
  }
  /** 草稿写入分类时只校验存在且属于本账本；收支类型可能还在改，留到确认时作为阻止项 */
  private assertCategoryExists(categoryId: string | null | undefined) {
    if (categoryId && !this.getCategory(categoryId)) rule(t.rule.categoryGone, 'categoryId');
  }
  /** 同层（同一大类下，或同收支类型的大类之间）排在最后的位置 */
  private nextSort(parentId: string | null, kind: 'expense' | 'income') {
    const max = this.db.select({ m: sql<number | null>`max(${categories.sort})` }).from(categories)
      .where(and(eq(categories.ledgerId, this.ledgerId), parentId ? eq(categories.parentId, parentId) : and(isNull(categories.parentId), eq(categories.kind, kind)))).get()?.m;
    return (max ?? -1) + 1;
  }
  /** 分类名称：必填、去掉首尾空格、不超过 CATEGORY_NAME_MAX 个字 */
  private categoryName(name: unknown) {
    const n = filledName(name) || rule(t.rule.nameRequired, 'name');
    if ([...n].length > CATEGORY_NAME_MAX) rule(t.rule.categoryNameTooLong(CATEGORY_NAME_MAX), 'name');
    return n;
  }
  /**
   * 同一层不能重名（不分大小写）：大类之间按收支类型分开比，子分类只和同一大类下的比；self 为改名、移动的分类自己。
   * 只拦新建、改名、移动，已有的重名数据不迁移
   */
  private assertCategoryNameFree(name: string, parentId: string | null, kind: 'expense' | 'income', field: string, self?: string) {
    const key = name.toLowerCase();
    const all = this.listCategories();
    const clash = all.some((c) => c.id !== self && c.parentId === parentId && (parentId || c.kind === kind) && c.name.toLowerCase() === key);
    if (clash) rule(t.rule.categoryNameTaken(name, parentId ? (all.find((c) => c.id === parentId)?.name ?? '') : null, t.kind[kind]), field);
  }
  addCategory(input: { name: string; parentId?: string | null; kind?: 'expense' | 'income' }): Result<{ id: string }> {
    return this.atomic(() => {
      const name = this.categoryName(input.name);
      let kind = input.kind ?? 'expense';
      if (input.parentId) {
        const p = this.listCategories().find((c) => c.id === input.parentId) ?? notFound(t.rule.categoryNotFound);
        if (p.parentId) rule(t.rule.categoryDepth, 'parentId');
        if (input.kind && input.kind !== p.kind) rule(t.rule.categoryKindFollowsParent(p.name, t.kind[p.kind]), 'kind');
        kind = p.kind;
      }
      this.assertCategoryNameFree(name, input.parentId ?? null, kind, 'name');
      const id = randomUUID();
      this.db.insert(categories).values({ id, ledgerId: this.ledgerId, name, parentId: input.parentId ?? null, kind, sort: this.nextSort(input.parentId ?? null, kind) }).run();
      return { ok: true, message: t.result.done, data: { id } };
    });
  }
  renameCategory(id: string, name: string): Result {
    return this.atomic(() => {
      const n = this.categoryName(name);
      const cat = this.getCategory(id) ?? notFound(t.rule.categoryNotFound);
      this.assertCategoryNameFree(n, cat.parentId, cat.kind, 'name', cat.id);
      this.db.update(categories).set({ name: n }).where(and(eq(categories.id, cat.id), eq(categories.ledgerId, this.ledgerId))).run();
      return { ok: true, message: t.result.done };
    });
  }
  /** 每个分类直接挂着的交易、订阅、规则数量（大类不含子分类的） */
  private categoryUsage() {
    const count = (table: typeof transactions | typeof subscriptions | typeof categoryRules, col: SQLiteColumn) =>
      new Map(this.db.select({ id: col, n: sql<number>`count(*)` }).from(table).where(eq(table.ledgerId, this.ledgerId)).groupBy(col).all().map((r) => [r.id as string, r.n]));
    const tx = count(transactions, transactions.categoryId);
    const subs = count(subscriptions, subscriptions.categoryId);
    const rules = count(categoryRules, categoryRules.categoryId);
    return (id: string) => ({ transactions: tx.get(id) ?? 0, subscriptions: subs.get(id) ?? 0, rules: rules.get(id) ?? 0 });
  }
  listCategoriesWithUsage() {
    const usage = this.categoryUsage();
    return this.listCategories().map((c) => ({ ...c, usage: usage(c.id) }));
  }
  /** 同一层级内按给定顺序写入排序；必须正好是这一层的全部分类 */
  reorderCategories(ids: string[]): Result {
    return this.atomic(() => {
      if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) rule(t.rule.categoryReorderScope, 'ids');
      const all = this.listCategories();
      const byId = new Map(all.map((c) => [c.id, c]));
      const first = byId.get(ids[0]) ?? notFound(t.rule.categoryNotFound);
      for (const x of ids) if (!byId.has(x)) notFound(t.rule.categoryNotFound);
      const siblings = all.filter((c) => c.parentId === first.parentId && (first.parentId || c.kind === first.kind));
      const same = new Set(ids);
      if (same.size !== ids.length || same.size !== siblings.length || siblings.some((c) => !same.has(c.id))) rule(t.rule.categoryReorderScope, 'ids');
      ids.forEach((x, i) => this.db.update(categories).set({ sort: i }).where(and(eq(categories.id, x), eq(categories.ledgerId, this.ledgerId))).run());
      return { ok: true, message: t.result.done };
    });
  }
  /** 把子分类移到同收支类型的另一个大类下，排在最后 */
  moveCategory(id: string, parentId: string | null): Result {
    return this.atomic(() => {
      const cat = this.getCategory(id) ?? notFound(t.rule.categoryNotFound);
      if (!cat.parentId) rule(t.rule.categoryMoveOnlyChild, 'parentId');
      if (typeof parentId !== 'string' || !parentId) rule(t.rule.categoryMoveOnlyChild, 'parentId');
      const parent = this.getCategory(parentId as string) ?? notFound(t.rule.categoryNotFound);
      if (parent.parentId) rule(t.rule.categoryDepth, 'parentId');
      if (parent.kind !== cat.kind) rule(t.rule.categoryMoveTarget, 'parentId');
      if (parent.id !== cat.parentId) {
        this.assertCategoryNameFree(cat.name, parent.id, parent.kind, 'parentId', cat.id);
        this.db.update(categories).set({ parentId: parent.id, sort: this.nextSort(parent.id, parent.kind) }).where(and(eq(categories.id, cat.id), eq(categories.ledgerId, this.ledgerId))).run();
      }
      return { ok: true, message: t.result.categoryMoved(cat.name, parent.name) };
    });
  }
  /**
   * 删除分类。有子分类时拒绝；有交易、订阅或规则在用而没给目标时不删，返回 ok:false 与各类数量（在任何写入之前）。
   * 给了目标时在同一事务里把交易、订阅、商户默认分类、规则、待确认草稿改指目标再删除；没给目标时商户默认分类清空、草稿里的分类置空。
   */
  deleteCategory(id: string, targetId?: string | null): Result<{ usage: { transactions: number; subscriptions: number; rules: number } }> {
    return this.atomic(() => {
      const cat = this.getCategory(id) ?? notFound(t.rule.categoryNotFound);
      const target = targetId ? (this.getCategory(targetId) ?? notFound(t.rule.categoryNotFound)) : null;
      if (target) {
        if (target.id === cat.id || target.parentId === cat.id) rule(t.rule.categoryTargetSelf, 'targetId');
        if (target.kind !== cat.kind) rule(t.rule.categoryTargetKind, 'targetId');
      }
      const children = this.db.select({ n: sql<number>`count(*)` }).from(categories).where(and(eq(categories.ledgerId, this.ledgerId), eq(categories.parentId, cat.id))).get()!.n;
      if (children) rule(t.rule.categoryHasChildren(cat.name, children));
      const usage = this.categoryUsage()(cat.id);
      if (!target && (usage.transactions || usage.subscriptions || usage.rules)) return { ok: false, message: t.rule.categoryInUse(cat.name, usage), data: { usage } };
      const to = target?.id ?? null;
      const mine = (col: SQLiteColumn, table: typeof transactions | typeof subscriptions | typeof merchants | typeof categoryRules) => and(eq(table.ledgerId, this.ledgerId), eq(col, cat.id));
      if (to) {
        // 迁移是系统整理，不算用户修改：版本号不变（撤销导入靠版本号为 1 判断「没改过」，修改提议也不因此冲突）
        this.db.update(transactions).set({ categoryId: to }).where(mine(transactions.categoryId, transactions)).run();
        this.db.update(subscriptions).set({ categoryId: to }).where(mine(subscriptions.categoryId, subscriptions)).run();
        this.db.update(categoryRules).set({ categoryId: to }).where(mine(categoryRules.categoryId, categoryRules)).run();
      }
      this.db.update(merchants).set({ categoryId: to }).where(mine(merchants.categoryId, merchants)).run();
      // 待确认草稿：交易 / 订阅草稿的 categoryId，修改提议的 before.categoryId 与 after.categoryId
      for (const d of this.pendingDrafts()) {
        const p = d.payload as { categoryId?: string | null; before?: Record<string, unknown>; after?: Record<string, unknown> };
        const hitSelf = p.categoryId === cat.id;
        const hitBefore = p.before?.categoryId === cat.id;
        const hitAfter = p.after?.categoryId === cat.id;
        if (!hitSelf && !hitBefore && !hitAfter) continue;
        const payload = {
          ...p, ...(hitSelf ? { categoryId: to } : {}),
          ...(hitBefore ? { before: { ...p.before, categoryId: to } } : {}), ...(hitAfter ? { after: { ...p.after, categoryId: to } } : {}),
        };
        this.db.update(drafts).set({ payload }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, this.ledgerId))).run();
      }
      // 未撤销合并的快照：被并入商户的默认分类与规则同样改指目标；没有目标时默认分类清空、规则不再恢复
      for (const m of this.db.select().from(merchantMerges).where(and(eq(merchantMerges.ledgerId, this.ledgerId), isNull(merchantMerges.undoneAt))).all()) {
        const s = m.snapshot;
        if (!s.merchants.some((x) => x.categoryId === cat.id) && !s.rules.some((x) => x.categoryId === cat.id)) continue;
        const snapshot = {
          ...s, merchants: s.merchants.map((x) => (x.categoryId === cat.id ? { ...x, categoryId: to } : x)),
          rules: to ? s.rules.map((x) => (x.categoryId === cat.id ? { ...x, categoryId: to } : x)) : s.rules.filter((x) => x.categoryId !== cat.id),
        };
        this.db.update(merchantMerges).set({ snapshot }).where(and(eq(merchantMerges.id, m.id), eq(merchantMerges.ledgerId, this.ledgerId))).run();
      }
      this.db.delete(categories).where(and(eq(categories.id, cat.id), eq(categories.ledgerId, this.ledgerId))).run();
      return { ok: true, message: target ? t.result.categoryMigrated(cat.name, this.categoryPath(target.id)) : t.result.categoryDeleted(cat.name) };
    });
  }

  /** 按建立顺序：识别时名字一样长的按这个顺序取 */
  private loadMerchants() {
    const ms = this.db.select().from(merchants).where(eq(merchants.ledgerId, this.ledgerId)).orderBy(sql`rowid`).all();
    const aliases = this.db.select().from(merchantAliases).where(eq(merchantAliases.ledgerId, this.ledgerId)).orderBy(sql`rowid`).all();
    return ms.map((m) => ({ ...m, aliases: aliases.filter((a) => a.merchantId === m.id).map((a) => a.alias) }));
  }
  /**
   * 商户列表，按建立顺序（交易页商户筛选下拉沿用）：别名（不含与名称相同的那一条，它只用于识别）、交易笔数与最近一笔日期。
   * categoryId 是商户表存的分类；autoCategoryId / autoCategoryLabel 是导入和记账时实际自动选的分类（规则优先）。
   */
  listMerchants() {
    const ms = this.db.select().from(merchants).where(eq(merchants.ledgerId, this.ledgerId)).orderBy(sql`rowid`).all();
    const aliases = this.db.select().from(merchantAliases).where(eq(merchantAliases.ledgerId, this.ledgerId)).orderBy(sql`rowid`).all();
    const stats = new Map(this.db.select({ id: transactions.merchantId, n: sql<number>`count(*)`, last: sql<string>`max(${transactions.date})` }).from(transactions)
      .where(eq(transactions.ledgerId, this.ledgerId)).groupBy(transactions.merchantId).all().map((r) => [r.id, r]));
    const cats = this.categoryMap();
    return ms.map((m) => {
      const auto = this.categoryForMerchant(m.id);
      const autoCategoryId = auto && cats.has(auto) ? auto : null;
      const st = stats.get(m.id);
      return {
        id: m.id, name: m.name, categoryId: m.categoryId, autoCategoryId, autoCategoryLabel: autoCategoryId ? this.categoryPath(autoCategoryId, cats) : null,
        aliases: aliases.filter((a) => a.merchantId === m.id && a.alias !== m.name).map((a) => ({ id: a.id, alias: a.alias })),
        txCount: st?.n ?? 0, lastDate: st?.last ?? null,
      };
    });
  }
  /** 已经用这个名字（名称或任一别名，不分大小写，与识别规则一致）来识别的商户 */
  private merchantsUsingName(name: string) {
    const key = name.toLowerCase();
    return this.loadMerchants().filter((x) => x.name.toLowerCase() === key || x.aliases.some((y) => y.toLowerCase() === key));
  }
  private getMerchant(id: string) {
    return this.db.select().from(merchants).where(and(eq(merchants.id, id), eq(merchants.ledgerId, this.ledgerId))).get();
  }
  private aliasesOf(merchantId: string) {
    return this.db.select().from(merchantAliases).where(and(eq(merchantAliases.ledgerId, this.ledgerId), eq(merchantAliases.merchantId, merchantId))).all();
  }
  private insertAlias(merchantId: string, alias: string) {
    const id = randomUUID();
    this.db.insert(merchantAliases).values({ id, ledgerId: this.ledgerId, merchantId, alias }).run();
    return id;
  }
  /** 改名：名称在账本内唯一；交易与待确认草稿上的商户显示名同步（系统同步，不改版本号）；旧名字留作别名，账单里的旧名字仍能认出 */
  renameMerchant(id: string, name: string): Result {
    return this.atomic(() => {
      const m = this.getMerchant(id) ?? notFound(t.rule.merchantNotFound);
      const n = filledName(name) || rule(t.rule.nameRequired, 'name');
      if (n === m.name) return { ok: true, message: t.result.done };
      const clash = this.merchantsUsingName(n).find((x) => x.id !== m.id);
      if (clash) rule(t.rule.merchantNameTaken(n, clash.name), 'name');
      const own = this.aliasesOf(m.id).map((a) => a.alias);
      if (!own.includes(m.name)) this.insertAlias(m.id, m.name);
      if (!own.includes(n)) this.insertAlias(m.id, n);
      this.db.update(merchants).set({ name: n }).where(and(eq(merchants.id, m.id), eq(merchants.ledgerId, this.ledgerId))).run();
      // 由草稿入账的退款显示名带「退款」后缀，改名时保留
      const refundOld = `${m.name} ${t.refundSuffix}`;
      const mine = and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.merchantId, m.id));
      const refunds = this.db.update(transactions).set({ merchantName: `${n} ${t.refundSuffix}` }).where(and(mine, eq(transactions.merchantName, refundOld))).run().changes;
      const others = this.db.update(transactions).set({ merchantName: n }).where(and(mine, ne(transactions.merchantName, `${n} ${t.refundSuffix}`))).run().changes;
      for (const d of this.pendingDrafts()) {
        const p = d.payload as { kind?: string; merchantId?: string | null; merchantName?: string };
        if (d.kind !== 'transaction' || p.merchantId !== m.id) continue;
        const merchantName = p.kind === 'refund' ? `${n} ${t.refundSuffix}` : n;
        this.db.update(drafts).set({ payload: { ...p, merchantName } }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, this.ledgerId))).run();
      }
      return { ok: true, message: t.result.merchantRenamed(m.name, n, refunds + others) };
    });
  }
  /** 加别名：同一账本里一个名字只识别一个商户，已是别的商户的名称或别名时拒绝（不区分大小写，与识别规则一致） */
  addMerchantAlias(id: string, alias: string): Result<{ id: string }> {
    return this.atomic(() => {
      const m = this.getMerchant(id) ?? notFound(t.rule.merchantNotFound);
      const a = filledName(alias) || rule(t.rule.aliasRequired, 'alias');
      if ([...a].length > MERCHANT_ALIAS_MAX) rule(t.rule.aliasTooLong(MERCHANT_ALIAS_MAX), 'alias');
      for (const x of this.merchantsUsingName(a)) {
        if (x.id === m.id) rule(t.rule.aliasDuplicate(a), 'alias');
        rule(t.rule.aliasTaken(a, x.name), 'alias');
      }
      const aliasId = this.insertAlias(m.id, a);
      return { ok: true, message: t.result.aliasAdded(a, m.name), data: { id: aliasId } };
    });
  }
  removeMerchantAlias(id: string, aliasId: string): Result {
    return this.atomic(() => {
      const m = this.getMerchant(id) ?? notFound(t.rule.merchantNotFound);
      const a = this.aliasesOf(m.id).find((x) => x.id === aliasId) ?? notFound(t.rule.aliasNotFound);
      this.db.delete(merchantAliases).where(and(eq(merchantAliases.id, a.id), eq(merchantAliases.ledgerId, this.ledgerId))).run();
      return { ok: true, message: t.result.aliasRemoved(a.alias, m.name) };
    });
  }
  /** 删除没有交易的商户，别名与规则一起删；认到它的待确认草稿改为未知商户（确认时照常新建商户） */
  deleteMerchant(id: string): Result {
    return this.atomic(() => {
      const m = this.getMerchant(id) ?? notFound(t.rule.merchantNotFound);
      const n = this.db.select({ n: sql<number>`count(*)` }).from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.merchantId, m.id))).get()!.n;
      if (n) rule(t.rule.merchantHasTx(m.name, n));
      for (const d of this.pendingDrafts()) {
        const p = d.payload as { merchantId?: string | null; merchantName?: string };
        if (d.kind !== 'transaction' || p.merchantId !== m.id) continue;
        const flags = { ...(d.flags as DraftFlags), unknownMerchant: p.merchantName ?? m.name };
        this.db.update(drafts).set({ payload: { ...p, merchantId: null }, flags }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, this.ledgerId))).run();
      }
      this.db.delete(merchantAliases).where(and(eq(merchantAliases.ledgerId, this.ledgerId), eq(merchantAliases.merchantId, m.id))).run();
      this.db.delete(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), eq(categoryRules.merchantId, m.id))).run();
      this.db.delete(merchants).where(and(eq(merchants.id, m.id), eq(merchants.ledgerId, this.ledgerId))).run();
      return { ok: true, message: t.result.merchantDeleted(m.name) };
    });
  }
  /** 合并的计划：校验勾选、找出要迁的交易与草稿、要并入的别名、规则处理。预览与合并共用 */
  private mergePlan(keepId: string, ids: string[]) {
    const uniq = [...new Set(Array.isArray(ids) ? ids : [])];
    if (uniq.length < 2) rule(t.rule.mergeNeedTwo);
    if (!uniq.includes(keepId)) rule(t.rule.mergeKeepInList);
    const all = uniq.map((x) => this.getMerchant(x) ?? notFound(t.rule.merchantNotFound));
    const keep = all.find((m) => m.id === keepId)!;
    const others = all.filter((m) => m.id !== keepId);
    const otherIds = others.map((m) => m.id);
    const txs = this.db.select({ id: transactions.id, merchantId: transactions.merchantId, merchantName: transactions.merchantName }).from(transactions)
      .where(and(eq(transactions.ledgerId, this.ledgerId), inArray(transactions.merchantId, otherIds))).orderBy(sql`rowid`).all();
    const pending = this.pendingDrafts().filter((d) => d.kind === 'transaction' && otherIds.includes((d.payload as { merchantId?: string | null }).merchantId ?? ''));
    const aliases = this.db.select().from(merchantAliases).where(and(eq(merchantAliases.ledgerId, this.ledgerId), inArray(merchantAliases.merchantId, otherIds))).orderBy(sql`rowid`).all();
    // 被并入商户的名字与别名，与保留商户已有的名字、别名不分大小写去重
    const seen = new Set([keep.name, ...this.aliasesOf(keep.id).map((a) => a.alias)].map((x) => x.toLowerCase()));
    const newAliases: string[] = [];
    for (const m of others) {
      for (const a of [m.name, ...aliases.filter((x) => x.merchantId === m.id).map((x) => x.alias)]) {
        if (seen.has(a.toLowerCase())) continue;
        seen.add(a.toLowerCase());
        newAliases.push(a);
      }
    }
    const keepRule = this.db.select().from(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), eq(categoryRules.merchantId, keep.id))).get();
    // 被并入商户的规则，最近学到 / 设置的在前
    const otherRules = this.db.select().from(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), inArray(categoryRules.merchantId, otherIds)))
      .orderBy(desc(categoryRules.learnedOn), sql`rowid desc`).all();
    const movedRule = keepRule ? null : (otherRules[0] ?? null);
    return { keep, others, txs, pending, aliases, newAliases, keepRule, otherRules, movedRule };
  }
  mergePreview(keepId: string, ids: string[]): MergePreview {
    const p = this.mergePlan(keepId, ids);
    const cats = this.categoryMap();
    const label = (id: string) => this.categoryPath(id, cats);
    const kept = p.keepRule ?? p.movedRule;
    const rule: MergePreview['rule'] = !kept ? { kind: 'none', merchantName: '', categoryLabel: '', dropped: 0 } : {
      kind: p.keepRule ? 'keep' : 'move',
      merchantName: p.keepRule ? p.keep.name : p.others.find((m) => m.id === kept.merchantId)!.name,
      categoryLabel: label(kept.categoryId),
      dropped: p.otherRules.length - (p.keepRule ? 0 : 1),
    };
    const keepCat = this.categoryForMerchant(p.keep.id);
    const categoryDiffers = p.others.some((m) => {
      const c = this.categoryForMerchant(m.id);
      return c != null && c !== keepCat;
    });
    return { keepName: p.keep.name, txCount: p.txs.length, draftCount: p.pending.length, aliases: p.newAliases, rule, categoryDiffers };
  }
  /**
   * 合并（单事务）：被并入商户的交易与未确认草稿改指保留商户并同步显示名（系统整理，不改版本号）；名字与别名并入为保留商户的别名；
   * 规则：保留商户有就保留，否则改指被并入中最近的一条；被并入商户删除。不改任何交易的分类。写一条合并记录，保存撤销所需快照
   */
  mergeMerchants(keepId: string, ids: string[]): Result<{ id: string }> {
    return this.atomic(() => {
      const p = this.mergePlan(keepId, ids);
      const { keep, others } = p;
      const otherIds = others.map((m) => m.id);
      const snapshot: MergeSnapshot = {
        merchants: others.map((m) => ({ id: m.id, name: m.name, categoryId: m.categoryId, createdAt: m.createdAt })),
        aliases: p.aliases.map((a) => ({ id: a.id, merchantId: a.merchantId, alias: a.alias })),
        rules: p.otherRules.map((r) => ({ id: r.id, merchantId: r.merchantId, categoryId: r.categoryId, source: r.source, learnedOn: r.learnedOn })),
        movedRuleId: p.movedRule?.id ?? null,
        transactions: p.txs.map((x) => ({ id: x.id, merchantId: x.merchantId!, merchantName: x.merchantName })),
        drafts: p.pending.map((d) => {
          const pl = d.payload as { merchantId: string; merchantName: string };
          return { id: d.id, merchantId: pl.merchantId, merchantName: pl.merchantName };
        }),
        addedAliasIds: [],
      };
      // 由草稿入账的退款显示名带「退款」后缀，合并时保留（与改名一致）
      const refundNames = new Set(others.map((m) => `${m.name} ${t.refundSuffix}`));
      for (const x of p.txs) {
        const merchantName = refundNames.has(x.merchantName) ? `${keep.name} ${t.refundSuffix}` : keep.name;
        this.db.update(transactions).set({ merchantId: keep.id, merchantName }).where(and(eq(transactions.id, x.id), eq(transactions.ledgerId, this.ledgerId))).run();
      }
      for (const d of p.pending) {
        const pl = d.payload as { kind?: string };
        const merchantName = pl.kind === 'refund' ? `${keep.name} ${t.refundSuffix}` : keep.name;
        this.db.update(drafts).set({ payload: { ...pl, merchantId: keep.id, merchantName } }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, this.ledgerId))).run();
      }
      snapshot.addedAliasIds = p.newAliases.map((a) => this.insertAlias(keep.id, a));
      if (p.movedRule) this.db.update(categoryRules).set({ merchantId: keep.id }).where(and(eq(categoryRules.id, p.movedRule.id), eq(categoryRules.ledgerId, this.ledgerId))).run();
      this.db.delete(merchantAliases).where(and(eq(merchantAliases.ledgerId, this.ledgerId), inArray(merchantAliases.merchantId, otherIds))).run();
      this.db.delete(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), inArray(categoryRules.merchantId, otherIds))).run();
      this.db.delete(merchants).where(and(eq(merchants.ledgerId, this.ledgerId), inArray(merchants.id, otherIds))).run();
      const id = randomUUID();
      this.db.insert(merchantMerges).values({ id, ledgerId: this.ledgerId, keepId: keep.id, keepName: keep.name, snapshot }).run();
      return { ok: true, message: t.result.merged(keep.name, p.txs.length), data: { id } };
    });
  }
  /** 最近合并，新的在前；保留商户还在时显示它现在的名字 */
  listMerges(limit = 10): MergeRecordView[] {
    const names = new Map(this.db.select({ id: merchants.id, name: merchants.name }).from(merchants).where(eq(merchants.ledgerId, this.ledgerId)).all().map((m) => [m.id, m.name]));
    return this.db.select().from(merchantMerges).where(eq(merchantMerges.ledgerId, this.ledgerId)).orderBy(sql`rowid desc`).limit(limit).all().map((r) => ({
      id: r.id, keepId: r.keepId, keepName: names.get(r.keepId) ?? r.keepName, absorbed: r.snapshot.merchants.map((m) => m.name),
      txCount: r.snapshot.transactions.length, aliasCount: r.snapshot.addedAliasIds.length, ruleMoved: !!r.snapshot.movedRuleId, createdAt: r.createdAt, undoneAt: r.undoneAt,
    }));
  }
  /**
   * 撤销合并（单事务）：按原 ID 恢复被并入商户、别名、规则；记录里仍指向保留商户的交易与待确认草稿改回原商户与原显示名（已删的跳过）；
   * 移除合并时新加的别名。合并后新增的交易留在保留商户。只能撤销保留商户最近一次未撤销的合并
   */
  undoMerge(id: string): Result {
    return this.atomic(() => {
      const rec = this.db.select().from(merchantMerges).where(and(eq(merchantMerges.id, id), eq(merchantMerges.ledgerId, this.ledgerId))).get() ?? notFound(t.rule.mergeNotFound);
      if (rec.undoneAt) rule(t.rule.mergeUndone);
      const s = rec.snapshot;
      // 之后的未撤销合并里，保留商户又当了保留方或被并入，都要先撤销那次
      const live = this.db.select({ id: merchantMerges.id, keepId: merchantMerges.keepId, snapshot: merchantMerges.snapshot }).from(merchantMerges)
        .where(and(eq(merchantMerges.ledgerId, this.ledgerId), isNull(merchantMerges.undoneAt))).orderBy(sql`rowid`).all();
      const newer = live.slice(live.findIndex((x) => x.id === rec.id) + 1);
      const keep = this.getMerchant(rec.keepId);
      if (newer.some((x) => x.keepId === rec.keepId || x.snapshot.merchants.some((m) => m.id === rec.keepId))) rule(t.rule.mergeUndoNewerFirst(keep?.name ?? rec.keepName));
      if (!keep) rule(t.rule.mergeKeepGone(rec.keepName));
      // 一个名字只识别一个商户：恢复的名称与别名撞上别的商户（名称或别名，不分大小写）就拒绝；
      // 保留商户按撤销后的样子比对——合并时加的别名会被移除，现在的名称与其余别名留下
      const added = new Set(s.addedAliasIds);
      const keepNames = new Set([keep!.name, ...this.aliasesOf(rec.keepId).filter((a) => !added.has(a.id)).map((a) => a.alias)].map((x) => x.toLowerCase()));
      for (const n of [...s.merchants.map((m) => m.name), ...s.aliases.map((a) => a.alias)]) {
        const clash = this.merchantsUsingName(n).find((x) => x.id !== rec.keepId) ?? (keepNames.has(n.toLowerCase()) ? keep! : undefined);
        // 撞上的是商户名称：名称去不掉，只能先改名，改名后旧名又会留作别名
        if (clash) rule((clash.name.toLowerCase() === n.toLowerCase() ? t.rule.mergeUndoNameIsMerchant : t.rule.mergeUndoNameTaken)(n, clash.name));
      }
      const ledgerId = this.ledgerId;
      if (s.addedAliasIds.length) this.db.delete(merchantAliases).where(and(eq(merchantAliases.ledgerId, ledgerId), inArray(merchantAliases.id, s.addedAliasIds))).run();
      // 改指保留商户的规则：合并后没动过才收回；被改写过（又学到或改了分类）就留在保留商户，被并入商户用新 id 恢复原规则
      const moved = s.rules.find((r) => r.id === s.movedRuleId);
      const cur = moved && this.db.select().from(categoryRules).where(and(eq(categoryRules.ledgerId, ledgerId), eq(categoryRules.id, moved.id))).get();
      const untouched = cur && cur.merchantId === rec.keepId && cur.categoryId === moved.categoryId && cur.source === moved.source && cur.learnedOn === moved.learnedOn;
      if (untouched) this.db.delete(categoryRules).where(and(eq(categoryRules.ledgerId, ledgerId), eq(categoryRules.id, moved.id))).run();
      for (const m of s.merchants) this.db.insert(merchants).values({ ...m, ledgerId }).run();
      for (const a of s.aliases) this.db.insert(merchantAliases).values({ ...a, ledgerId }).run();
      for (const r of s.rules) this.db.insert(categoryRules).values({ ...r, ...(cur && !untouched && r.id === moved.id ? { id: randomUUID() } : {}), ledgerId }).run();
      let back = 0;
      for (const x of s.transactions) {
        back += this.db.update(transactions).set({ merchantId: x.merchantId, merchantName: x.merchantName })
          .where(and(eq(transactions.id, x.id), eq(transactions.ledgerId, ledgerId), eq(transactions.merchantId, rec.keepId))).run().changes;
      }
      const draftsBack = new Map(s.drafts.map((x) => [x.id, x]));
      for (const d of this.pendingDrafts()) {
        const orig = draftsBack.get(d.id);
        const pl = d.payload as { merchantId?: string | null };
        if (!orig || d.kind !== 'transaction' || pl.merchantId !== rec.keepId) continue;
        this.db.update(drafts).set({ payload: { ...pl, merchantId: orig.merchantId, merchantName: orig.merchantName } }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, ledgerId))).run();
      }
      this.db.update(merchantMerges).set({ undoneAt: nowIso() }).where(and(eq(merchantMerges.id, rec.id), eq(merchantMerges.ledgerId, ledgerId))).run();
      return { ok: true, message: t.result.mergeUndone(s.merchants.map((m) => m.name), back) };
    });
  }
  /**
   * 拆分的计划：校验商户与别名，找出要迁的交易与待确认草稿——来源为导入、账单原文（对方名称）包含该别名，不分大小写。
   * 不看商户显示名：它会被改名、合并改写成商户名。预览与拆分共用
   */
  private splitPlan(id: string, aliasId: string) {
    const m = this.getMerchant(id) ?? notFound(t.rule.merchantNotFound);
    // 与商户名相同的那条别名只用于识别，不能拆
    const a = this.aliasesOf(m.id).find((x) => x.id === aliasId && x.alias !== m.name) ?? notFound(t.rule.aliasNotFound);
    const key = a.alias.toLowerCase();
    const hit = (raw: string | null | undefined) => (raw ?? '').toLowerCase().includes(key);
    const txs = this.db.select({ id: transactions.id, merchantName: transactions.merchantName, counterparty: transactions.counterparty }).from(transactions)
      .where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.merchantId, m.id), inArray(transactions.source, ['alipay', 'wechat']))).orderBy(sql`rowid`).all()
      .filter((x) => hit(x.counterparty));
    const pending = this.pendingDrafts().filter((d) => {
      const p = d.payload as { merchantId?: string | null; counterparty?: string | null };
      return d.kind === 'transaction' && (d.source === 'alipay' || d.source === 'wechat') && p.merchantId === m.id && hit(p.counterparty);
    });
    return { m, a, txs, pending };
  }
  splitPreview(id: string, aliasId: string): { txCount: number; draftCount: number } {
    const p = this.splitPlan(id, aliasId);
    return { txCount: p.txs.length, draftCount: p.pending.length };
  }
  /**
   * 拆出别名（单事务）：新建商户（不带默认分类和规则），别名从原商户移过去（新行、新 ID，未撤销合并快照里的别名 ID 不会指到新商户）；
   * 选择迁移时把计划里的导入交易与待确认草稿改指新商户并同步显示名（系统整理，不改分类与版本号）。不写合并记录
   */
  splitMerchant(id: string, input: { aliasId: string; name: string; moveTransactions: boolean }): Result<{ id: string }> {
    return this.atomic(() => {
      const { m, a, txs, pending } = this.splitPlan(id, input.aliasId);
      const n = filledName(input.name) || rule(t.rule.nameRequired, 'name');
      // 一个名字只识别一个商户；新名字就是拆出的别名时，原商户占着它只因为这条别名，不算重名
      const same = n.toLowerCase() === a.alias.toLowerCase();
      const clash = this.merchantsUsingName(n).find((x) => !(same && x.id === m.id));
      if (clash) rule(t.rule.splitNameTaken(n, clash.name), 'name');
      const created = this.addMerchant({ name: n, aliases: same ? [] : [a.alias] });
      this.db.delete(merchantAliases).where(and(eq(merchantAliases.id, a.id), eq(merchantAliases.ledgerId, this.ledgerId))).run();
      const moved = input.moveTransactions ? txs : [];
      // 由草稿入账的退款显示名带「退款」后缀，迁移时保留（与改名、合并一致）
      const refundOld = `${m.name} ${t.refundSuffix}`;
      for (const x of moved) {
        const merchantName = x.merchantName === refundOld ? `${n} ${t.refundSuffix}` : n;
        this.db.update(transactions).set({ merchantId: created.id, merchantName }).where(and(eq(transactions.id, x.id), eq(transactions.ledgerId, this.ledgerId))).run();
      }
      const movedDrafts = input.moveTransactions ? pending : [];
      for (const d of movedDrafts) {
        const pl = d.payload as { kind?: string };
        const merchantName = pl.kind === 'refund' ? `${n} ${t.refundSuffix}` : n;
        this.db.update(drafts).set({ payload: { ...pl, merchantId: created.id, merchantName } }).where(and(eq(drafts.id, d.id), eq(drafts.ledgerId, this.ledgerId))).run();
      }
      return { ok: true, message: t.result.merchantSplit(a.alias, m.name, n, moved.length, movedDrafts.length), data: { id: created.id } };
    });
  }
  addMerchant(input: { name: string; aliases?: string[]; categoryId?: string | null }) {
    const id = randomUUID();
    this.db.insert(merchants).values({ id, ledgerId: this.ledgerId, name: input.name, categoryId: input.categoryId ?? null }).run();
    for (const alias of new Set([input.name, ...(input.aliases ?? [])])) this.db.insert(merchantAliases).values({ id: randomUUID(), ledgerId: this.ledgerId, merchantId: id, alias }).run();
    return { id, name: input.name };
  }
  /**
   * 商户识别（不区分大小写）：先找名称或别名与原文完全相等的；没有时找原文包含其名称或别名的，取命中的名字最长的那个，
   * 一样长按建立顺序。拆出别名后，「美团买菜」这类更具体的名字才能认到新商户而不是先建的「美团」
   */
  merchantFor(name: string | null | undefined, list = this.loadMerchants()) {
    if (!name) return null;
    const n = name.toLowerCase();
    const keys = (m: (typeof list)[number]) => [m.name, ...m.aliases].filter(Boolean).map((x) => x.toLowerCase());
    const exact = list.find((m) => keys(m).includes(n));
    if (exact) return exact;
    let best: (typeof list)[number] | null = null;
    let bestLen = 0;
    for (const m of list) {
      const len = Math.max(0, ...keys(m).filter((k) => n.includes(k)).map((k) => k.length));
      if (len > bestLen) [best, bestLen] = [m, len];
    }
    return best;
  }
  /**
   * 商户自动选的分类：规则优先，其次商户默认分类。给了交易类型时只取收支类型对得上的（收入配收入分类，支出与退款配支出分类），
   * 规则对不上就看默认分类，都对不上不填（用户 2026-12-06 决定）
   */
  categoryForMerchant(merchantId: string | null, kind?: TxKind): string | null {
    if (!merchantId) return null;
    const learned = this.db.select().from(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), eq(categoryRules.merchantId, merchantId))).get();
    const fallback = this.db.select().from(merchants).where(eq(merchants.id, merchantId)).get()?.categoryId ?? null;
    const candidates = [learned?.categoryId ?? null, fallback];
    if (!kind) return candidates.find((c) => c != null) ?? null;
    const want = kind === 'income' ? 'income' : 'expense';
    return candidates.find((c) => c != null && this.getCategory(c)?.kind === want) ?? null;
  }

  // ───────────────────────── 商户 → 分类规则 ─────────────────────────
  /** 规则列表：最近学到 / 设置的在前 */
  listRules() {
    const cats = this.categoryMap();
    return this.db.select({ id: categoryRules.id, merchantId: categoryRules.merchantId, merchantName: merchants.name, categoryId: categoryRules.categoryId, source: categoryRules.source, learnedOn: categoryRules.learnedOn })
      .from(categoryRules).innerJoin(merchants, eq(merchants.id, categoryRules.merchantId))
      .where(eq(categoryRules.ledgerId, this.ledgerId)).orderBy(desc(categoryRules.learnedOn), sql`${categoryRules}.rowid desc`).all()
      .map((r) => ({ ...r, categoryLabel: this.categoryPath(r.categoryId, cats) }));
  }
  private getRule(id: string) {
    return this.db.select().from(categoryRules).where(and(eq(categoryRules.id, id), eq(categoryRules.ledgerId, this.ledgerId))).get();
  }
  private ruleCategory(categoryId: string) {
    const id = (typeof categoryId === 'string' ? categoryId : '') || rule(t.rule.selectCategory, 'categoryId');
    return this.getCategory(id) ?? notFound(t.rule.categoryNotFound);
  }
  /** 手动新建：商户已有规则时拒绝，让用户去改那条 */
  addRule(input: { merchantId: string; categoryId: string }): Result<{ id: string }> {
    return this.atomic(() => {
      const mid = (typeof input.merchantId === 'string' ? input.merchantId : '') || rule(t.rule.selectMerchant, 'merchantId');
      const m = this.getMerchant(mid) ?? notFound(t.rule.merchantNotFound);
      const cat = this.ruleCategory(input.categoryId);
      const old = this.db.select().from(categoryRules).where(and(eq(categoryRules.ledgerId, this.ledgerId), eq(categoryRules.merchantId, m.id))).get();
      if (old) rule(t.rule.ruleExists(m.name, this.categoryPath(old.categoryId)), 'merchantId');
      const id = randomUUID();
      this.db.insert(categoryRules).values({ id, ledgerId: this.ledgerId, merchantId: m.id, categoryId: cat.id, source: 'manual', learnedOn: this.today }).run();
      return { ok: true, message: t.result.ruleAdded(m.name, this.categoryPath(cat.id)), data: { id } };
    });
  }
  /** 改分类：来源改为手动、日期为今天；不回写已入账交易 */
  updateRule(id: string, categoryId: string): Result {
    return this.atomic(() => {
      const r = this.getRule(id) ?? notFound(t.rule.ruleNotFound);
      const cat = this.ruleCategory(categoryId);
      this.db.update(categoryRules).set({ categoryId: cat.id, source: 'manual', learnedOn: this.today }).where(and(eq(categoryRules.id, r.id), eq(categoryRules.ledgerId, this.ledgerId))).run();
      return { ok: true, message: t.result.ruleUpdated(this.getMerchant(r.merchantId)?.name ?? '', this.categoryPath(cat.id)) };
    });
  }
  /** 删除规则并清空该商户的默认分类：之后不再自动填分类，直到再次学到（prd 用户故事 57）；不回写已入账交易 */
  deleteRule(id: string): Result {
    return this.atomic(() => {
      const r = this.getRule(id) ?? notFound(t.rule.ruleNotFound);
      this.db.delete(categoryRules).where(and(eq(categoryRules.id, r.id), eq(categoryRules.ledgerId, this.ledgerId))).run();
      this.db.update(merchants).set({ categoryId: null }).where(and(eq(merchants.id, r.merchantId), eq(merchants.ledgerId, this.ledgerId))).run();
      return { ok: true, message: t.result.ruleDeleted(this.getMerchant(r.merchantId)?.name ?? '') };
    });
  }

  // ───────────────────────── 汇率 ─────────────────────────
  convertToCNY(minor: number, cur: Currency, date: string) {
    const r = rateFor(this.db, this.ledgerId, cur, date);
    if (!r) return { value: 0, rate: null as number | null, rateDate: null as string | null, fallback: true, missing: true };
    return { value: convertToBase(minor, cur, r.rate), rate: r.rate, rateDate: r.rateDate, fallback: r.rateDate !== date };
  }
  /** 带缓存的折算，用于一次查询里的大量交易 */
  private fxMemo() {
    const cache = new Map<string, ReturnType<LedgerService['convertToCNY']>>();
    return (minor: number, cur: Currency, date: string) => {
      if (cur === 'CNY') return { value: minor, fallback: false };
      const k = `${cur}|${date}`;
      let unit = cache.get(k);
      if (!unit) cache.set(k, (unit = this.convertToCNY(10 ** CURRENCIES[cur].digits * 100, cur, date)));
      if (unit.rate == null) return { value: 0, fallback: true };
      return { value: convertToBase(minor, cur, unit.rate), fallback: unit.fallback };
    };
  }
  /** 金额从一种币种换到另一种（经人民币）；缺汇率时返回缺的币种，调用方不得按 0 写库 */
  private convertBetween(minor: number, from: Currency, to: Currency, date: string): { value: number } | { missing: Currency } {
    if (from === to) return { value: minor };
    const src = rateFor(this.db, this.ledgerId, from, date);
    if (!src) return { missing: from };
    const cny = convertToBase(minor, from, src.rate);
    if (to === 'CNY') return { value: cny };
    const r = rateFor(this.db, this.ledgerId, to, date);
    if (!r) return { missing: to };
    return { value: convertFromBase(cny, to, r.rate) };
  }
  setManualRate(date: string, currency: Currency, rate: number): Result {
    if (!isIsoDate(date)) rule(t.rule.invalidDate, 'date');
    if (!isCurrency(currency) || currency === 'CNY') rule(t.rule.invalidCurrency, 'currency');
    if (!(typeof rate === 'number' && rate > 0 && Number.isFinite(rate))) rule(t.rule.rateInvalid, 'rate');
    this.db.insert(fxOverrides).values({ ledgerId: this.ledgerId, date, currency, rate }).onConflictDoUpdate({ target: [fxOverrides.ledgerId, fxOverrides.date, fxOverrides.currency], set: { rate } }).run();
    return { ok: true, message: t.result.rateSaved };
  }
  private fxCurrency(currency: unknown): asserts currency is 'USD' | 'JPY' {
    if (currency !== 'USD' && currency !== 'JPY') rule(t.rule.invalidCurrency, 'currency');
  }
  /** 汇率月视图：手动覆盖按账本，自动汇率全站共用；取用规则同 rateFor */
  fxMonth(currency: Currency, month: string) {
    this.fxCurrency(currency);
    if (!(typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) && isIsoDate(`${month}-01`))) rule(t.rule.invalidMonth, 'month');
    const from = `${month}-01`;
    const to = monthEnd(month);
    const auto = new Map(this.db.select().from(fxRates).where(and(eq(fxRates.currency, currency), gte(fxRates.date, from), lte(fxRates.date, to))).all().map((r) => [r.date, r.rate]));
    const manual = new Map(this.db.select().from(fxOverrides).where(and(eq(fxOverrides.ledgerId, this.ledgerId), eq(fxOverrides.currency, currency), gte(fxOverrides.date, from), lte(fxOverrides.date, to))).all().map((r) => [r.date, r.rate]));
    const days: FxDay[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const source = manual.has(d) ? 'manual' : auto.has(d) ? 'auto' : 'missing';
      const used = source === 'missing' ? rateFor(this.db, this.ledgerId, currency, d) : null;
      days.push({ date: d, source, rate: used ? used.rate : source === 'missing' ? null : (manual.get(d) ?? auto.get(d)!), rateDate: used ? used.rateDate : source === 'missing' ? null : d, autoRate: auto.get(d) ?? null });
    }
    // 最晚一条手动汇率的日期：界面翻页上限取它所在月与当月中较晚的，以后月份的手动汇率才看得到、删得掉
    const last = this.db.select({ date: fxOverrides.date }).from(fxOverrides).where(and(eq(fxOverrides.ledgerId, this.ledgerId), eq(fxOverrides.currency, currency))).orderBy(desc(fxOverrides.date)).limit(1).get();
    return { currency, month, days, lastManual: last?.date ?? null };
  }
  /** 批量写入手动汇率：日期范围 + 单一汇率，或日期→汇率列表；任一条无效整批拒绝，单个事务写入 */
  setManualRates(currency: Currency, input: { from?: unknown; to?: unknown; rate?: unknown; items?: unknown }): Result<{ count: number }> {
    this.fxCurrency(currency);
    const validRate = (r: unknown): r is number => typeof r === 'number' && Number.isFinite(r) && r > 0;
    let items: { date: string; rate: number }[];
    if (input.items === undefined) {
      const { from, to, rate } = input;
      if (!isIsoDate(from)) rule(t.rule.invalidDate, 'from');
      if (!isIsoDate(to)) rule(t.rule.invalidDate, 'to');
      const f = from as string;
      const e = to as string;
      if (f > e) rule(t.rule.fxRangeOrder, 'to');
      if (diffDays(e, f) + 1 > FX_BATCH_MAX) rule(t.rule.fxBatchTooMany(FX_BATCH_MAX), 'to');
      if (!validRate(rate)) rule(t.rule.rateInvalid, 'rate');
      items = [];
      for (let d = f; d <= e; d = addDays(d, 1)) items.push({ date: d, rate: rate as number });
    } else {
      const raw = input.items;
      if (!Array.isArray(raw) || raw.length === 0) rule(t.rule.fxBatchEmpty, 'items');
      const list = raw as unknown[];
      if (list.length > FX_BATCH_MAX) rule(t.rule.fxBatchTooMany(FX_BATCH_MAX), 'items');
      const rows: RowError[] = [];
      const seen = new Set<string>();
      list.forEach((x, index) => {
        const { date, rate } = (x && typeof x === 'object' ? x : {}) as { date?: unknown; rate?: unknown };
        if (!isIsoDate(date)) rows.push({ index, field: 'date', message: t.rule.invalidDate });
        else if (seen.has(date)) rows.push({ index, field: 'date', message: t.rule.fxDuplicateDate(date) });
        else if (!validRate(rate)) rows.push({ index, field: 'rate', message: t.rule.rateInvalid });
        if (isIsoDate(date)) seen.add(date);
      });
      if (rows.length) throw new RowsRuleError(t.rule.fxRowsInvalid(rows.length), 'items', rows);
      items = (list as { date: string; rate: number }[]).map(({ date, rate }) => ({ date, rate }));
    }
    return this.atomic(() => {
      for (const { date, rate } of items) {
        this.db.insert(fxOverrides).values({ ledgerId: this.ledgerId, date, currency, rate }).onConflictDoUpdate({ target: [fxOverrides.ledgerId, fxOverrides.date, fxOverrides.currency], set: { rate } }).run();
      }
      return { ok: true, message: t.result.ratesSaved(items.length), data: { count: items.length } };
    });
  }
  /** 批量删除自己账本里某币种的手动覆盖；删后这些天回到自动汇率 */
  deleteManualRates(currency: Currency, dates: unknown): Result<{ count: number }> {
    this.fxCurrency(currency);
    if (!Array.isArray(dates) || dates.length === 0) rule(t.rule.fxDeleteEmpty, 'dates');
    const list = dates as unknown[];
    if (list.length > FX_BATCH_MAX) rule(t.rule.fxBatchTooMany(FX_BATCH_MAX), 'dates');
    if (!list.every(isIsoDate)) rule(t.rule.invalidDate, 'dates');
    return this.atomic(() => {
      const r = this.db.delete(fxOverrides).where(and(eq(fxOverrides.ledgerId, this.ledgerId), eq(fxOverrides.currency, currency), inArray(fxOverrides.date, list as string[]))).run();
      return { ok: true, message: t.result.ratesDeleted(r.changes), data: { count: r.changes } };
    });
  }

  // ───────────────────────── 账户 ─────────────────────────
  private account(id: string | null | undefined): AccountRow | undefined {
    if (!id) return undefined;
    return this.db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.ledgerId, this.ledgerId))).get();
  }
  private accountMap() {
    return new Map(this.db.select().from(accounts).where(eq(accounts.ledgerId, this.ledgerId)).all().map((a) => [a.id, a]));
  }
  listAccounts(opts: { includeArchived?: boolean } = {}) {
    return this.db.select().from(accounts).where(and(eq(accounts.ledgerId, this.ledgerId), opts.includeArchived ? undefined : eq(accounts.archived, false)))
      .orderBy(asc(accounts.sort), asc(accounts.createdAt)).all()
      .map((a) => ({ ...a, typeLabel: t.accountType[a.type] }));
  }
  private validateAccountInput(x: Partial<{ name: string; type: AccountType; currency: Currency; last4: string | null }>, partial: boolean) {
    if (!partial || x.name !== undefined) if (!filledName(x.name)) rule(t.rule.nameRequired, 'name');
    if (!partial || x.type !== undefined) if (typeof x.type !== 'string' || !accounts.type.enumValues.includes(x.type)) rule(t.rule.selectAccount, 'type');
    if (!partial || x.currency !== undefined) if (!isCurrency(x.currency)) rule(t.rule.invalidCurrency, 'currency');
  }
  addAccount(input: { name: string; type: AccountType; currency: Currency; last4?: string | null }): Result<AccountRow> {
    this.validateAccountInput(input, false);
    const row = this.db.insert(accounts).values({
      id: randomUUID(), ledgerId: this.ledgerId, name: input.name.trim(), type: input.type, currency: input.currency,
      last4: input.last4 || null, sort: Date.now() % 1e9,
    }).returning().get();
    return { ok: true, message: t.result.accountAdded(row.name), data: row };
  }
  updateAccount(id: string, changes: Partial<{ name: string; type: AccountType; currency: Currency; last4: string | null }>, expectedVersion?: number): Result<AccountRow> {
    return this.atomic(() => {
      const a = this.account(id) ?? notFound(t.rule.accountNotFound);
      assertVersion(a.version, expectedVersion);
      this.validateAccountInput(changes, true);
      // 只接受可编辑字段，其余（如 ledgerId、已删除的余额相关字段）一律忽略
      const set: Partial<AccountRow> = {};
      for (const k of ['name', 'type', 'last4'] as const) if (changes[k] !== undefined) (set as Record<string, unknown>)[k] = changes[k];
      const row = this.db.update(accounts).set({ ...set, name: changes.name?.trim() ?? a.name, version: a.version + 1 }).where(eq(accounts.id, id)).returning().get();
      this.settle();
      return { ok: true, message: t.result.accountSaved(row.name), data: row };
    });
  }
  archiveAccount(accountId: string): Result {
    return this.atomic(() => {
      const acc = this.account(accountId) ?? notFound(t.rule.accountNotFound);
      const n = this.db.select({ n: sql<number>`count(*)` }).from(drafts)
        .where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.status, 'pending'), sql`json_extract(${drafts.payload}, '$.accountId') = ${acc.id}`))
        .get()!.n;
      if (n) rule(t.rule.archiveBlocked(n, acc.name));
      this.db.update(accounts).set({ archived: true, version: acc.version + 1 }).where(eq(accounts.id, acc.id)).run();
      return { ok: true, message: t.result.archived(acc.name) };
    });
  }
  unarchiveAccount(accountId: string): Result {
    const acc = this.account(accountId) ?? notFound(t.rule.accountNotFound);
    this.db.update(accounts).set({ archived: false, version: acc.version + 1 }).where(eq(accounts.id, acc.id)).run();
    return { ok: true, message: t.result.unarchived(acc.name) };
  }

  // ───────────────────────── 交易 ─────────────────────────
  getTransaction(id: string): TxRow | undefined {
    return this.db.select().from(transactions).where(and(eq(transactions.id, id), eq(transactions.ledgerId, this.ledgerId))).get();
  }
  addTransaction(input: TxInput): Result<TxRow> {
    return this.atomic(() => {
      if (!MANUAL_TX_KINDS.includes(input.kind)) rule(t.rule.manualKind, 'kind');
      const acc = this.account(input.accountId) ?? rule(t.rule.selectAccount, 'accountId');
      if (acc.archived) rule(t.rule.accountArchived(acc.name), 'accountId');
      if (!(Number.isInteger(input.amount) && input.amount > 0)) rule(t.rule.amountPositive, 'amount');
      const date = input.date ?? this.today;
      if (!isIsoDate(date)) rule(t.rule.invalidDate, 'date');
      this.assertCategoryFor(input.categoryId, input.kind);
      const name = input.merchantName?.trim() ?? '';
      // 手动记账遇到新商户名时直接建商户，之后可按商户筛选与学习分类
      const m = this.merchantFor(name) ?? (name ? this.addMerchant({ name, categoryId: input.categoryId ?? null }) : null);
      const row: typeof transactions.$inferInsert = {
        id: randomUUID(), ledgerId: this.ledgerId, kind: input.kind, date, time: input.time ?? null, amount: input.amount, currency: acc.currency, accountId: acc.id,
        note: input.note?.trim() ?? '', source: 'manual' as const,
        merchantId: m?.id ?? null, merchantName: m?.name ?? name,
        categoryId: input.categoryId || this.categoryForMerchant(m?.id ?? null, input.kind),
      };
      if (input.original) {
        if (!isCurrency(input.original.currency)) rule(t.rule.invalidCurrency, 'originalCurrency');
        if (!(Number.isInteger(input.original.amount) && input.original.amount > 0)) rule(t.rule.amountPositive, 'originalAmount');
        if (input.original.currency !== acc.currency) Object.assign(row, { originalAmount: input.original.amount, originalCurrency: input.original.currency });
      }
      const saved = this.db.insert(transactions).values(row).returning().get();
      this.settle();
      return { ok: true, message: t.result.added(t.kind[saved.kind], saved.merchantName, formatMoney(saved.amount, saved.currency)), data: saved };
    });
  }
  editTransaction(id: string, changes: Partial<Pick<TxRow, (typeof EDITABLE_TX)[number]>>, expectedVersion?: number): Result<TxRow> {
    return this.atomic(() => {
      const tx = this.getTransaction(id) ?? notFound(t.rule.txNotFound);
      assertVersion(tx.version, expectedVersion);
      const set: Partial<TxRow> = {};
      for (const k of EDITABLE_TX) if (changes[k] !== undefined) (set as Record<string, unknown>)[k] = changes[k];
      if (set.amount !== undefined && !(Number.isInteger(set.amount) && set.amount > 0)) rule(t.rule.amountPositive, 'amount');
      if (set.date !== undefined && !isIsoDate(set.date)) rule(t.rule.invalidDate, 'date');
      if (set.originalCurrency != null && !isCurrency(set.originalCurrency)) rule(t.rule.invalidCurrency, 'originalCurrency');
      // 分类没变照常保存（与账户没变同理）；变了才校验
      if (set.categoryId !== undefined && set.categoryId !== tx.categoryId) this.assertCategoryFor(set.categoryId, tx.kind);
      if (set.accountId !== undefined) {
        const acc = this.account(set.accountId) ?? rule(t.rule.selectAccount, 'accountId');
        set.currency = acc.currency;
      }
      if (set.merchantName !== undefined) {
        const m = this.merchantFor(set.merchantName);
        set.merchantId = m?.id ?? null;
        set.merchantName = m?.name ?? set.merchantName.trim();
      }
      // 自动记的那一笔被修改：保留与那一期的关联，这一期仍显示已记账
      const row = this.db.update(transactions).set({ ...set, version: tx.version + 1, updatedAt: nowIso() }).where(eq(transactions.id, id)).returning().get();
      this.settle();
      return { ok: true, message: t.result.edited(row.merchantName || t.kind[row.kind], row.version), data: row };
    });
  }
  deleteTransaction(id: string, expectedVersion?: number): Result {
    return this.atomic(() => {
      const tx = this.getTransaction(id) ?? notFound(t.rule.txNotFound);
      assertVersion(tx.version, expectedVersion);
      this.removeTx(tx.id);
      this.settle();
      return { ok: true, message: t.result.deleted(tx.merchantName || t.kind[tx.kind], formatMoney(tx.amount, tx.currency)) };
    });
  }
  undoAutoPost(txId: string): Result {
    return this.atomic(() => {
      const tx = this.getTransaction(txId) ?? notFound(t.rule.txNotFound);
      if (tx.source !== 'subscription-auto') rule(t.rule.notAutoPost);
      this.removeTx(tx.id);
      this.settle();
      return { ok: true, message: t.result.autoPostUndone };
    });
  }
  /** 删除交易：记着这一笔的那一期转为已跳过，之后不再补记。交易的附件由外键级联一并删除 */
  private removeTx(id: string) {
    this.db.update(subscriptionPeriods).set({ state: 'skipped', matchedTxId: null }).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.matchedTxId, id))).run();
    this.db.update(transactions).set({ refundOf: null }).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.refundOf, id))).run();
    this.db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.ledgerId, this.ledgerId))).run();
  }
  listTransactions(q: TxQuery) {
    const cats = this.categoryMap();
    const conds: (SQL | undefined)[] = [eq(transactions.ledgerId, this.ledgerId)];
    if (q.keyword) {
      const k = `%${q.keyword.replace(/[%_]/g, (c) => `\\${c}`)}%`;
      conds.push(sql`(${transactions.merchantName} like ${k} escape '\\' or ${transactions.note} like ${k} escape '\\' or coalesce(${transactions.counterparty}, '') like ${k} escape '\\')`);
    }
    if (q.from) conds.push(gte(transactions.date, q.from));
    if (q.to) conds.push(lte(transactions.date, q.to));
    if (q.accountIds?.length) conds.push(inArray(transactions.accountId, q.accountIds));
    if (q.categoryId) {
      const ids = [q.categoryId, ...[...cats.values()].filter((c) => c.parentId === q.categoryId).map((c) => c.id)];
      // 与统计口径一致：关联了原支出的退款按原支出的分类筛选（原支出没有分类时用退款自己的），统计页点分类跳过来才对得上
      const orig = alias(transactions, 'orig');
      const origCat = this.db.select({ c: orig.categoryId }).from(orig).where(and(eq(orig.id, transactions.refundOf), eq(orig.ledgerId, transactions.ledgerId)));
      conds.push(inArray(sql`coalesce(${origCat}, ${transactions.categoryId})`, ids));
    }
    if (q.merchantId) conds.push(eq(transactions.merchantId, q.merchantId));
    if (q.min != null) conds.push(sql`abs(${transactions.amount}) >= ${q.min}`);
    if (q.max != null) conds.push(sql`abs(${transactions.amount}) <= ${q.max}`);
    if (q.kinds?.length) conds.push(inArray(transactions.kind, q.kinds));
    let query = this.db.select().from(transactions).where(and(...conds)).orderBy(desc(transactions.date), sql`coalesce(${transactions.time}, '') desc`, desc(transactions.createdAt)).$dynamic();
    if (q.limit) query = query.limit(q.limit).offset(q.offset ?? 0);
    const rows = query.all();
    return this.decorateTx(rows, cats);
  }
  countTransactions() {
    return this.db.select({ n: sql<number>`count(*)` }).from(transactions).where(eq(transactions.ledgerId, this.ledgerId)).get()!.n;
  }
  private decorateTx(rows: TxRow[], cats = this.categoryMap()) {
    const accs = this.accountMap();
    const fx = this.fxMemo();
    const ids = rows.map((r) => r.id);
    const linked = ids.length
      ? this.db.select({ txId: subscriptionPeriods.matchedTxId, name: subscriptions.name, subId: subscriptions.id }).from(subscriptionPeriods)
        .innerJoin(subscriptions, eq(subscriptions.id, subscriptionPeriods.subscriptionId))
        .where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), inArray(subscriptionPeriods.matchedTxId, ids))).all()
      : [];
    const refundIds = rows.map((r) => r.refundOf).filter((x): x is string => !!x);
    const refunds = refundIds.length ? this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), inArray(transactions.id, refundIds))).all() : [];
    return rows.map((r) => {
      const c = fx(r.amount, r.currency, r.date);
      const sub = linked.find((l) => l.txId === r.id);
      const ref = refunds.find((x) => x.id === r.refundOf);
      return {
        ...r, kindLabel: t.kind[r.kind], sourceLabel: t.source[r.source], accountName: accs.get(r.accountId)?.name ?? t.unmappedAccount,
        categoryLabel: this.categoryPath(r.categoryId, cats),
        amountCNY: c.value, fxFallback: c.fallback, subscriptionName: sub?.name ?? null, subscriptionId: sub?.subId ?? null,
        refundOfTx: ref ? { id: ref.id, date: ref.date, merchantName: ref.merchantName, amount: ref.amount } : null,
        // 与按分类筛选的口径一致：原支出有分类时按原支出归集，列表里另外注明
        refundCategoryLabel: ref?.categoryId ? this.categoryPath(ref.categoryId, cats) : null,
      };
    });
  }

  // ───────────────────────── 账单导入 ─────────────────────────
  createBatch(meta: { platform: Platform; format: string; fileName: string; fileHash?: string | null; filePath?: string | null; rowCount?: number }) {
    const id = randomUUID();
    this.db.insert(importBatches).values({ id, ledgerId: this.ledgerId, platform: meta.platform, format: meta.format, fileName: meta.fileName, fileHash: meta.fileHash ?? null, filePath: meta.filePath ?? null, rowCount: meta.rowCount ?? 0 }).run();
    return id;
  }
  private payMap(platform: string) {
    return new Map(this.db.select().from(payMethodMaps).where(and(eq(payMethodMaps.ledgerId, this.ledgerId), eq(payMethodMaps.platform, platform))).all().map((m) => [m.raw, m.accountId]));
  }
  private platformTxExists(platform: string, txId: string) {
    if (!txId) return false;
    const inTx = this.db.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.platform, platform), eq(transactions.platformTxId, txId))).get();
    if (inTx) return true;
    // 已撤销批次的草稿不算导入过：撤销时保留下来的交易已由上面的交易表判定
    return !!this.db.select({ id: drafts.id }).from(drafts).leftJoin(importBatches, eq(importBatches.id, drafts.batchId))
      .where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.platform, platform), eq(drafts.platformTxId, txId), ne(drafts.status, 'discarded'), or(isNull(importBatches.id), ne(importBatches.status, 'undone')))).get();
  }
  /** 标准行 → 草稿负载；跳过的返回 skip */
  private rowToPayload(platform: Platform, row: StandardRow, map: Map<string, string>): { skip: RowSkip } | { payload: TxPayload; needsManual?: string } {
    const cls = classifyRow(platform, row);
    if ('skip' in cls) return { skip: cls.skip };
    const payMethodRaw = row.payMethod?.trim() || DEFAULT_PAY_METHOD[platform];
    const payload: TxPayload = {
      kind: cls.kind, date: row.time.slice(0, 10), time: row.time.slice(11, 16) || null, amount: Math.abs(row.amount), currency: 'CNY',
      accountId: map.get(payMethodRaw) ?? null, merchantId: null, merchantName: row.counterparty.trim(), categoryId: null, note: row.goods.trim(),
      platform, platformTxId: row.platformTxId || null, merchantOrderId: row.merchantOrderId || null, counterparty: row.counterparty || null,
      payMethodRaw, statusRaw: row.status, txType: row.txType || null, raw: row.raw,
    };
    return { payload, needsManual: cls.needsManual };
  }
  previewRows(platform: Platform, rows: StandardRow[]) {
    const map = this.payMap(platform);
    const seen = new Set<string>();
    const out = { rowCount: rows.length, toDrafts: 0, skippedClosed: 0, skippedNonConsumption: 0, skippedDuplicate: 0, needsManual: 0, unmappedPayMethods: [] as string[], sample: [] as PreviewSample[] };
    const unmapped = new Set<string>();
    for (const row of rows) {
      const r = this.rowToPayload(platform, row, map);
      if ('skip' in r) { out[SKIP_COUNTER[r.skip]]++; continue; }
      if (row.platformTxId && (seen.has(row.platformTxId) || this.platformTxExists(platform, row.platformTxId))) { out.skippedDuplicate++; continue; }
      seen.add(row.platformTxId);
      out.toDrafts++;
      if (out.sample.length < PREVIEW_SAMPLE_MAX) {
        const { merchantName, amount, currency, date, kind } = r.payload;
        out.sample.push({ merchantName, amount, currency, date, kind });
      }
      if (r.needsManual) out.needsManual++;
      if (!r.payload.accountId && r.payload.payMethodRaw && !map.has(r.payload.payMethodRaw)) unmapped.add(r.payload.payMethodRaw);
    }
    out.unmappedPayMethods = [...unmapped];
    return out;
  }
  importRows(input: { platform: Platform; format: string; fileName: string; rows: StandardRow[]; skippedMalformed?: number; fileHash?: string | null; filePath?: string | null; batchId?: string }) {
    return this.atomic(() => {
      const batchId = input.batchId ?? this.createBatch({ ...input, rowCount: input.rows.length });
      const map = this.payMap(input.platform);
      const ms = this.loadMerchants();
      const counts = { draftCount: 0, skippedClosed: 0, skippedNonConsumption: 0, skippedDuplicate: 0, needsManual: 0 };
      const skippedMalformed = input.skippedMalformed ?? 0;
      for (const row of input.rows) {
        const r = this.rowToPayload(input.platform, row, map);
        if ('skip' in r) { counts[SKIP_COUNTER[r.skip]]++; continue; }
        if (row.platformTxId && this.platformTxExists(input.platform, row.platformTxId)) { counts.skippedDuplicate++; continue; }
        this.addTxDraft(r.payload, input.platform, batchId, r.needsManual ? { needsManual: r.needsManual } : {}, ms);
        counts.draftCount++;
        if (r.needsManual) counts.needsManual++;
      }
      const b = this.db.select().from(importBatches).where(eq(importBatches.id, batchId)).get()!;
      const keep = !!input.batchId;
      const total = {
        draftCount: b.draftCount + counts.draftCount, skippedClosed: keep ? b.skippedClosed : counts.skippedClosed, skippedNonConsumption: keep ? b.skippedNonConsumption : counts.skippedNonConsumption,
        skippedDuplicate: keep ? b.skippedDuplicate : counts.skippedDuplicate, skippedMalformed: keep ? b.skippedMalformed : skippedMalformed, needsManual: b.needsManual + counts.needsManual,
      };
      this.db.update(importBatches).set(total).where(eq(importBatches.id, batchId)).run();
      const sk = [
        counts.skippedClosed && t.result.skippedClosed(counts.skippedClosed), counts.skippedNonConsumption && t.result.skippedNonConsumption(counts.skippedNonConsumption),
        counts.skippedDuplicate && t.result.skippedDuplicate(counts.skippedDuplicate), skippedMalformed && t.result.skippedMalformed(skippedMalformed),
      ].filter(Boolean).join('、');
      const message = counts.draftCount ? t.result.imported(input.fileName, counts.draftCount, sk) : t.result.importedNone(input.fileName, sk);
      return { ok: true, message, data: { batchId, ...counts, skippedMalformed } };
    });
  }
  listBatches() {
    const rows = this.db.select().from(importBatches).where(eq(importBatches.ledgerId, this.ledgerId)).orderBy(desc(importBatches.importedAt), sql`rowid desc`).all();
    return rows.map((b) => ({
      ...b, platformLabel: t.platform[b.platform], formatLabel: t.format[b.format] ?? b.format,
      confirmed: this.db.select({ n: sql<number>`count(*)` }).from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.batchId, b.id))).get()!.n,
      pending: this.db.select({ n: sql<number>`count(*)` }).from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.batchId, b.id), eq(drafts.status, 'pending'))).get()!.n,
    }));
  }
  getBatch(id: string) {
    return this.db.select().from(importBatches).where(and(eq(importBatches.id, id), eq(importBatches.ledgerId, this.ledgerId))).get();
  }
  /** 撤销导入：删除本批中入账后没改过（版本仍为 1）的交易，改过的保留；未处理草稿丢弃 */
  undoBatch(batchId: string) {
    return this.atomic(() => {
      const b = this.getBatch(batchId) ?? notFound(t.rule.batchNotFound);
      if (b.status !== 'active') rule(t.rule.batchUndone);
      const mine = this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.batchId, b.id))).all();
      const kept = mine.filter((x) => x.version > 1);
      for (const x of mine.filter((m) => m.version === 1)) {
        // 用导入的这条替换过订阅记账的期：撤销导入后回到未付（不按删交易转为已跳过），之后照自动记账规则处理
        this.db.update(subscriptionPeriods).set({ state: 'scheduled', matchedTxId: null }).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.matchedTxId, x.id))).run();
        this.removeTx(x.id);
      }
      const droppedIds = this.db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.batchId, b.id), eq(drafts.status, 'pending'))).all().map((x) => x.id);
      const dropped = this.db.update(drafts).set({ status: 'discarded', resolvedAt: nowIso() }).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.batchId, b.id), eq(drafts.status, 'pending'))).run().changes;
      if (droppedIds.length) this.db.delete(attachments).where(and(eq(attachments.ledgerId, this.ledgerId), inArray(attachments.draftId, droppedIds))).run();
      const summary = { deleted: mine.length - kept.length, kept: kept.length, dropped };
      this.db.update(importBatches).set({ status: 'undone', undoneAt: nowIso(), undoSummary: summary }).where(eq(importBatches.id, b.id)).run();
      this.settle();
      return { ok: true, message: t.result.undone(b.fileName, summary.deleted, dropped, summary.kept), data: { ...summary, filePath: b.filePath } };
    });
  }
  clearBatchFile(batchId: string) {
    this.db.update(importBatches).set({ filePath: null }).where(and(eq(importBatches.id, batchId), eq(importBatches.ledgerId, this.ledgerId))).run();
  }

  // ───────────────────────── 草稿 ─────────────────────────
  private addTxDraft(payload: TxPayload, source: 'alipay' | 'wechat' | 'ai' | 'manual', batchId: string | null, extraFlags: DraftFlags = {}, ms = this.loadMerchants(), extra: AiDraftColumns = {}) {
    const flags: DraftFlags = { ...extraFlags };
    const m = this.merchantFor(payload.merchantName, ms);
    payload.merchantId = m?.id ?? null;
    if (m) payload.merchantName = payload.kind === 'refund' ? `${m.name} ${t.refundSuffix}` : m.name;
    payload.categoryId = payload.categoryId || this.categoryForMerchant(payload.merchantId, payload.kind);
    if (!m) flags.unknownMerchant = payload.merchantName;
    if (!payload.accountId) flags.unmappedPayMethod = payload.payMethodRaw || '?';
    if (payload.kind === 'refund') {
      const orig = this.findRefundOriginal(payload);
      if (orig) flags.refundCandidate = orig.id;
      else flags.refundUnlinked = true;
    }
    if (payload.kind === 'expense') {
      const same = this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.kind, 'expense'), eq(transactions.date, payload.date), eq(transactions.amount, payload.amount))).all();
      const dup = same.find((x) => isSuspectedDuplicate(payload, x));
      if (dup) flags.suspectedDuplicateOf = dup.id;
      else this.flagSubscriptionDuplicate(payload, flags);
    }
    const row = this.db.insert(drafts).values({
      id: randomUUID(), ledgerId: this.ledgerId, kind: 'transaction', source, batchId, status: 'pending', flags: flags as Record<string, unknown>,
      payload: payload as unknown as Record<string, unknown>, platform: payload.platform ?? null, platformTxId: payload.platformTxId ?? null, ...extra,
    }).returning().get();
    return row;
  }
  /** 还没有疑似重复的支出草稿：对上订阅记的那笔就标上。导入时、以及之后才对应上来源时都判断一次 */
  private flagSubscriptionDuplicate(p: TxPayload, flags: DraftFlags) {
    if (p.kind !== 'expense' || flags.suspectedDuplicateOf) return;
    const x = this.findSubscriptionDuplicate(p);
    if (x) Object.assign(flags, { suspectedDuplicateOf: x.id, duplicateOfSubscription: true });
  }
  /** 同一来源上与某期关联的订阅交易里，日期、金额对得上的一笔；有几笔时取日期最近的 */
  private findSubscriptionDuplicate(p: TxPayload) {
    if (!p.accountId) return undefined;
    const cands = this.db.select({ tx: transactions }).from(transactions)
      .innerJoin(subscriptionPeriods, and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.matchedTxId, transactions.id)))
      .where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.kind, 'expense'), eq(transactions.accountId, p.accountId),
        inArray(transactions.source, SUBSCRIPTION_TX_SOURCES), gte(transactions.date, addDays(p.date, -SUB_DUP_DAYS)), lte(transactions.date, addDays(p.date, SUB_DUP_DAYS)))).all().map((x) => x.tx);
    return cands.filter((x) => isSuspectedSubscriptionDuplicate(p, x)).sort((a, b) => Math.abs(diffDays(a.date, p.date)) - Math.abs(diffDays(b.date, p.date)))[0];
  }
  private findRefundOriginal(p: Pick<TxPayload, 'platform' | 'platformTxId' | 'refundOfPlatformTxId'>) {
    if (!p.platform) return undefined;
    const cands = this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.kind, 'expense'), eq(transactions.platform, p.platform))).all();
    return cands.find((x) => isRefundOf({ platform: p.platform ?? null, platformTxId: p.platformTxId ?? null, refundOfPlatformTxId: p.refundOfPlatformTxId }, x));
  }
  private draft(id: string) {
    return this.db.select().from(drafts).where(and(eq(drafts.id, id), eq(drafts.ledgerId, this.ledgerId))).get();
  }
  private pending(id: string) {
    const d = this.draft(id) ?? notFound(t.rule.draftNotFound);
    if (d.status !== 'pending') rule(t.rule.draftHandled);
    return d;
  }
  private draftBlockers(d: DraftRow) {
    const p = d.payload as { categoryId?: string | null; kind?: TxKind };
    const categoryProblem = d.kind === 'subscription' ? this.categoryProblem(p.categoryId, 'subscription')
      : d.kind === 'transaction' ? this.categoryProblem(p.categoryId, p.kind ?? 'expense') : null;
    return blockers({ kind: d.kind as DraftKind, flags: d.flags as DraftFlags, categoryId: p.categoryId ?? null, categoryProblem });
  }
  private draftTitle(d: DraftRow, txs?: Map<string, TxRow>) {
    const p = d.payload as Record<string, unknown>;
    if (d.kind === 'subscription') return t.draftTitle.subscription(p.name as string);
    if (d.kind === 'modify' || d.kind === 'delete') {
      if (p.targetType === 'subscription') return t.draftTitle[d.kind](this.sub(p.targetId as string)?.name ?? t.draftTitle.deletedRecord);
      const target = txs?.get(p.targetId as string) ?? this.getTransaction(p.targetId as string);
      return t.draftTitle[d.kind](target ? target.merchantName : t.draftTitle.deletedRecord);
    }
    return `${p.merchantName as string} ${formatMoney(p.amount as number, p.currency as Currency)}`;
  }
  private pendingDrafts() {
    return this.db.select().from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.status, 'pending'))).orderBy(asc(drafts.createdAt), sql`rowid`).all();
  }
  private matchesFilter(d: DraftRow, filter: DraftFilter) {
    if (filter === 'all') return true;
    if (filter === 'problems') return this.draftBlockers(d).length > 0 || d.kind !== 'transaction';
    if (filter === 'ai') return d.source === 'ai';
    return d.source === 'alipay' || d.source === 'wechat';
  }
  listDrafts(filter: DraftFilter = 'all') {
    const cats = this.categoryMap();
    const accs = this.accountMap();
    const all = this.pendingDrafts();
    const ds = all.filter((d) => this.matchesFilter(d, filter));
    // 批次按整批算（不受筛选影响）：批次行显示的条数与整批确认、丢弃实际处理的范围一致
    const batchStats = new Map<string, { batchPending: number; batchClean: number }>();
    for (const id of new Set(ds.map((d) => d.batchId).filter((x): x is string => !!x))) {
      const inBatch = all.filter((d) => d.batchId === id);
      batchStats.set(id, { batchPending: inBatch.length, batchClean: inBatch.filter((d) => d.kind === 'transaction' && !this.draftBlockers(d).length).length });
    }
    const proposals = ds.map((d) => d.payload as { targetType?: ProposalTarget; targetId?: string }).filter((p) => !!p.targetId);
    const targetIds = proposals.filter((p) => p.targetType !== 'subscription').map((p) => p.targetId!);
    const subIds = proposals.filter((p) => p.targetType === 'subscription').map((p) => p.targetId!);
    const targets = new Map((targetIds.length ? this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), inArray(transactions.id, targetIds))).all() : []).map((x) => [x.id, x]));
    const targetSubs = new Map((subIds.length ? this.db.select().from(subscriptions).where(and(eq(subscriptions.ledgerId, this.ledgerId), inArray(subscriptions.id, subIds))).all() : []).map((x) => [x.id, x]));
    const files = this.attachmentsBy('draftId', ds.map((d) => d.id));
    return ds.map((d) => {
      const p = d.payload as unknown as DraftPayload;
      const refundTarget = (d.flags as DraftFlags).refundCandidate ? this.getTransaction((d.flags as DraftFlags).refundCandidate!) : undefined;
      const dup = (d.flags as DraftFlags).suspectedDuplicateOf ? this.getTransaction((d.flags as DraftFlags).suspectedDuplicateOf!) : undefined;
      // 订阅那笔可能在草稿生成后被删或撤销：能不能替换、提示提不提替换，都按现在的情况
      const canReplace = !!dup && !!this.periodOfSubscriptionTx(dup);
      return {
        ...d, payload: p, flags: d.flags as DraftFlags, title: this.draftTitle(d, targets), sourceLabel: t.source[d.source], attachments: files.get(d.id) ?? [],
        blockers: this.draftBlockers({ ...d, flags: { ...(d.flags as DraftFlags), duplicateOfSubscription: canReplace } }),
        ...(d.batchId ? batchStats.get(d.batchId)! : { batchPending: 0, batchClean: 0 }),
        accountName: p.accountId ? (accs.get(p.accountId)?.name ?? null) : null,
        categoryLabel: p.categoryId ? this.categoryPath(p.categoryId, cats) : null,
        target: p.targetId && p.targetType !== 'subscription' ? (targets.get(p.targetId) ?? null) : null,
        targetSubscription: p.targetId && p.targetType === 'subscription' ? this.subTargetView(targetSubs.get(p.targetId)) : null,
        refundTarget: refundTarget ? { id: refundTarget.id, date: refundTarget.date, merchantName: refundTarget.merchantName, amount: refundTarget.amount } : null,
        duplicateOf: dup ? { id: dup.id, date: dup.date, merchantName: dup.merchantName, amount: dup.amount, currency: dup.currency, source: dup.source, sourceLabel: t.source[dup.source], canReplace } : null,
      };
    });
  }
  draftCounts() {
    const ds = this.pendingDrafts();
    const c = (f: DraftFilter) => ds.filter((d) => this.matchesFilter(d, f)).length;
    return { all: ds.length, problems: c('problems'), import: c('import'), ai: c('ai') };
  }
  draftSummary() {
    const p = this.pendingDrafts();
    const c = (fn: (d: DraftRow & { flags: DraftFlags }) => unknown) => p.filter((d) => fn(d as DraftRow & { flags: DraftFlags })).length;
    return {
      total: p.length, alipay: c((d) => d.source === 'alipay'), wechat: c((d) => d.source === 'wechat'), ai: c((d) => d.source === 'ai'),
      suspectedDuplicate: c((d) => d.flags.suspectedDuplicateOf && !d.flags.duplicateResolved), refund: c((d) => d.flags.refundCandidate || d.flags.refundUnlinked),
      unknownMerchant: c((d) => d.flags.unknownMerchant), unmapped: c((d) => d.flags.unmappedPayMethod),
      proposals: c((d) => d.kind === 'modify' || d.kind === 'delete'), conflicts: c((d) => d.flags.conflict), clean: c((d) => d.kind === 'transaction' && !this.draftBlockers(d).length),
    };
  }
  unmappedPayMethods() {
    const m = new Map<string, { platform: string; raw: string; count: number }>();
    for (const d of this.pendingDrafts()) {
      const raw = (d.flags as DraftFlags).unmappedPayMethod;
      if (!raw || !d.platform) continue;
      const k = `${d.platform}|${raw}`;
      const e = m.get(k) ?? { platform: d.platform, raw, count: 0 };
      e.count++;
      m.set(k, e);
    }
    return [...m.values()];
  }
  listPayMethodMaps() {
    return this.db.select().from(payMethodMaps).where(eq(payMethodMaps.ledgerId, this.ledgerId)).all();
  }
  mapPayMethod(platform: Platform, raw: string, accountId: string): Result {
    return this.atomic(() => {
      const acc = this.account(accountId) ?? rule(t.rule.selectAccount, 'accountId');
      this.db.insert(payMethodMaps).values({ ledgerId: this.ledgerId, platform, raw, accountId: acc.id }).onConflictDoUpdate({ target: [payMethodMaps.ledgerId, payMethodMaps.platform, payMethodMaps.raw], set: { accountId: acc.id } }).run();
      let n = 0;
      for (const d of this.pendingDrafts()) {
        if (d.platform !== platform) continue;
        const p = d.payload as unknown as TxPayload;
        const f = { ...(d.flags as DraftFlags) };
        if (p.payMethodRaw !== raw) continue;
        p.accountId = acc.id;
        delete f.unmappedPayMethod;
        this.flagSubscriptionDuplicate(p, f);
        this.db.update(drafts).set({ payload: p as unknown as Record<string, unknown>, flags: f as Record<string, unknown> }).where(eq(drafts.id, d.id)).run();
        n++;
      }
      return { ok: true, message: t.result.mapped(t.platform[platform], raw, acc.name, n) };
    });
  }
  updateDraft(id: string, edits: Partial<{ categoryId: string | null; accountId: string; note: string; kind: TxKind; merchantName: string }>): Result {
    return this.atomic(() => {
      const d = this.pending(id);
      if (d.kind !== 'transaction') rule(t.rule.notProposal);
      const { payload, flags } = this.applyDraftEdits(d, edits);
      this.db.update(drafts).set({ payload: payload as unknown as Record<string, unknown>, flags: flags as Record<string, unknown> }).where(eq(drafts.id, d.id)).run();
      return { ok: true, message: t.result.draftSaved };
    });
  }
  private applyDraftEdits(d: DraftRow, edits: Partial<{ categoryId: string | null; accountId: string; note: string; kind: TxKind; merchantName: string; refundOf: string | null }>) {
    const payload = { ...(d.payload as unknown as TxPayload) };
    const flags = { ...(d.flags as DraftFlags) };
    if (edits.accountId !== undefined) {
      const a = this.account(edits.accountId) ?? rule(t.rule.selectAccount, 'accountId');
      payload.accountId = a.id;
      delete flags.unmappedPayMethod;
      this.flagSubscriptionDuplicate(payload, flags);
    }
    if (edits.categoryId !== undefined) {
      this.assertCategoryExists(edits.categoryId);
      payload.categoryId = edits.categoryId;
    }
    if (edits.note !== undefined) payload.note = edits.note;
    if (edits.kind !== undefined) {
      if (!['expense', 'income', 'refund'].includes(edits.kind)) rule(t.rule.kindRequired, 'kind');
      payload.kind = edits.kind;
      delete flags.needsManual;
    }
    if (edits.merchantName !== undefined) {
      const m = this.merchantFor(edits.merchantName);
      payload.merchantName = m?.name ?? edits.merchantName.trim();
      payload.merchantId = m?.id ?? null;
      if (m) delete flags.unknownMerchant;
      else flags.unknownMerchant = payload.merchantName;
    }
    return { payload, flags };
  }
  confirmDraft(id: string, edits: Partial<{ categoryId: string | null; accountId: string; note: string; kind: TxKind; refundOf: string | null }> = {}): Result<{ id?: string }> {
    return this.atomic(() => {
      const d = this.pending(id);
      let res: Result<{ id?: string }>;
      if (d.kind === 'modify' || d.kind === 'delete') res = this.confirmProposal(d);
      else if (d.kind === 'subscription') {
        const sub = this.createSubscription({ ...(d.payload as unknown as SubscriptionInput), ...(edits as object) });
        this.resolveDraft(d.id, 'confirmed', sub.id, { subscriptionId: sub.id });
        this.settle();
        res = { ok: true, message: t.result.subscriptionConfirmed(sub.name, t.date.md(firstDueFrom(this.subRule(sub), this.today))), data: { id: sub.id } };
      } else res = this.confirmTxDraft(d, edits);
      if (res.ok) this.settle();
      return res;
    });
  }
  /**
   * 草稿处理完：附件跟着走。确认时给了 attachTo（生成或被修改的交易 / 订阅）就转挂过去，
   * 否则（丢弃、删除提议确认）删除。草稿行本身只改状态，从不物理删除
   */
  private resolveDraft(id: string, status: 'confirmed' | 'discarded', resultId: string | null = null, attachTo?: { transactionId: string } | { subscriptionId: string }) {
    this.db.update(drafts).set({ status, resultId, resolvedAt: nowIso() }).where(eq(drafts.id, id)).run();
    const mine = and(eq(attachments.ledgerId, this.ledgerId), eq(attachments.draftId, id));
    if (status === 'confirmed' && attachTo) this.db.update(attachments).set({ draftId: null, ...attachTo }).where(mine).run();
    else this.db.delete(attachments).where(mine).run();
  }
  private confirmTxDraft(d: DraftRow, edits: Parameters<LedgerService['applyDraftEdits']>[1]): Result<{ id?: string }> {
    const { payload: p, flags } = this.applyDraftEdits(d, edits);
    const b = blockers({ kind: 'transaction', flags, categoryId: p.categoryId });
    if (b.length) return { ok: false, message: b[0].message };
    this.assertCategoryFor(p.categoryId, p.kind);
    const acc = this.account(p.accountId) ?? rule(t.rule.selectAccount, 'accountId');
    // 先做会被拒绝的折算，再写商户和学习规则：拒绝时返回 ok:false 不回滚事务，之前的写入会留下
    let amount = p.amount;
    let original: { amount: number; currency: Currency } | null = p.original ?? null;
    if (acc.currency !== p.currency) {
      original = { amount: p.amount, currency: p.currency };
      const c = this.convertBetween(p.amount, p.currency, acc.currency, p.date);
      if ('missing' in c) return { ok: false, message: t.rule.fxMissing(t.currency[c.missing]) };
      amount = c.value;
    }
    let suffix = '';
    if (!p.merchantId && p.merchantName) {
      const m = this.addMerchant({ name: p.merchantName, categoryId: p.categoryId });
      p.merchantId = m.id;
      suffix += t.result.merchantCreated(m.name);
    } else if (edits.categoryId && p.merchantId && edits.categoryId !== (d.payload as { categoryId?: string | null }).categoryId) {
      // 确认时改了分类：记住「商户 → 分类」；用户手动设置的规则不被学习覆盖
      const learned = this.db.insert(categoryRules).values({ id: randomUUID(), ledgerId: this.ledgerId, merchantId: p.merchantId, categoryId: edits.categoryId, source: 'learned', learnedOn: this.today })
        .onConflictDoUpdate({ target: [categoryRules.ledgerId, categoryRules.merchantId], set: { categoryId: edits.categoryId, source: 'learned', learnedOn: this.today }, setWhere: eq(categoryRules.source, 'learned') }).run().changes;
      const name = p.merchantName.replace(new RegExp(` ${t.refundSuffix}$`), '');
      if (learned) suffix += t.result.learned(name, this.categoryPath(edits.categoryId));
    }
    let refundOf: string | null = null;
    if (p.kind === 'refund') refundOf = edits.refundOf !== undefined ? edits.refundOf : (flags.refundCandidate ?? this.findRefundOriginal(p)?.id ?? null);
    const tx = this.db.insert(transactions).values({
      id: randomUUID(), ledgerId: this.ledgerId, kind: p.kind, date: p.date, time: p.time ?? null, amount, currency: acc.currency, accountId: acc.id,
      originalAmount: original?.amount ?? null, originalCurrency: original?.currency ?? null,
      merchantId: p.merchantId, merchantName: p.merchantName, categoryId: p.categoryId, note: p.note ?? '',
      source: d.source as TxSource, platform: p.platform ?? null, platformTxId: p.platformTxId ?? null, merchantOrderId: p.merchantOrderId ?? null,
      counterparty: p.counterparty ?? null, payMethodRaw: p.payMethodRaw ?? null, statusRaw: p.statusRaw ?? null, rawRow: p.raw ?? null,
      batchId: d.batchId, refundOf, draftId: d.id,
    }).returning().get();
    this.resolveDraft(d.id, 'confirmed', tx.id, { transactionId: tx.id });
    if (tx.kind === 'expense' && tx.platform && tx.platformTxId) this.linkOrphanRefunds(tx);
    const ref = refundOf ? t.result.refundLinked(t.date.md(this.getTransaction(refundOf)!.date)) : '';
    const money = formatMoney(tx.kind === 'expense' ? -tx.amount : tx.amount, tx.currency, { sign: true });
    return { ok: true, message: t.result.confirmed(tx.merchantName, money) + ref + suffix, data: { id: tx.id } };
  }
  /** 原支出晚于退款入账时（同一份账单里退款排在前面），把还没关联的退款补关联上 */
  private linkOrphanRefunds(orig: TxRow) {
    const orphans = this.db.select().from(transactions).where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.kind, 'refund'), eq(transactions.platform, orig.platform!), isNull(transactions.refundOf))).all();
    for (const r of orphans) {
      const draft = r.draftId ? this.draft(r.draftId) : undefined;
      const refundOfPlatformTxId = (draft?.payload as { refundOfPlatformTxId?: string | null } | undefined)?.refundOfPlatformTxId ?? null;
      if (isRefundOf({ platform: r.platform, platformTxId: r.platformTxId, refundOfPlatformTxId }, orig)) this.db.update(transactions).set({ refundOf: orig.id }).where(eq(transactions.id, r.id)).run();
    }
  }
  /** 批量确认没有问题的交易草稿；修改 / 删除提议和订阅草稿必须单独确认 */
  confirmAllClean(): Result<{ confirmed: number; left: number }> {
    return this.atomic(() => this.confirmClean(this.pendingDrafts()));
  }
  private confirmClean(list: DraftRow[]): Result<{ confirmed: number; left: number }> {
    let ok = 0, left = 0;
    const ordered = [...list.filter((d) => (d.payload as { kind?: string }).kind !== 'refund'), ...list.filter((d) => (d.payload as { kind?: string }).kind === 'refund')];
    for (const d of ordered) {
      if (d.kind !== 'transaction' || this.draftBlockers(d).length) { left++; continue; }
      if (this.confirmTxDraft(d, {}).ok) ok++;
      else left++;
    }
    if (!ok) rule(t.rule.noCleanDrafts);
    this.settle();
    return { ok: true, message: t.result.confirmAll(ok, left), data: { confirmed: ok, left } };
  }
  /** 同一批次（一次 AI 调用或一次导入）的待处理草稿；批次不存在时 404 */
  private pendingInBatch(batchId: string) {
    const list = this.pendingDrafts().filter((d) => d.batchId === batchId);
    if (!list.length && !this.db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.batchId, batchId))).get()) notFound(t.rule.batchNotFound);
    return list;
  }
  /** 按批次确认：规则与「批量确认」相同，只收这一批里没有问题的交易草稿 */
  confirmBatch(batchId: string): Result<{ confirmed: number; left: number }> {
    return this.atomic(() => this.confirmClean(this.pendingInBatch(batchId)));
  }
  discardBatch(batchId: string): Result<{ discarded: number }> {
    return this.atomic(() => {
      const list = this.pendingInBatch(batchId);
      if (!list.length) rule(t.rule.draftHandled);
      for (const d of list) this.resolveDraft(d.id, 'discarded');
      return { ok: true, message: t.result.batchDiscarded(list.length), data: { discarded: list.length } };
    });
  }
  discardDraft(id: string): Result {
    return this.atomic(() => {
      const d = this.pending(id);
      this.resolveDraft(d.id, 'discarded');
      return { ok: true, message: t.result.discarded(this.draftTitle(d)) };
    });
  }
  resolveDuplicate(id: string, decision: 'keep' | 'discard' | 'replace', edits: Parameters<LedgerService['applyDraftEdits']>[1] = {}): Result<{ id?: string }> {
    return this.atomic(() => {
      const d = this.pending(id);
      const f = d.flags as DraftFlags;
      if (!f.suspectedDuplicateOf) rule(t.rule.noDuplicate);
      if (decision === 'replace') return this.replaceWithDraft(d, edits);
      if (decision === 'discard') {
        this.resolveDraft(d.id, 'discarded');
        return { ok: true, message: t.result.dupDiscarded(this.draftTitle(d)) };
      }
      this.db.update(drafts).set({ flags: { ...f, duplicateResolved: true } }).where(eq(drafts.id, d.id)).run();
      return { ok: true, message: t.result.dupKept(this.draftTitle(d)) };
    });
  }
  /** 订阅记的那笔（自动记账或标记已支付）所属的那一期；不是订阅交易或没有关联的期时为空 */
  private periodOfSubscriptionTx(tx: { id: string; source: string }) {
    if (!isSubscriptionTx(tx)) return undefined;
    return this.db.select().from(subscriptionPeriods).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.matchedTxId, tx.id))).get();
  }
  /**
   * 用导入的这条替换订阅记的那笔：确认草稿为交易，这一期改关联新交易（仍是已记账），再删掉原来那笔。
   * 先改关联再删，删交易时就不会把这一期转为已跳过。草稿还有别的问题时拒绝，事务回滚
   */
  private replaceWithDraft(d: DraftRow, edits: Parameters<LedgerService['applyDraftEdits']>[1]): Result<{ id?: string }> {
    const f = d.flags as DraftFlags;
    const old = this.getTransaction(f.suspectedDuplicateOf!);
    const period = old && this.periodOfSubscriptionTx(old);
    if (!old || !period) return rule(t.rule.replaceOnlySubscriptionTx);
    this.db.update(drafts).set({ flags: { ...f, duplicateResolved: true } }).where(eq(drafts.id, d.id)).run();
    const res = this.confirmTxDraft({ ...d, flags: { ...f, duplicateResolved: true } }, edits);
    if (!res.ok) return rule(res.message);
    this.db.update(subscriptionPeriods).set({ matchedTxId: res.data!.id! }).where(eq(subscriptionPeriods.id, period.id)).run();
    this.removeTx(old.id);
    return { ok: true, message: t.result.dupReplaced(res.message), data: res.data };
  }
  /** 外部来源提交交易草稿（P3 的 AI 助手经这里进入草稿箱；P1 用于测试与内部） */
  submitTransactionDraft(source: 'ai' | 'manual', tx: Partial<TxPayload> & { kind: TxKind; amount: number; date: string }, idempotencyKey?: string): Result<{ id: string }> {
    return this.atomic(() => {
      if (idempotencyKey) {
        const existing = this.db.select().from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.idempotencyKey, idempotencyKey))).get();
        if (existing) return { ok: true, message: t.result.done, data: { id: existing.id } };
      }
      if (!(Number.isInteger(tx.amount) && tx.amount > 0)) rule(t.rule.amountPositive, 'amount');
      if (!isIsoDate(tx.date)) rule(t.rule.invalidDate, 'date');
      this.assertCategoryExists(tx.categoryId);
      const payload: TxPayload = { time: null, currency: 'CNY', accountId: null, merchantId: null, merchantName: '', categoryId: null, note: '', ...tx };
      const d = this.addTxDraft(payload, source, null, {}, undefined, { idempotencyKey: idempotencyKey ?? null });
      return { ok: true, message: t.result.done, data: { id: d.id } };
    });
  }
  submitSubscriptionDraft(source: 'ai' | 'manual', sub: SubscriptionInput, idempotencyKey?: string): Result<{ id: string }> {
    this.assertCategoryExists(sub.categoryId);
    if (sub.icon !== undefined) this.assertIcon(sub.icon);
    const row = this.db.insert(drafts).values({ id: randomUUID(), ledgerId: this.ledgerId, kind: 'subscription', source, batchId: null, status: 'pending', flags: {}, payload: sub as unknown as Record<string, unknown>, idempotencyKey: idempotencyKey ?? null }).returning().get();
    return { ok: true, message: t.result.done, data: { id: row.id } };
  }
  /**
   * AI 一次提交的幂等处理：同一账本内，幂等键记在本批第一条草稿上，连同请求内容指纹。
   * 同键同内容 → 返回首次结果（不新建、不更新）；同键不同内容 → 拒绝。键与说明不合法时整次拒绝。
   */
  private aiSubmission(meta: AiSubmitMeta, content: unknown, create: (batchId: string, cols: (first: boolean) => AiDraftColumns) => string[], done: (n: number) => string = t.result.aiSubmitted): Result<AiSubmitResult> {
    const key = meta.idempotencyKey;
    if (typeof key !== 'string' || key.length < IDEMPOTENCY_KEY_MIN || key.length > IDEMPOTENCY_KEY_MAX) rule(t.rule.idempotencyKeyInvalid(IDEMPOTENCY_KEY_MIN, IDEMPOTENCY_KEY_MAX), 'idempotencyKey');
    const note = typeof meta.sourceNote === 'string' ? meta.sourceNote.trim() : '';
    if (!note) rule(t.rule.sourceNoteRequired, 'sourceNote');
    if ([...note].length > SOURCE_NOTE_MAX) rule(t.rule.sourceNoteTooLong(SOURCE_NOTE_MAX), 'sourceNote');
    const hash = createHash('sha256').update(canonical({ sourceNote: note, content })).digest('hex');
    return this.atomic(() => {
      const first = this.db.select().from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.idempotencyKey, key as string))).get();
      if (first) {
        if (first.requestHash !== hash || !first.batchId) rule(t.rule.idempotencyKeyReused, 'idempotencyKey');
        const ids = this.db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.batchId, first.batchId!))).orderBy(sql`rowid`).all().map((x) => x.id);
        return { ok: true, message: done(ids.length), data: { batchId: first.batchId!, draftIds: ids, message: done(ids.length) } };
      }
      const batchId = randomUUID();
      const ids = create(batchId, (isFirst) => ({ tokenName: meta.tokenName, sourceNote: note, ...(isFirst ? { idempotencyKey: key as string, requestHash: hash } : {}) }));
      return { ok: true, message: done(ids.length), data: { batchId, draftIds: ids, message: done(ids.length) } };
    });
  }
  /**
   * AI 经 MCP 直接改分类与商户（不进草稿箱，ADR 0001 的例外）的幂等处理：request 为工具名与参数，
   * run 在同一事务里调用网页同一套服务方法并返回操作后的对象。同键同内容返回第一次的对象（不再执行），
   * 同键不同内容拒绝；run 被规则拒绝时不记录，修正后可用同一个键重试
   */
  aiCatalogOp<T>(idempotencyKey: unknown, request: unknown, run: () => T): T {
    const key = idempotencyKey;
    if (typeof key !== 'string' || key.length < IDEMPOTENCY_KEY_MIN || key.length > IDEMPOTENCY_KEY_MAX) rule(t.rule.idempotencyKeyInvalid(IDEMPOTENCY_KEY_MIN, IDEMPOTENCY_KEY_MAX), 'idempotencyKey');
    const hash = createHash('sha256').update(canonical(request)).digest('hex');
    return this.atomic(() => {
      const first = this.db.select().from(aiCatalogOps).where(and(eq(aiCatalogOps.ledgerId, this.ledgerId), eq(aiCatalogOps.idempotencyKey, key as string))).get();
      if (first) {
        if (first.requestHash !== hash) rule(t.rule.idempotencyKeyReused, 'idempotencyKey');
        return first.result as T;
      }
      const result = run();
      this.db.insert(aiCatalogOps).values({ id: randomUUID(), ledgerId: this.ledgerId, idempotencyKey: key as string, requestHash: hash, result }).run();
      return result;
    });
  }
  /** 主单位金额 → 最小单位；小数位超过币种精度或不大于 0 时拒绝 */
  private aiAmount(amount: unknown, cur: Currency) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) rule(t.rule.amountPositive, 'amount');
    const scaled = (amount as number) * 10 ** CURRENCIES[cur].digits;
    const minor = Math.round(scaled);
    if (Math.abs(scaled - minor) > 1e-6) rule(t.rule.amountPrecision(t.currency[cur], CURRENCIES[cur].digits), 'amount');
    if (minor <= 0) rule(t.rule.amountPositive, 'amount');
    return minor;
  }
  private aiCurrency(cur: unknown, fallback: Currency): Currency {
    if (cur === undefined) return fallback;
    if (!isCurrency(cur)) rule(t.server.mcp.badEnum('currency', CURRENCY_CODES), 'currency');
    return cur as Currency;
  }
  private aiTxPayload(x: AiTxItem): TxPayload {
    if (REMOVED_TX_KINDS.includes(x.kind as string)) rule(t.rule.aiKindRemoved(AI_TX_KINDS), 'kind');
    if (!AI_TX_KINDS.includes(x.kind as (typeof AI_TX_KINDS)[number])) rule(t.server.mcp.badEnum('kind', AI_TX_KINDS), 'kind');
    const kind = x.kind as TxKind;
    if (!isIsoDate(x.date)) rule(t.server.mcp.badDate, 'date');
    if (x.time !== undefined && !isHm(x.time)) rule(t.rule.badTime, 'time');
    const acc = this.account(x.accountId) ?? rule(t.rule.aiAccountNotFound('accountId'), 'accountId');
    if (acc.archived) rule(t.rule.accountArchived(acc.name), 'accountId');
    const currency = this.aiCurrency(x.currency, acc.currency);
    const amount = this.aiAmount(x.amount, currency);
    if (!x.merchantName?.trim()) rule(t.rule.aiMerchantRequired, 'merchantName');
    this.assertCategoryExists(x.categoryId);
    return {
      kind, date: x.date!, time: x.time ?? null, amount, currency, accountId: acc.id, merchantId: null,
      merchantName: x.merchantName!.trim(), categoryId: x.categoryId ?? null, note: x.note?.trim() ?? '',
    };
  }
  /**
   * AI 提交交易草稿：一次 ≤50 条、共享一个批次；任意一条不合法则整次拒绝，错误逐条列出第几条与原因。
   * paramErrors：调用方已查出的逐条参数错误（下标对应 items），与本处的规则错误合并报出
   */
  submitAiTransactionDrafts(meta: AiSubmitMeta, items: AiTxItem[], paramErrors: readonly (string | null)[] = []): Result<AiSubmitResult> {
    if (!items.length) rule(t.rule.aiItemsEmpty, 'items');
    if (items.length > AI_SUBMIT_MAX) rule(t.rule.aiItemsTooMany(AI_SUBMIT_MAX, items.length), 'items');
    return this.aiSubmission(meta, { kind: 'transaction', items }, (batchId, cols) => {
      // 逐条校验，坏的全部报出（序号与原因），有一条不合法就整次不提交
      const bad: RuleError[] = [];
      const payloads = items.map((x, i) => {
        const paramError = paramErrors[i];
        if (paramError) {
          bad.push(new RuleError(t.rule.aiItem(i + 1, paramError), 'items'));
          return null;
        }
        try {
          return this.aiTxPayload(x);
        } catch (err) {
          if (!(err instanceof RuleError)) throw err;
          bad.push(new RuleError(t.rule.aiItem(i + 1, err.message), err.field, err.status === 404 ? 422 : err.status));
          return null;
        }
      });
      if (bad.length) throw new RuleError(bad.map((e) => e.message).join('\n'), bad[0].field, bad[0].status);
      const ms = this.loadMerchants();
      return payloads.map((p, i) => this.addTxDraft(p!, 'ai', batchId, {}, ms, cols(i === 0)).id);
    });
  }
  /** AI 提交订阅草稿：确认后按 P1 规则成为正式订阅 */
  submitAiSubscriptionDraft(meta: AiSubmitMeta, x: AiSubItem): Result<AiSubmitResult> {
    return this.aiSubmission(meta, { kind: 'subscription', sub: x }, (batchId, cols) => {
      const acc = this.account(x.accountId) ?? rule(t.rule.aiAccountNotFound('accountId'), 'accountId');
      if (!CYCLE_UNITS.includes(x.cycleUnit as (typeof CYCLE_UNITS)[number])) rule(t.server.mcp.badEnum('cycleUnit', CYCLE_UNITS), 'cycleUnit');
      if (!isIsoDate(x.startDate)) rule(t.server.mcp.badDate, 'startDate');
      if (x.trialEnd !== undefined && !isIsoDate(x.trialEnd)) rule(t.server.mcp.badDate, 'trialEnd');
      const currency = this.aiCurrency(x.currency, acc.currency);
      const sub: SubscriptionInput = {
        name: filledName(x.name), amount: this.aiAmount(x.amount, currency), currency, accountId: acc.id,
        cycle: { unit: x.cycleUnit as Cycle['unit'], every: x.cycleEvery ?? 1 }, startDate: x.startDate!,
        ...(x.trialEnd !== undefined ? { trialEnd: x.trialEnd } : {}), categoryId: x.categoryId ?? null, note: x.note?.trim() ?? '',
        ...(x.autoPost !== undefined ? { autoPost: x.autoPost } : {}), ...(x.remindDays !== undefined ? { remindDays: x.remindDays } : {}),
      };
      // 与网页新建订阅同一套校验（名称、周期、分类须为支出类等）
      this.validateSub(sub, false);
      const row = this.db.insert(drafts).values({
        id: randomUUID(), ledgerId: this.ledgerId, kind: 'subscription', source: 'ai', batchId, status: 'pending', flags: {}, payload: sub as unknown as Record<string, unknown>, ...cols(true),
      }).returning().get();
      return [row.id];
    });
  }
  /** 本账本里 AI 提交过的草稿及其处理状态，新的在前 */
  listAiDrafts(q: { status?: DraftStatus; batchId?: string; limit: number; offset: number }) {
    const rows = this.db.select().from(drafts)
      .where(and(eq(drafts.ledgerId, this.ledgerId), eq(drafts.source, 'ai'), q.status ? eq(drafts.status, q.status) : undefined, q.batchId ? eq(drafts.batchId, q.batchId) : undefined))
      .orderBy(desc(drafts.createdAt), sql`rowid desc`).limit(q.limit).offset(q.offset).all();
    return rows.map((d) => ({
      id: d.id, batchId: d.batchId, kind: d.kind, status: d.status, title: this.draftTitle(d), tokenName: d.tokenName, sourceNote: d.sourceNote,
      createdAt: d.createdAt, resolvedAt: d.resolvedAt, resultId: d.resultId,
    }));
  }
  // ───────────────────────── 附件 ─────────────────────────
  /**
   * AI 给待处理草稿上传附件（含修改、删除提议）。类型按内容判断；单个不超过 maxBytes，每条草稿最多 5 个。
   * 幂等键规则与提交草稿相同（键按账本唯一，与草稿的键分开）：同键同内容返回首次结果，同键不同内容拒绝。
   */
  /**
   * AI 与 Telegram 按钮能否处理这条草稿（两者范围相同）：本账本里存在、待处理、来源为 AI 或手动、类型为交易或订阅、没有阻碍项。
   * 能处理返回 null；否则给出原因（blocked 另带各阻碍项的说明）
   */
  aiDraftProblem(id: string) {
    return this.draftProblem(this.draft(id));
  }
  /** aiDraftProblem 的判断本身，按已取出的草稿行算；草稿汇总列出哪些也用它，保证三处范围一致 */
  private draftProblem(d: DraftRow | undefined): { code: 'missing' | 'handled' | 'imported' | 'proposal' | 'blocked'; message: string; reasons?: string[] } | null {
    if (!d) return { code: 'missing', message: t.rule.draftNotFound };
    if (d.status !== 'pending') return { code: 'handled', message: t.rule.draftHandled };
    if (d.source !== 'ai' && d.source !== 'manual') return { code: 'imported', message: t.rule.aiConfirmImported };
    if (d.kind !== 'transaction' && d.kind !== 'subscription') return { code: 'proposal', message: t.rule.aiConfirmProposal };
    const reasons = this.draftBlockers(d).map((x) => x.message);
    return reasons.length ? { code: 'blocked', message: t.rule.aiConfirmBlocked(reasons), reasons } : null;
  }
  /**
   * Telegram 草稿汇总的数据：各来源待处理条数；可按钮处理的草稿（范围同 aiDraftProblem）按创建时间取前 limit 条，
   * 每条给日期、名称、金额；others 为没列出的条数
   */
  draftDigest(limit: number) {
    const all = this.pendingDrafts();
    const listable = all.filter((d) => !this.draftProblem(d)).slice(0, limit);
    const items = listable.map((d) => {
      const p = d.payload as { date?: string; startDate?: string; name?: string; merchantName?: string; kind?: string; amount: number; currency: Currency };
      const name = d.kind === 'subscription' ? t.draftTitle.subscription(p.name ?? '') : p.merchantName || t.kind[p.kind ?? 'expense'];
      return { id: d.id, date: (d.kind === 'subscription' ? p.startDate : p.date) ?? '', name, money: formatMoney(p.amount, p.currency) };
    });
    const count = (fn: (d: DraftRow) => boolean) => all.filter(fn).length;
    return {
      total: all.length, imported: count((d) => d.source === 'alipay' || d.source === 'wechat'), ai: count((d) => d.source === 'ai'), manual: count((d) => d.source === 'manual'),
      items, others: all.length - items.length,
    };
  }
  /**
   * AI（确认档令牌）批量确认：只收来源为 AI 或手动、无阻碍项的交易、订阅待处理草稿（导入草稿留给网页），逐条走网页单条确认的 confirmDraft；
   * 每条各自一个事务，一条被拒（含抛 RuleError 回滚）不影响其余。修改 / 删除提议一律拒绝
   */
  confirmAiDrafts(ids: string[]): Result<AiConfirmResult> {
    if (!ids.length) rule(t.rule.aiConfirmEmpty, 'draftIds');
    if (ids.length > AI_CONFIRM_MAX) rule(t.rule.aiConfirmTooMany(AI_CONFIRM_MAX, ids.length), 'draftIds');
    const isRefund = (id: string) => (this.draft(id)?.payload as { kind?: string } | undefined)?.kind === 'refund';
    // 与网页批量确认相同：退款放最后，让同批的原支出先入账以便关联
    const order = ids.map((_, i) => i).sort((x, y) => Number(isRefund(ids[x])) - Number(isRefund(ids[y])));
    const items: AiConfirmItem[] = new Array(ids.length);
    for (const i of order) {
      const reject = (reason: string): AiConfirmItem => ({ draftId: ids[i], status: 'rejected', reason });
      const problem = this.aiDraftProblem(ids[i]);
      if (problem) items[i] = reject(problem.message);
      else {
        try {
          const r = this.confirmDraft(ids[i]);
          items[i] = r.ok && r.data?.id ? { draftId: ids[i], status: 'confirmed', resultId: r.data.id, message: r.message } : reject(r.message);
        } catch (err) {
          if (!(err instanceof RuleError)) throw err;
          items[i] = reject(err.message);
        }
      }
    }
    const confirmed = items.filter((x) => x.status === 'confirmed').length;
    const message = t.result.aiConfirmed(confirmed, items.length - confirmed);
    return { ok: true, message, data: { confirmed, rejected: items.length - confirmed, items, message } };
  }
  uploadAiAttachment(x: AiAttachmentInput, maxBytes: number): Result<AiAttachmentResult> {
    const key = x.idempotencyKey;
    if (typeof key !== 'string' || key.length < IDEMPOTENCY_KEY_MIN || key.length > IDEMPOTENCY_KEY_MAX) rule(t.rule.idempotencyKeyInvalid(IDEMPOTENCY_KEY_MIN, IDEMPOTENCY_KEY_MAX), 'idempotencyKey');
    // 只留文件名本身（去掉路径与控制字符）
    const fileName = typeof x.fileName === 'string' ? (x.fileName.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    if (!fileName || [...fileName].length > ATTACHMENT_NAME_MAX) rule(t.rule.attachmentFileName(ATTACHMENT_NAME_MAX), 'fileName');
    const data = typeof x.dataBase64 === 'string' ? x.dataBase64.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '') : '';
    if (!isBase64(data)) rule(t.rule.attachmentBadBase64, 'dataBase64');
    const content = Buffer.from(data, 'base64');
    const draftId = String(x.draftId);
    const hash = createHash('sha256').update(canonical({ draftId, fileName, content: createHash('sha256').update(content).digest('hex') })).digest('hex');
    const done = (a: { id: string; draftId: string | null; fileName: string; mimeType: AttachmentType; size: number }): Result<AiAttachmentResult> => {
      const message = t.result.aiAttachmentUploaded(a.fileName);
      return { ok: true, message, data: { attachmentId: a.id, draftId, fileName: a.fileName, mimeType: a.mimeType, size: a.size, message } };
    };
    return this.atomic(() => {
      const first = this.db.select({ ...ATTACHMENT_META, requestHash: attachments.requestHash }).from(attachments).where(and(eq(attachments.ledgerId, this.ledgerId), eq(attachments.idempotencyKey, key as string))).get();
      if (first) {
        if (first.requestHash !== hash) rule(t.rule.idempotencyKeyReused, 'idempotencyKey');
        return done(first);
      }
      const d = this.draft(draftId) ?? rule(t.rule.attachmentDraftNotFound, 'draftId');
      if (d.status !== 'pending') rule(t.rule.attachmentDraftHandled, 'draftId');
      if (content.length > maxBytes) rule(t.rule.attachmentTooLarge(String(Math.round((maxBytes / 1024 / 1024) * 10) / 10)), 'dataBase64');
      const mimeType = sniffAttachmentType(content) ?? rule(t.rule.attachmentType, 'dataBase64');
      const n = this.db.select({ n: sql<number>`count(*)` }).from(attachments).where(and(eq(attachments.ledgerId, this.ledgerId), eq(attachments.draftId, d.id))).get()!.n;
      if (n >= ATTACHMENTS_PER_DRAFT) rule(t.rule.attachmentTooMany(ATTACHMENTS_PER_DRAFT), 'draftId');
      const row = this.db.insert(attachments).values({
        id: randomUUID(), ledgerId: this.ledgerId, draftId: d.id, fileName, mimeType, size: content.length, content, idempotencyKey: key as string, requestHash: hash,
      }).returning(ATTACHMENT_META).get();
      return done(row);
    });
  }
  /** 按归属（草稿、交易或订阅）批量取附件元信息，按上传顺序 */
  private attachmentsBy(owner: AttachmentOwner, ids: string[]) {
    const out = new Map<string, { id: string; fileName: string; mimeType: AttachmentType; size: number; createdAt: string }[]>();
    if (!ids.length) return out;
    const rows = this.db.select(ATTACHMENT_META).from(attachments).where(and(eq(attachments.ledgerId, this.ledgerId), inArray(attachments[owner], ids))).orderBy(sql`rowid`).all();
    for (const { draftId, transactionId, subscriptionId, ...meta } of rows) {
      const key = { draftId, transactionId, subscriptionId }[owner]!;
      out.set(key, [...(out.get(key) ?? []), meta]);
    }
    return out;
  }
  transactionAttachments(id: string) {
    const tx = this.getTransaction(id) ?? notFound(t.rule.txNotFound);
    return this.attachmentsBy('transactionId', [tx.id]).get(tx.id) ?? [];
  }
  /** 下载附件（含内容）：只取本账本的 */
  getAttachment(id: string) {
    return this.db.select().from(attachments).where(and(eq(attachments.id, id), eq(attachments.ledgerId, this.ledgerId))).get();
  }
  /** 上传订阅图标：类型按文件内容判断（只收 PNG、JPEG、WebP），单张不超过 512 KB；返回写进订阅 icon 的 `upload:<id>` */
  uploadSubscriptionIcon(content: Uint8Array): Result<{ icon: string }> {
    if (content.length > SUBSCRIPTION_ICON_MAX_BYTES) throw new RuleError(t.rule.iconTooLarge, 'file', 413);
    const mimeType = sniffAttachmentType(content);
    if (!mimeType || !(SUBSCRIPTION_ICON_TYPES as readonly string[]).includes(mimeType)) rule(t.rule.iconType, 'file');
    const row = this.db.insert(subscriptionIcons).values({ id: randomUUID(), ledgerId: this.ledgerId, mimeType: mimeType as SubscriptionIconType, size: content.length, content: Buffer.from(content) }).returning({ id: subscriptionIcons.id }).get();
    return { ok: true, message: t.result.done, data: { icon: `upload:${row.id}` } };
  }
  getSubscriptionIcon(id: string) {
    return this.db.select().from(subscriptionIcons).where(and(eq(subscriptionIcons.id, id), eq(subscriptionIcons.ledgerId, this.ledgerId))).get();
  }
  /** 订阅 icon 值：编码合法，上传的图片还要属于本账本 */
  private assertIcon(icon: unknown) {
    const v = typeof icon === 'string' ? parseSubscriptionIcon(icon) : null;
    if (!v || (v.kind === 'upload' && !this.getSubscriptionIcon(v.id))) rule(t.rule.iconInvalid, 'icon');
  }

  /** AI 提议修改交易或订阅：只进草稿箱，遵守幂等键、来源说明、令牌名称快照与批次；确认走 P1 的提议确认 */
  proposeAiModify(meta: AiSubmitMeta, x: AiProposal): Result<AiSubmitResult> {
    return this.aiSubmission(meta, { kind: 'modify', ...x }, (batchId, cols) => {
      const changes = x.changes ?? {};
      if (!Object.keys(changes).length) rule(t.rule.aiChangesEmpty, 'changes');
      const { target, after } = x.targetType === 'subscription' ? this.aiSubChanges(x.targetId, changes) : this.aiTxChanges(x.targetId, changes);
      const before = Object.fromEntries(Object.keys(after).map((k) => [k, (target as Record<string, unknown>)[k]]));
      if (Object.keys(after).every((k) => (before[k] ?? null) === (after[k] ?? null))) rule(t.rule.aiChangesSame, 'changes');
      return [this.insertProposal('modify', { targetType: x.targetType, targetId: target.id, targetVersion: target.version, before, after, reason: x.reason?.trim() ?? '' }, batchId, cols(true))];
    }, () => t.result.aiProposedModify);
  }
  /** AI 提议删除：只收交易；订阅不能经 AI 删除（P1 没有删除订阅，只有不续费与退订） */
  proposeAiDelete(meta: AiSubmitMeta, x: AiProposal): Result<AiSubmitResult> {
    return this.aiSubmission(meta, { kind: 'delete', ...x }, (batchId, cols) => {
      if (x.targetType === 'subscription') rule(t.rule.aiSubscriptionNoDelete, 'targetType');
      const tx = this.getTransaction(x.targetId) ?? notFound(t.rule.aiTargetNotFound('交易', 'list_transactions'));
      const before = Object.fromEntries(PICK_KEYS.map((k) => [k, tx[k]]));
      return [this.insertProposal('delete', { targetType: 'transaction', targetId: tx.id, targetVersion: tx.version, before, reason: x.reason?.trim() ?? '' }, batchId, cols(true))];
    }, () => t.result.aiProposedDelete);
  }
  private insertProposal(kind: 'modify' | 'delete', payload: ProposalPayload, batchId: string, cols: AiDraftColumns) {
    return this.db.insert(drafts).values({ id: randomUUID(), ledgerId: this.ledgerId, kind, source: 'ai', batchId, status: 'pending', flags: {}, payload, ...cols }).returning().get().id;
  }
  /** AI 账户引用：存在、属于本账本、未归档 */
  private aiAccount(id: unknown, param: string) {
    const acc = this.account(id as string) ?? rule(t.rule.aiAccountNotFound(param), param);
    if (acc.archived) rule(t.rule.accountArchived(acc.name), param);
    return acc;
  }
  /** 交易修改提议的新内容（字段类型已由 MCP 层检查）：金额按原交易币种的主单位换成最小单位 */
  private aiTxChanges(targetId: string, changes: Record<string, unknown>) {
    const tx = this.getTransaction(targetId) ?? notFound(t.rule.aiTargetNotFound('交易', 'list_transactions'));
    const after: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(changes)) {
      if (v === undefined) continue;
      if (k === 'date') after.date = isIsoDate(v) ? v : rule(t.server.mcp.badDate, 'date');
      else if (k === 'amount') after.amount = this.aiAmount(v, tx.currency);
      else if (k === 'accountId') after.accountId = this.aiAccount(v, 'changes.accountId').id;
      else if (k === 'categoryId') {
        if (v !== tx.categoryId) this.assertCategoryFor(v as string, tx.kind);
        after.categoryId = v;
      } else if (k === 'merchantName') after.merchantName = String(v).trim() || rule(t.rule.aiMerchantRequired, 'merchantName');
      else if (k === 'note') after.note = String(v).trim();
    }
    return { target: tx, after };
  }
  /** 订阅修改提议的新内容：与网页编辑订阅同一套校验（validateSub） */
  private aiSubChanges(targetId: string, changes: Record<string, unknown>) {
    const s = this.sub(targetId) ?? notFound(t.rule.aiTargetNotFound('订阅', 'list_subscriptions'));
    const after: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(changes)) {
      if (v === undefined) continue;
      if (k === 'amount') after.amount = this.aiAmount(v, s.currency);
      else if (k === 'accountId') after.accountId = this.aiAccount(v, 'changes.accountId').id;
      else if (k === 'cycleUnit') after.cycleUnit = CYCLE_UNITS.includes(v as Cycle['unit']) ? v : rule(t.server.mcp.badEnum('cycleUnit', CYCLE_UNITS), 'cycleUnit');
      else if (k === 'startDate' || k === 'trialEnd') after[k] = isIsoDate(v) ? v : rule(t.server.mcp.badDate, k);
      else if (k === 'name') after.name = filledName(v);
      else if (k === 'note') after.note = String(v).trim();
      else if ((SUB_PICK_KEYS as readonly string[]).includes(k)) after[k] = v;
    }
    this.validateSub(this.subChanges(after, s), true, s);
    return { target: s, after };
  }
  proposeModify(source: 'ai' | 'manual', targetId: string, changes: Partial<Record<(typeof PICK_KEYS)[number], unknown>>, reason: string): Result<{ id: string }> {
    const tx = this.getTransaction(targetId) ?? notFound(t.rule.txNotFound);
    const after: Record<string, unknown> = {};
    for (const k of PICK_KEYS) if (changes[k] !== undefined) after[k] = changes[k];
    const before: Record<string, unknown> = {};
    for (const k of Object.keys(after)) before[k] = tx[k as keyof TxRow];
    const row = this.db.insert(drafts).values({ id: randomUUID(), ledgerId: this.ledgerId, kind: 'modify', source, status: 'pending', flags: {}, payload: { targetId, targetVersion: tx.version, before, after, reason: reason ?? '' } }).returning().get();
    return { ok: true, message: t.result.done, data: { id: row.id } };
  }
  proposeDelete(source: 'ai' | 'manual', targetId: string, reason: string): Result<{ id: string }> {
    const tx = this.getTransaction(targetId) ?? notFound(t.rule.txNotFound);
    const before = Object.fromEntries(PICK_KEYS.map((k) => [k, tx[k]]));
    const row = this.db.insert(drafts).values({ id: randomUUID(), ledgerId: this.ledgerId, kind: 'delete', source, status: 'pending', flags: {}, payload: { targetId, targetVersion: tx.version, before, reason: reason ?? '' } }).returning().get();
    return { ok: true, message: t.result.done, data: { id: row.id } };
  }
  refreshProposal(id: string): Result {
    return this.atomic(() => {
      const d = this.pending(id);
      if (d.kind !== 'modify' && d.kind !== 'delete') rule(t.rule.notProposal);
      const p = d.payload as ProposalPayload;
      const target = this.proposalTarget(p) ?? rule(t.rule.proposalTargetGoneRefresh);
      const before = Object.fromEntries(Object.keys(p.before).map((k) => [k, (target as Record<string, unknown>)[k]]));
      const f = { ...(d.flags as DraftFlags) };
      delete f.conflict;
      this.db.update(drafts).set({ payload: { ...p, targetVersion: target.version, before }, flags: f as Record<string, unknown> }).where(eq(drafts.id, d.id)).run();
      return { ok: true, message: t.result.proposalRefreshed };
    });
  }
  /** 修改 / 删除提议：目标记录版本与提议时不同 → 拒绝并标冲突 */
  private confirmProposal(d: DraftRow): Result<{ id?: string }> {
    const p = d.payload as ProposalPayload;
    if (p.targetType === 'subscription') return this.confirmSubProposal(d, p);
    const tx = this.getTransaction(p.targetId);
    const flags = d.flags as DraftFlags;
    if (!tx) {
      this.db.update(drafts).set({ flags: { ...flags, conflict: { deleted: true } } }).where(eq(drafts.id, d.id)).run();
      return { ok: false, message: t.rule.proposalTargetGone };
    }
    if (tx.version !== p.targetVersion) {
      this.db.update(drafts).set({ flags: { ...flags, conflict: { currentVersion: tx.version } } }).where(eq(drafts.id, d.id)).run();
      return { ok: false, message: t.rule.proposalConflict(p.targetVersion, tx.version) };
    }
    // 删除提议：提议的附件随记录删除；修改提议：附件挂到被修改的交易
    this.resolveDraft(d.id, 'confirmed', tx.id, d.kind === 'delete' ? undefined : { transactionId: tx.id });
    if (d.kind === 'delete') {
      this.removeTx(tx.id);
      return { ok: true, message: t.result.proposalDeleted(tx.merchantName, t.date.md(tx.date)) };
    }
    const after = Object.fromEntries(Object.entries(p.after ?? {}).filter(([k]) => (PICK_KEYS as readonly string[]).includes(k)));
    // 与直接修改同一套校验与写入；不合法时抛错，整个确认回滚，提议留在草稿箱
    const row = this.editTransaction(tx.id, after, tx.version).data!;
    return { ok: true, message: t.result.proposalModified(row.merchantName, t.date.md(row.date), row.version) };
  }
  /** 订阅修改提议：冲突规则与交易相同；确认走 updateSubscription（带提议时的版本号）。订阅没有删除提议 */
  private confirmSubProposal(d: DraftRow, p: ProposalPayload): Result<{ id?: string }> {
    if (d.kind === 'delete') rule(t.rule.aiSubscriptionNoDelete);
    const s = this.sub(p.targetId);
    const flags = d.flags as DraftFlags;
    if (!s) {
      this.db.update(drafts).set({ flags: { ...flags, conflict: { deleted: true } } }).where(eq(drafts.id, d.id)).run();
      return { ok: false, message: t.rule.proposalTargetGone };
    }
    if (s.version !== p.targetVersion) {
      this.db.update(drafts).set({ flags: { ...flags, conflict: { currentVersion: s.version } } }).where(eq(drafts.id, d.id)).run();
      return { ok: false, message: t.rule.proposalConflict(p.targetVersion, s.version) };
    }
    this.resolveDraft(d.id, 'confirmed', s.id, { subscriptionId: s.id });
    const row = this.updateSubscription(s.id, this.subChanges(p.after ?? {}, s), s.version).data!;
    return { ok: true, message: t.result.proposalModifiedSubscription(row.name, row.version) };
  }
  private proposalTarget(p: ProposalPayload): { version: number } | undefined {
    return p.targetType === 'subscription' ? this.sub(p.targetId) : this.getTransaction(p.targetId);
  }
  /** 提议里按列存的订阅字段 → updateSubscription 的入参（周期单位与间隔合成 cycle，缺的一半取当前值） */
  private subChanges(after: Record<string, unknown>, s: SubRow): Partial<SubscriptionInput> {
    const { cycleUnit, cycleEvery, ...rest } = after;
    const cycle = cycleUnit !== undefined || cycleEvery !== undefined ? { cycle: { unit: (cycleUnit ?? s.cycleUnit) as Cycle['unit'], every: (cycleEvery ?? s.cycleEvery) as number } } : {};
    return { ...(Object.fromEntries(Object.entries(rest).filter(([k]) => (SUB_PICK_KEYS as readonly string[]).includes(k))) as Partial<SubscriptionInput>), ...cycle };
  }
  private subTargetView(s: SubRow | undefined) {
    return s ? { id: s.id, name: s.name, amount: s.amount, currency: s.currency, cycleUnit: s.cycleUnit, cycleEvery: s.cycleEvery, version: s.version } : null;
  }

  // ───────────────────────── 订阅 ─────────────────────────
  private subRule(s: SubRow) {
    return { ...s, cycle: { unit: s.cycleUnit, every: s.cycleEvery } as Cycle };
  }
  private sub(id: string) {
    return this.db.select().from(subscriptions).where(and(eq(subscriptions.id, id), eq(subscriptions.ledgerId, this.ledgerId))).get();
  }
  private validateSub(x: Partial<SubscriptionInput>, partial: boolean, current?: SubRow) {
    if (x.categoryId !== undefined && x.categoryId !== current?.categoryId) this.assertCategoryFor(x.categoryId, 'subscription');
    // 与分类相同：编辑时图标没变不校验（不让历史数据卡住只改别的字段的保存）
    if (x.icon !== undefined && x.icon !== current?.icon) this.assertIcon(x.icon);
    const need = (k: keyof SubscriptionInput) => !partial || x[k] !== undefined;
    if (need('name') && !filledName(x.name)) rule(t.rule.nameRequired, 'name');
    if (need('amount') && !(Number.isInteger(x.amount) && x.amount! > 0)) rule(t.rule.amountPositive, 'amount');
    if (need('currency') && !isCurrency(x.currency)) rule(t.rule.invalidCurrency, 'currency');
    if (need('accountId') && !this.account(x.accountId)) rule(t.rule.selectAccount, 'accountId');
    if (need('cycle')) {
      if (!x.cycle || !['day', 'week', 'month', 'year'].includes(x.cycle.unit)) rule(t.rule.cycleEveryPositive, 'cycleUnit');
      if (!(Number.isInteger(x.cycle!.every) && x.cycle!.every > 0)) rule(t.rule.cycleEveryPositive, 'cycleEvery');
    }
    if (need('startDate') && !isIsoDate(x.startDate)) rule(t.rule.invalidDate, 'startDate');
    if (x.trialEnd && !isIsoDate(x.trialEnd)) rule(t.rule.invalidDate, 'trialEnd');
    if (x.trialAmount != null && !(Number.isInteger(x.trialAmount) && x.trialAmount >= 0)) rule(t.rule.trialAmountInvalid, 'trialAmount');
    if (x.autoPost !== undefined && typeof x.autoPost !== 'boolean') rule(t.rule.autoPostInvalid, 'autoPost');
    if (x.remindDays !== undefined && !(Number.isInteger(x.remindDays) && x.remindDays >= 0 && x.remindDays <= REMIND_DAYS_MAX)) rule(t.rule.remindDaysInvalid(REMIND_DAYS_MAX), 'remindDays');
  }
  private createSubscription(x: SubscriptionInput): SubRow {
    this.validateSub(x, false);
    // 首次扣费日在 40 天内的从首次扣费日开始生成，更早的从今天开始，避免补出大量历史期数与自动记账
    const trackFrom = x.trackFrom ?? (x.startDate >= addDays(this.today, -40) ? x.startDate : this.today);
    return this.db.insert(subscriptions).values({
      id: randomUUID(), ledgerId: this.ledgerId, name: x.name.trim(), icon: x.icon ?? '', amount: x.amount, currency: x.currency, accountId: x.accountId,
      cycleUnit: x.cycle.unit, cycleEvery: x.cycle.every, startDate: x.startDate, anchorDay: dayOfMonth(x.startDate), trackFrom,
      trialEnd: x.trialEnd || null, trialAmount: x.trialAmount ?? 0, categoryId: x.categoryId ?? null, autoPost: x.autoPost ?? SUB_DEFAULTS.autoPost, remindDays: x.remindDays ?? SUB_DEFAULTS.remindDays, note: x.note ?? '',
    }).returning().get();
  }
  addSubscription(x: SubscriptionInput): Result<SubRow> {
    return this.atomic(() => {
      const sub = this.createSubscription(x);
      this.settle();
      return { ok: true, message: t.result.subscriptionAdded(sub.name), data: sub };
    });
  }
  updateSubscription(id: string, x: Partial<SubscriptionInput>, expectedVersion?: number): Result<SubRow> {
    return this.atomic(() => {
      const s = this.sub(id) ?? notFound(t.rule.subscriptionNotFound);
      assertVersion(s.version, expectedVersion);
      this.validateSub(x, true, s);
      const set: Partial<SubRow> = {};
      for (const k of ['name', 'icon', 'amount', 'currency', 'accountId', 'startDate', 'trialEnd', 'trialAmount', 'categoryId', 'autoPost', 'remindDays', 'note'] as const) {
        if (x[k] !== undefined) (set as Record<string, unknown>)[k] = x[k];
      }
      if (x.cycle) Object.assign(set, { cycleUnit: x.cycle.unit, cycleEvery: x.cycle.every });
      // 重新打开自动记账：只记今天及以后到期的期，已过扣费日的保持「已到期」
      if (x.autoPost === true && !s.autoPost) set.autoPostFrom = this.today;
      if (x.startDate) set.anchorDay = dayOfMonth(x.startDate);
      const scheduleChanged = !!(x.cycle || x.startDate || x.trialEnd !== undefined || x.currency);
      const row = this.db.update(subscriptions).set({ ...set, version: s.version + 1 }).where(eq(subscriptions.id, id)).returning().get();
      const future = and(eq(subscriptionPeriods.subscriptionId, id), eq(subscriptionPeriods.state, 'scheduled'), gte(subscriptionPeriods.due, this.today));
      if (scheduleChanged) this.db.delete(subscriptionPeriods).where(future).run();
      else if (x.amount !== undefined) this.db.update(subscriptionPeriods).set({ expected: x.amount }).where(and(future, eq(subscriptionPeriods.trial, false))).run();
      this.settle();
      return { ok: true, message: t.result.subscriptionUpdated(row.name), data: row };
    });
  }
  /** active 恢复 / no-renew 不续费（当前周期后不再扣）/ cancelled 已退订 */
  setSubscriptionStatus(id: string, status: 'active' | 'no-renew' | 'cancelled', expectedVersion?: number): Result<SubRow> {
    return this.atomic(() => {
      const s = this.sub(id) ?? notFound(t.rule.subscriptionNotFound);
      assertVersion(s.version, expectedVersion);
      const endsOn = status === 'active' ? null : status === 'no-renew' ? firstDueFrom(this.subRule(s), this.today) : s.endsOn;
      // 恢复扣费：从今天起重新生成，不补出停用期间已经过去的各期
      const trackFrom = status === 'active' && s.status !== 'active' && s.trackFrom < this.today ? this.today : s.trackFrom;
      const row = this.db.update(subscriptions).set({ status, endsOn, trackFrom, version: s.version + 1 }).where(eq(subscriptions.id, id)).returning().get();
      if (status !== 'active') {
        this.db.delete(subscriptionPeriods).where(and(eq(subscriptionPeriods.subscriptionId, id), eq(subscriptionPeriods.state, 'scheduled'), gte(subscriptionPeriods.due, this.today))).run();
      }
      this.settle();
      return { ok: true, message: `${s.name}：${t.result.statusSet[status]}`, data: row };
    });
  }
  periodsOf(subId: string) {
    return this.db.select().from(subscriptionPeriods).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.subscriptionId, subId))).orderBy(asc(subscriptionPeriods.due)).all();
  }
  private period(id: string) {
    return this.db.select().from(subscriptionPeriods).where(and(eq(subscriptionPeriods.id, id), eq(subscriptionPeriods.ledgerId, this.ledgerId))).get();
  }
  skipPeriod(periodId: string): Result {
    return this.atomic(() => {
      const p = this.period(periodId) ?? notFound(t.rule.periodNotFound);
      if (p.state !== 'scheduled') rule(t.rule.onlyScheduledSkip);
      this.db.update(subscriptionPeriods).set({ state: 'skipped' }).where(eq(subscriptionPeriods.id, p.id)).run();
      return { ok: true, message: t.result.skipped(this.sub(p.subscriptionId)!.name, t.date.md(p.due)) };
    });
  }
  unskipPeriod(periodId: string): Result {
    return this.atomic(() => {
      const p = this.period(periodId) ?? notFound(t.rule.periodNotFound);
      if (p.state !== 'skipped') {
        this.settle();
        return { ok: true, message: t.result.done };
      }
      this.db.update(subscriptionPeriods).set({ state: 'scheduled' }).where(eq(subscriptionPeriods.id, p.id)).run();
      // 用户主动撤销跳过：这一期不受「重开自动记账只记今天及以后」的限制；该记却缺汇率时拒绝（事务回滚，仍是已跳过）
      const missing = this.settle(p.id).get(p.id);
      if (missing) rule(t.rule.unskipFxMissing(t.currency[missing]));
      return { ok: true, message: t.result.unskipped(this.sub(p.subscriptionId)!.name, t.date.md(p.due)) };
    });
  }
  /** 标记已支付：为这一期记一笔支出（扣费日前记今天，否则记扣费日），这一期转为已记账 */
  markPeriodPaid(periodId: string): Result {
    return this.atomic(() => {
      const p = this.period(periodId) ?? notFound(t.rule.periodNotFound);
      const s = this.sub(p.subscriptionId)!;
      if (!canMarkPaid(p, s.remindDays, this.today)) rule(t.rule.cannotMarkPaid);
      const acc = this.account(s.accountId);
      if (!acc || acc.archived) return rule(t.rule.markPaidAccountArchived(acc?.name ?? t.unmappedAccount));
      const date = this.today < p.due ? this.today : p.due;
      const c = this.convertBetween(p.expected, p.currency, acc.currency, date);
      if ('missing' in c) return rule(t.rule.markPaidFxMissing(t.currency[c.missing]));
      const foreign = p.currency !== acc.currency;
      const tx = this.db.insert(transactions).values({
        id: randomUUID(), ledgerId: this.ledgerId, kind: 'expense', date, amount: c.value, currency: acc.currency, accountId: acc.id, merchantName: s.name, categoryId: s.categoryId,
        note: t.markPaidNote, source: 'subscription-paid', originalAmount: foreign ? p.expected : null, originalCurrency: foreign ? p.currency : null,
      }).returning().get();
      this.db.update(subscriptionPeriods).set({ state: 'paid', matchedTxId: tx.id }).where(eq(subscriptionPeriods.id, p.id)).run();
      this.readDueReminders(p.id);
      return { ok: true, message: t.result.markedPaid(s.name, t.date.md(p.due)) };
    });
  }
  /** 撤销已支付：删掉标记时记的那一笔，这一期回到未付；打开自动记账且扣费日已到的改为已跳过，免得马上又被自动记一笔 */
  unmarkPeriodPaid(periodId: string): Result {
    return this.atomic(() => {
      const p = this.period(periodId) ?? notFound(t.rule.periodNotFound);
      const tx = p.state === 'paid' && p.matchedTxId ? this.getTransaction(p.matchedTxId) : undefined;
      if (tx?.source !== 'subscription-paid') return rule(t.rule.onlyMarkedPaidUndo);
      const s = this.sub(p.subscriptionId)!;
      const state = s.autoPost && p.due <= this.today ? 'skipped' : 'scheduled';
      this.db.update(subscriptionPeriods).set({ state, matchedTxId: null }).where(eq(subscriptionPeriods.id, p.id)).run();
      this.removeTx(tx.id);
      if (state === 'scheduled') this.unreadTodayDueReminder(p.id);
      return { ok: true, message: t.result.unmarkedPaid(s.name, t.date.md(p.due)) };
    });
  }
  /**
   * 生成各期扣费；打开自动记账的订阅，已到期、未跳过的期记一笔支出。
   * 重开自动记账前已过扣费日的期不补记，unskippedPeriodId（用户刚撤销跳过的那一期）除外。
   * 返回因缺汇率这次没记的期（期 id → 缺的币种）
   */
  settle(unskippedPeriodId?: string): Map<string, Currency> {
    const fxMissing = new Map<string, Currency>();
    const today = this.today;
    const horizon = addDays(today, HORIZON_DAYS);
    const subs = this.db.select().from(subscriptions).where(and(eq(subscriptions.ledgerId, this.ledgerId), ne(subscriptions.status, 'cancelled'))).all();
    const existing = new Set(this.db.select({ s: subscriptionPeriods.subscriptionId, d: subscriptionPeriods.due }).from(subscriptionPeriods).where(eq(subscriptionPeriods.ledgerId, this.ledgerId)).all().map((x) => `${x.s}@${x.d}`));
    for (const s of subs) {
      const r = this.subRule(s);
      for (let due = firstDueFrom(r, s.trackFrom); due <= horizon; due = nextDue(r, due)) {
        if (s.endsOn && due >= s.endsOn) break; // 不续费：服务到期日起不再生成扣费
        if (existing.has(`${s.id}@${due}`)) continue;
        const e = expectedFor(s, due);
        this.db.insert(subscriptionPeriods).values({ id: randomUUID(), ledgerId: this.ledgerId, subscriptionId: s.id, due, expected: e.amount, currency: s.currency, trial: e.trial, state: e.trial && !e.amount ? 'trial' : 'scheduled' }).run();
        existing.add(`${s.id}@${due}`);
      }
    }
    const subMap = new Map(subs.map((s) => [s.id, s]));
    const accs = this.accountMap();
    const duePeriods = this.db.select().from(subscriptionPeriods).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), eq(subscriptionPeriods.state, 'scheduled'), lte(subscriptionPeriods.due, today))).all();
    for (const p of duePeriods) {
      const s = subMap.get(p.subscriptionId);
      const acc = s && accs.get(s.accountId);
      if (!s?.autoPost || !acc || acc.archived || (s.autoPostFrom && p.due < s.autoPostFrom && p.id !== unskippedPeriodId)) continue;
      const c = this.convertBetween(p.expected, p.currency, acc.currency, p.due);
      if ('missing' in c) { // 没汇率：这期先不记，等有汇率的那次每日处理再记
        fxMissing.set(p.id, c.missing);
        continue;
      }
      const amount = c.value;
      const tx = this.db.insert(transactions).values({
        id: randomUUID(), ledgerId: this.ledgerId, kind: 'expense', date: p.due, amount, currency: acc.currency, accountId: acc.id, merchantName: s.name, categoryId: s.categoryId,
        note: t.autoPostNote, source: 'subscription-auto', originalAmount: p.currency !== acc.currency ? p.expected : null, originalCurrency: p.currency !== acc.currency ? p.currency : null,
      }).returning().get();
      this.db.update(subscriptionPeriods).set({ state: 'paid', matchedTxId: tx.id }).where(eq(subscriptionPeriods.id, p.id)).run();
      this.remind('auto-posted', `auto-post:${p.id}`, t.reminder.autoPosted(s.name, t.date.md(p.due), formatMoney(tx.amount, tx.currency)), `/subscriptions/${s.id}`, 'success');
    }
    return fxMissing;
  }

  private periodView(p: PeriodRow, s: SubRow, accs: Map<string, AccountRow>, markedPaidTx: Set<string>, categoryName: string) {
    const exp = this.convertToCNY(p.expected, p.currency, p.due);
    const st = periodStatus(p, this.subRule(s), this.today);
    return {
      ...p, ...st, subscriptionId: s.id, name: s.name, icon: s.icon, categoryName, accountName: accs.get(s.accountId)?.name ?? t.unmappedAccount, expectedCNY: exp.value, fxFallback: exp.fallback,
      dateLabel: t.date.md(p.due), canMarkPaid: canMarkPaid(p, s.remindDays, this.today), canUndoPaid: p.state === 'paid' && !!p.matchedTxId && markedPaidTx.has(p.matchedTxId),
    };
  }
  private periodViews(where: SQL | undefined, order: 'asc' | 'desc') {
    const rows = this.db.select({ p: subscriptionPeriods, s: subscriptions }).from(subscriptionPeriods).innerJoin(subscriptions, eq(subscriptions.id, subscriptionPeriods.subscriptionId))
      .where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), where)).orderBy(order === 'asc' ? asc(subscriptionPeriods.due) : desc(subscriptionPeriods.due), asc(subscriptions.createdAt), sql`subscriptions.rowid`).all();
    const accs = this.accountMap();
    const txIds = rows.map(({ p }) => p.matchedTxId).filter((x): x is string => !!x);
    const markedPaidTx = new Set(txIds.length ? this.db.select({ id: transactions.id }).from(transactions)
      .where(and(eq(transactions.ledgerId, this.ledgerId), eq(transactions.source, 'subscription-paid'), inArray(transactions.id, txIds))).all().map((x) => x.id) : []);
    const cats = this.categoryMap();
    return rows.map(({ p, s }) => this.periodView(p, s, accs, markedPaidTx, this.categoryPath(s.categoryId, cats)));
  }
  /** 总览「即将扣费」：未来 days 天内的待扣期，前面加上扣费日已过还没处理的期（已退订留下的不列）；按扣费日升序，已到期的自然在最前 */
  upcoming(days = 30) {
    return this.periodViews(and(eq(subscriptionPeriods.state, 'scheduled'), lte(subscriptionPeriods.due, addDays(this.today, days)),
      or(gte(subscriptionPeriods.due, this.today), ne(subscriptions.status, 'cancelled'))), 'asc');
  }
  /** 「即将扣费」合计只算今天及以后的期 */
  upcomingTotal(days = 30) {
    return this.upcoming(days).filter((v) => v.due >= this.today).reduce((n, v) => n + v.expectedCNY, 0);
  }
  recentChecks(days = 40) {
    return this.periodViews(and(ne(subscriptionPeriods.state, 'trial'), sql`${subscriptionPeriods.due} < ${this.today}`, gte(subscriptionPeriods.due, addDays(this.today, -days))), 'desc');
  }
  /** 需要处理：7 天内试用结束 */
  attention() {
    return this.upcoming(7).filter((v) => v.endsTrial);
  }
  listSubscriptions(opts: { includeCancelled?: boolean } = {}) {
    const subs = this.db.select().from(subscriptions).where(and(eq(subscriptions.ledgerId, this.ledgerId), opts.includeCancelled ? undefined : ne(subscriptions.status, 'cancelled'))).orderBy(asc(subscriptions.createdAt), sql`rowid`).all();
    const accs = this.accountMap();
    // 下次扣费 = 最早一个待扣期，扣费日已过还没处理的也算（已退订留下的不算，与不再提醒同口径）
    const nextRows = this.periodViews(and(eq(subscriptionPeriods.state, 'scheduled'), or(gte(subscriptionPeriods.due, this.today), ne(subscriptions.status, 'cancelled'))), 'asc');
    const cats = this.categoryMap();
    const items = subs.map((s) => {
      const monthly = Math.round(this.convertToCNY(s.amount, s.currency, this.today).value * perMonthFactor({ unit: s.cycleUnit, every: s.cycleEvery }));
      const categoryName = this.categoryPath(s.categoryId, cats);
      return {
        ...s, cycle: { unit: s.cycleUnit, every: s.cycleEvery }, accountName: accs.get(s.accountId)?.name ?? t.unmappedAccount, categoryName, cycleLabel: t.cycleLabel(s.cycleEvery, s.cycleUnit),
        priceLabel: formatMoney(s.amount, s.currency), monthlyCNY: monthly, yearlyCNY: monthly * 12, next: nextRows.find((v) => v.subscriptionId === s.id) ?? null, statusLabel: t.subStatus[s.status],
      };
    });
    // 按下次扣费日升序（已到期未付的扣费日在今天之前，自然排最前），没有下次扣费的在后；sort 稳定，同日与无下次扣费的保持创建顺序
    return items.sort((x, y) => (x.next ? (y.next ? x.next.due.localeCompare(y.next.due) : -1) : y.next ? 1 : 0));
  }
  subscriptionCosts() {
    const list = this.listSubscriptions().filter((x) => x.status === 'active');
    const m = list.reduce((n, x) => n + x.monthlyCNY, 0);
    return { count: list.length, monthlyCNY: m, yearlyCNY: m * 12 };
  }
  /** 统计页「订阅成本」：扣费中（含未到期的不续费）订阅折合的月均、年均与合计；外币按最新汇率 */
  subscriptionCostReport(): { asOf: string; items: SubCost[]; totals: { count: number; monthlyCNY: number; yearlyCNY: number } } {
    const subs = this.db.select().from(subscriptions).where(and(eq(subscriptions.ledgerId, this.ledgerId), ne(subscriptions.status, 'cancelled'))).orderBy(asc(subscriptions.createdAt), sql`rowid`).all();
    const rates: LatestRates = {};
    for (const cur of new Set(subs.map((s) => s.currency))) {
      if (cur !== 'CNY') rates[cur] = rateFor(this.db, this.ledgerId, cur, this.today);
    }
    const cats = this.categoryMap();
    const input = subs.map((s) => ({
      id: s.id, name: s.name, icon: s.icon, categoryName: this.categoryPath(s.categoryId, cats), amount: s.amount, currency: s.currency, cycle: { unit: s.cycleUnit, every: s.cycleEvery }, startDate: s.startDate, status: s.status, trialEnd: s.trialEnd, endsOn: s.endsOn,
    }));
    return { asOf: this.today, ...subscriptionCosts(input, rates, this.today) };
  }
  /** 某订阅的各期及显示状态（新到旧），与订阅详情页同一口径 */
  subscriptionPeriodViews(id: string) {
    return this.periodViews(eq(subscriptionPeriods.subscriptionId, id), 'desc');
  }
  subscriptionDetail(id: string) {
    const x = this.listSubscriptions({ includeCancelled: true }).find((s) => s.id === id);
    if (!x) return null;
    return { ...x, periods: this.subscriptionPeriodViews(id), attachments: this.attachmentsBy('subscriptionId', [id]).get(id) ?? [] };
  }

  // ───────────────────────── 统计 ─────────────────────────
  /** 统计条目：某段日期内的交易，外币按交易日汇率折合；退款归到原支出的分类。accountIds 为空表示全部来源，否则只算这些来源上的交易 */
  private statItems(from: string, to: string, accountIds: string[] = []): StatItem[] {
    const txs = this.db.select().from(transactions)
      .where(and(eq(transactions.ledgerId, this.ledgerId), gte(transactions.date, from), lte(transactions.date, to), accountIds.length ? inArray(transactions.accountId, accountIds) : undefined)).all();
    const subTx = new Set(this.db.select({ id: subscriptionPeriods.matchedTxId }).from(subscriptionPeriods).where(and(eq(subscriptionPeriods.ledgerId, this.ledgerId), sql`${subscriptionPeriods.matchedTxId} is not null`)).all().map((x) => x.id));
    const cats = this.categoryMap();
    const fx = this.fxMemo();
    return txs.map((x) => {
      const c = fx(x.amount, x.currency, x.date);
      let catId = x.categoryId;
      if (x.kind === 'refund' && x.refundOf) catId = this.getTransaction(x.refundOf)?.categoryId ?? catId;
      const top = this.topCategoryOf(catId, cats);
      const sub = top && catId !== top.id ? cats.get(catId!) : undefined;
      return {
        kind: x.kind, valueCNY: c.value, isSubscription: subTx.has(x.id), topCategoryId: top?.id ?? null, topCategory: top?.name ?? t.uncategorized,
        subCategoryId: sub?.id ?? null, subCategory: sub?.name ?? '', fxFallback: c.fallback, date: x.date,
      };
    });
  }
  /** 月度统计：只有支出、收入、退款，退款冲减支出（冲减到原支出分类）；外币按交易日汇率折合 */
  monthSummary(ym = monthOf(this.today)) {
    const [m] = summarizeByMonth(this.statItems(`${ym}-01`, monthEnd(ym)), [ym]);
    // 总览与 /stats/month 的返回形状保持不变：分类只给名称和金额（分类 ID 只在趋势里用于跳转）
    return { ...m, byCategory: m.byCategory.map(({ name, value }) => ({ name, value })) };
  }
  /** 月度趋势：近 12 个月或某个自然年，按月序列、合计与月均（月均不含未结束的当月）。
   * 按来源筛选时，月均从所选来源的首笔交易算起、empty 表示所选来源在这段范围内没有交易；可选年份仍按整个账本，切换来源时不变 */
  monthlyTrend(range: '12m' | number, accountIds: string[] = []) {
    const today = this.today;
    const thisYear = Number(today.slice(0, 4));
    if (range !== '12m' && !(Number.isInteger(range) && range >= 1970 && range <= thisYear)) rule(t.rule.invalidTrendRange, 'range');
    const months = trendMonths(range, today);
    const current = monthOf(today);
    const items = this.statItems(`${months[0]}-01`, monthEnd(months[11]), accountIds);
    const series = summarizeByMonth(items, months).map((m) => ({ ...m, partial: m.month === current }));
    const firstDate = (filtered: boolean) => this.db.select({ d: sql<string | null>`min(${transactions.date})` }).from(transactions)
      .where(and(eq(transactions.ledgerId, this.ledgerId), filtered && accountIds.length ? inArray(transactions.accountId, accountIds) : undefined)).get()?.d ?? null;
    const firstAll = firstDate(false);
    const first = accountIds.length ? firstDate(true) : firstAll;
    const firstYear = firstAll ? Math.min(Number(firstAll.slice(0, 4)), thisYear) : thisYear;
    const years = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i);
    return { range, months: series, totals: trendTotals(series, current, first ? monthOf(first) : null), asOf: today, years, empty: !first || (accountIds.length > 0 && !items.length) };
  }

  /** 分类占比：某段日期内按两级分类汇总支出（已扣退款）或收入；accountIds 为空表示全部来源 */
  categoryShare(from: string, to: string, kind: string, accountIds: string[] = []): { from: string; to: string; kind: 'expense' | 'income'; total: number; fxFallback: boolean; categories: CategoryShare[] } {
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) rule(t.rule.invalidShareRange, 'from');
    if (kind !== 'expense' && kind !== 'income') return rule(t.rule.invalidShareKind, 'kind');
    return { from, to, kind, ...summarizeByCategory(this.statItems(from, to, accountIds), kind) };
  }

  // ───────────────────────── 提醒 ─────────────────────────
  private remind(kind: string, refKey: string, title: string, link: string | null, tone = 'neutral') {
    this.db.insert(reminders).values({ id: randomUUID(), userId: this.scope.userId, ledgerId: this.ledgerId, kind, refKey, title, link, tone }).onConflictDoNothing().run();
  }
  /** 某一期的扣费提醒还没读的都标为已读；except 是当天刚写入、要留着的那条。
   * 升级前每期一次的旧提醒 refKey 是 due:<期 id>，之后每天一条是 due:<期 id>:<日期> */
  private readDueReminders(periodId: string, except?: string) {
    const key = `due:${periodId}`;
    this.db.update(reminders).set({ readAt: nowIso() }).where(and(eq(reminders.userId, this.scope.userId), isNull(reminders.readAt),
      or(eq(reminders.refKey, key), like(reminders.refKey, `${key}:%`)), except ? ne(reminders.refKey, except) : undefined)).run();
  }
  /** 撤销已支付后这一期回到待扣：当天那条扣费提醒恢复为未读（当天的键已存在，每日处理不会再写一条） */
  private unreadTodayDueReminder(periodId: string) {
    this.db.update(reminders).set({ readAt: null }).where(and(eq(reminders.userId, this.scope.userId), eq(reminders.refKey, `due:${periodId}:${this.today}`))).run();
  }
  /** 扣费提醒：没记账、没跳过的期从进入提醒范围（扣费日前 remindDays 天）起每天一条，过了扣费日照样每天一条，
   * 同一期同一天只一条（refKey 带日期），写入当天这条时把这一期之前的扣费提醒标为已读。
   * 打开自动记账的期在扣费当天已先由 settle 记账，那天改为「已自动记账」提醒。
   * 试用结束前 7 天内提醒，每期一次 */
  generateReminders() {
    // 已退订的订阅不再提醒：退订只删今天及以后的期，扣费日已过的未付期会留下
    const rows = this.periodViews(and(eq(subscriptionPeriods.state, 'scheduled'), ne(subscriptions.status, 'cancelled'), lte(subscriptionPeriods.due, addDays(this.today, REMIND_DAYS_MAX))), 'asc');
    for (const v of rows) {
      const n = diffDays(v.due, this.today);
      if (v.canMarkPaid) {
        // 折合人民币为 0 而原币金额不为 0，说明缺汇率：提醒里写原币金额
        const money = v.expectedCNY || !v.expected ? formatMoney(v.expectedCNY) : formatMoney(v.expected, v.currency);
        const title = n < 0 ? t.reminder.overdue(v.name, -n, money) : n === 0 ? t.reminder.dueToday(v.name, money) : n === 1 ? t.reminder.tomorrow(v.name, money) : t.reminder.dueSoon(v.name, n, money);
        const key = `due:${v.id}:${this.today}`;
        this.remind('due-tomorrow', key, title, `/subscriptions/${v.subscriptionId}`, 'accent');
        this.readDueReminders(v.id, key);
      }
      if (v.endsTrial && n >= 0 && n <= 7) this.remind('trial', `trial:${v.id}`, t.reminder.trial(v.name, t.date.md(v.due)), `/subscriptions/${v.subscriptionId}`, 'warning');
    }
  }
  runDaily() {
    this.atomic(() => {
      this.settle();
      this.generateReminders();
    });
  }
  listReminders(limit = 100) {
    return this.db.select().from(reminders).where(and(eq(reminders.userId, this.scope.userId), notInArray(reminders.kind, REMOVED_REMINDER_KINDS))).orderBy(desc(reminders.createdAt), sql`rowid desc`).limit(limit).all();
  }
  unreadReminders() {
    return this.db.select({ n: sql<number>`count(*)` }).from(reminders).where(and(eq(reminders.userId, this.scope.userId), notInArray(reminders.kind, REMOVED_REMINDER_KINDS), isNull(reminders.readAt))).get()!.n;
  }
  markReminderRead(id: string | 'all') {
    this.db.update(reminders).set({ readAt: nowIso() }).where(and(eq(reminders.userId, this.scope.userId), isNull(reminders.readAt), id === 'all' ? undefined : eq(reminders.id, id))).run();
  }

  // ───────────────────────── 导出与恢复 ─────────────────────────
  private static readonly EXPORT_TABLES = {
    accounts, categories, merchants, merchantAliases, categoryRules, payMethodMaps, importBatches, transactions, drafts, subscriptionIcons, subscriptions, subscriptionPeriods, fxOverrides,
    // 附件放最后：恢复时按这个顺序写入，它引用的草稿、交易、订阅已经在库里
    attachments,
  } as const;
  exportAll() {
    const data: Record<string, Record<string, unknown>[]> = {};
    for (const [name, table] of Object.entries(LedgerService.EXPORT_TABLES)) {
      data[name] = (this.db.select().from(table).where(eq(table.ledgerId, this.ledgerId)).orderBy(sql`rowid`).all() as Record<string, unknown>[])
        .map(({ ledgerId: _l, ...rest }) => (name === 'attachments' || name === 'subscriptionIcons' ? { ...rest, content: (rest.content as Buffer).toString('base64') } : rest));
    }
    data.reimbursements = exportReimbursements(this.db, this.scope.userId);
    const settings = this.db.select().from(userSettings).where(eq(userSettings.userId, this.scope.userId)).get();
    const { userId: _u, ...s } = settings ?? { userId: '' };
    // 通知渠道只带类型开关与服务器地址，不含 device key
    return { app: 'billing-subscriptions', format: 1, exportedAt: nowIso(), settings: s, data, notify: exportChannels(this.db, this.scope.userId) };
  }
  /** 恢复到空账本：所有 ID 重新生成，引用随之改写 */
  restoreAll(dump: unknown): Result {
    const d = dump as ReturnType<LedgerService['exportAll']>;
    if (!d || d.app !== 'billing-subscriptions' || d.format !== 1 || !d.data || typeof d.data !== 'object' || Array.isArray(d.data)) rule(t.rule.restoreInvalid);
    if (d.settings !== undefined && (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings))) rule(t.rule.restoreInvalid);
    return this.atomic(() => {
      const count = (tb: typeof accounts | typeof transactions | typeof subscriptions) => this.db.select({ n: sql<number>`count(*)` }).from(tb).where(eq(tb.ledgerId, this.ledgerId)).get()!.n;
      if (count(accounts) + count(transactions) + count(subscriptions)) rule(t.rule.restoreNeedsEmpty);
      if (this.db.select({ id: reimbursements.id }).from(reimbursements).where(eq(reimbursements.userId, this.scope.userId)).limit(1).get()) rule(reimbursementMessages.restoreNeedsEmpty);
      const reimbursementRows = parseReimbursementBackup(d.data.reimbursements);
      this.db.delete(categories).where(eq(categories.ledgerId, this.ledgerId)).run();
      // 恢复后分类与商户 id 全部换新，旧幂等结果里的 id 失效
      this.db.delete(aiCatalogOps).where(eq(aiCatalogOps.ledgerId, this.ledgerId)).run();
      const map = new Map<string, string>();
      for (const [name, rows] of Object.entries(d.data)) if (name !== 'reimbursements' && Array.isArray(rows)) for (const r of rows) if (r && typeof r.id === 'string') map.set(r.id, randomUUID());
      // AI 草稿的批次没有对应的记录行（不同于导入批次），同样换新 id，保持同批草稿仍归一批
      if (Array.isArray(d.data.drafts)) for (const r of d.data.drafts) if (r?.source === 'ai' && typeof r.batchId === 'string' && !map.has(r.batchId)) map.set(r.batchId, randomUUID());
      // 引用只能指向文件里自己的记录（防止和其他账本串联）。必填的引用列对不上就整份拒绝；
      // 可空列与草稿负载、标记里的引用可能指向已删除的记录（如已确认草稿的 resultId），对不上就恢复为空
      const ref = (v: unknown, required: boolean): unknown => {
        if (v == null) return v;
        if (typeof v !== 'string') return rule(t.rule.restoreInvalid);
        return map.get(v) ?? (required ? rule(t.rule.restoreInvalid) : null);
      };
      // 订阅 icon 里的 `upload:<id>` 指向文件里的图标；对不上（旧备份没带图标）就恢复为自动匹配
      // 编码不合法的值（不安全协议等）同样恢复为自动匹配，不让恢复成为绕过 icon 校验的入口
      const rewriteIcon = (v: unknown): unknown => {
        if (typeof v !== 'string') return v;
        const parsed = parseSubscriptionIcon(v);
        if (!parsed) return '';
        if (parsed.kind !== 'upload') return v;
        const id = map.get(parsed.id);
        return id ? `upload:${id}` : '';
      };
      const rewriteJson = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(rewriteJson);
        if (!v || typeof v !== 'object') return v;
        // raw 是账单原始行，原样保留
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'raw' ? x : k === 'icon' ? rewriteIcon(x) : isRefKey(k) ? ref(x, false) : rewriteJson(x)]));
      };
      for (const [name, table] of Object.entries(LedgerService.EXPORT_TABLES)) {
        if (d.data[name] !== undefined && !Array.isArray(d.data[name])) rule(t.rule.restoreInvalid);
        const cols = getTableColumns(table) as Record<string, SQLiteColumn>;
        for (const r of d.data[name] ?? []) {
          if (!r || typeof r !== 'object' || Array.isArray(r)) rule(t.rule.restoreInvalid);
          for (const k of Object.keys(r)) if (!cols[k] || k === 'ledgerId') rule(t.rule.restoreInvalid);
          const row: Record<string, unknown> = { ledgerId: this.ledgerId };
          for (const [k, col] of Object.entries(cols)) {
            if (k === 'ledgerId') continue;
            const v = r[k];
            if (!restoreValueOk(k, col, v)) rule(t.rule.restoreInvalid);
            if (v === undefined) continue;
            row[k] = col.dataType === 'json' && (k === 'flags' || k === 'payload') ? rewriteJson(v) : isRefKey(k) ? ref(v, col.notNull) : col.columnType === 'SQLiteBlobBuffer' ? Buffer.from(v as string, 'base64')
              : name === 'subscriptions' && k === 'icon' ? rewriteIcon(v) : v;
          }
          if (name === 'attachments') {
            // 内容要真是声明的类型，且挂在文件里的某条草稿、交易或订阅上；大小按实际内容算
            const content = row.content as Buffer;
            if (sniffAttachmentType(content) !== row.mimeType || !(row.draftId || row.transactionId || row.subscriptionId)) rule(t.rule.restoreInvalid);
            row.size = content.length;
          }
          if (name === 'subscriptionIcons') {
            // 与上传同样的限制：内容真是声明的图片类型、不超过上限；大小按实际内容算
            const content = row.content as Buffer;
            if (sniffAttachmentType(content) !== row.mimeType || content.length > SUBSCRIPTION_ICON_MAX_BYTES) rule(t.rule.restoreInvalid);
            row.size = content.length;
          }
          if (name === 'importBatches') row.filePath = null;
          this.db.insert(table).values(row as never).run();
        }
      }
      restoreReimbursements(this.db, this.scope.userId, reimbursementRows);
      if (d.settings) {
        const { timezone, theme, reduceMotion, glassTint = 'clear', reimbursementsEnabled = false } = d.settings as { timezone?: unknown; theme?: unknown; reduceMotion?: unknown; glassTint?: unknown; reimbursementsEnabled?: unknown };
        // 色调是后加的设置：旧备份里没有时取默认清透，有但不合法时整份拒绝
        if (typeof timezone !== 'string' || !isValidTimeZone(timezone) || !isTheme(theme) || !isGlassTint(glassTint) || typeof reimbursementsEnabled !== 'boolean') return rule(t.rule.restoreInvalid);
        this.db.update(userSettings).set({ timezone: timezone as string, theme: theme as Theme, reduceMotion: !!reduceMotion, glassTint: glassTint as GlassTint, reimbursementsEnabled }).where(eq(userSettings.userId, this.scope.userId)).run();
      } else {
        this.db.update(userSettings).set({ reimbursementsEnabled: false }).where(eq(userSettings.userId, this.scope.userId)).run();
      }
      // 导出不含令牌；恢复后旧令牌一律失效，结果文字里说明
      revokeAllApiTokens(this.db, this.scope.userId, new Date());
      // 文件不含 device key 与 Telegram 绑定：新建的渠道停用，待重填 key / 重新绑定；已有的只合并类型开关
      const ch = d.notify === undefined ? {} : restoreChannels(this.db, this.scope.userId, d.notify);
      const note = (r: 'created' | 'merged' | undefined, created: string, merged: string) => (r === 'created' ? created : r === 'merged' ? merged : '');
      return {
        ok: true,
        message: `${t.result.restored}${note(ch.bark, t.result.restoredBark, t.result.restoredBarkMerged)}${note(ch.telegram, t.result.restoredTelegram, t.result.restoredTelegramMerged)}`,
      };
    });
  }
  /** 便于比较两次导出：ID 换成按出现顺序编号，去掉导出时间与原始文件位置 */
  normalizeExport(d: ReturnType<LedgerService['exportAll']>) {
    const ids = new Map<string, string>();
    for (const rows of Object.values(d.data)) for (const r of rows) if (typeof r.id === 'string' && !ids.has(r.id)) ids.set(r.id, `#${ids.size}`);
    const norm = (v: unknown): unknown => {
      if (typeof v === 'string') return ids.get(v) ?? v;
      if (Array.isArray(v)) return v.map(norm);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'filePath').map(([k, x]) => [k, norm(x)]));
      return v;
    };
    return { settings: d.settings, data: norm(d.data) };
  }
  exportCsv() {
    const lines = this.listTransactions({}).reverse().map((r) => csvLine([
      r.date, r.time, r.kindLabel, r.accountName, csvAmount(r.amount, r.currency), r.currency, csvAmount(r.originalAmount, r.originalCurrency), r.originalCurrency,
      csvAmount(r.amountCNY, 'CNY'), r.merchantName, r.categoryLabel, r.note, r.sourceLabel, r.platformTxId,
    ]));
    return csvFile(t.csvHeader, lines);
  }
  exportSubscriptionsCsv() {
    const lines = this.listSubscriptions({ includeCancelled: true }).map((s) => csvLine([
      s.name, s.statusLabel, s.categoryName, s.accountName, csvAmount(s.amount, s.currency), s.currency, s.cycleLabel,
      s.status === 'cancelled' ? '' : csvAmount(s.monthlyCNY, 'CNY'), s.next?.due, s.startDate, s.trialEnd,
      s.trialEnd ? csvAmount(s.trialAmount, s.currency) : '', s.endsOn, t.csvBoolean(s.autoPost), s.remindDays, s.note,
    ]));
    return csvFile(t.subscriptionCsvHeader, lines);
  }
  /** 账本是否为空（首次使用引导、恢复用） */
  isEmpty() {
    return !this.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.ledgerId, this.ledgerId)).get();
  }
  ledgerExists() {
    return !!this.db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.id, this.ledgerId)).get();
  }
}
