// MCP 端点（/mcp）：官方 SDK v2 无状态模式，每个请求按令牌档位新建一个 server。
// 只调用账本服务的现有查询，不直接写表；鉴权失败、来源不合法、限流都在交给 SDK 之前处理。
import { createMcpHandler, McpServer, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo, type CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { isIsoDate } from '../../shared/dates.ts';
import { toMajor, type Currency } from '../../shared/money.ts';
import type { DB } from '../db/index.ts';
import { logger } from '../logger.ts';
import { findApiToken, touchApiToken, type ApiTokenInfo } from '../services/api-tokens.ts';
import type { LedgerService } from '../services/ledger.ts';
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

const json = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const amount = (minor: number, cur: Currency) => toMajor(minor, cur).toFixed(cur === 'JPY' ? 0 : 2);

/** 查询工具：三档令牌都可见 */
function registerQueryTools(server: McpServer, ledger: LedgerService) {
  server.registerTool('list_accounts', {
    description: '列出账本里的账户（id、名称、类型、币种、当前余额）。余额为该账户币种的金额字符串。',
    inputSchema: z.object({ includeArchived: z.boolean().optional().describe('是否包含已归档账户，默认不包含') }),
    annotations: { readOnlyHint: true },
  }, ({ includeArchived }) => json({
    items: ledger.listAccounts({ includeArchived: !!includeArchived }).map((a) => ({
      id: a.id, name: a.name, type: a.type, typeLabel: a.typeLabel, currency: a.currency, balance: amount(a.balance, a.currency), archived: a.archived, last4: a.last4,
    })),
  }));

  server.registerTool('list_categories', {
    description: '列出两级分类：一级分类带 children（二级分类）。kind 为 expense（支出）或 income（收入）。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, () => {
    const all = ledger.listCategories();
    return json({
      items: all.filter((c) => !c.parentId).map((p) => ({
        id: p.id, name: p.name, kind: p.kind, children: all.filter((c) => c.parentId === p.id).map((c) => ({ id: c.id, name: c.name })),
      })),
    });
  });

  server.registerTool('list_merchants', {
    description: '列出商户及其别名（识别账单对方名称用）、自动归类的分类。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, () => json({
    items: ledger.listMerchants().map((m) => ({ id: m.id, name: m.name, aliases: m.aliases.map((a) => a.alias), categoryId: m.autoCategoryId, categoryLabel: m.autoCategoryLabel })),
  }));

  server.registerTool('get_fx_rate', {
    description: '查某天某外币对人民币的汇率（1 单位外币 = rate 人民币）。当天没有时用之前最近一天的，rateDate 为实际取用的日期；完全没有汇率时 rate 为 null。',
    inputSchema: z.object({
      date: z.string().describe('日期，YYYY-MM-DD'),
      currency: z.enum(['USD', 'JPY']).describe('外币币种'),
    }),
    annotations: { readOnlyHint: true },
  }, ({ date, currency }) => {
    if (!isIsoDate(date)) return { isError: true, content: [{ type: 'text', text: msg.mcp.badDate }] };
    const r = ledger.convertToCNY(1, currency, date);
    return json({ date, currency, rate: r.rate, rateDate: r.rateDate });
  });
}

function buildServer(info: ApiTokenInfo, deps: McpRouteDeps) {
  const server = new McpServer({ name: 'billing', version: VERSION });
  registerQueryTools(server, deps.ledgerFor(info.userId, info.ledgerId));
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
