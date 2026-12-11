// MCP 令牌与 /mcp 端点：令牌接口经 /api 测，MCP 经 createApp 向 /mcp 发 JSON-RPC 测（鉴权、Origin、限流、档位、查询工具、请求体上限、AI 提交草稿、附件、AI 确认草稿、AI 管理分类与商户）。
import iconv from 'iconv-lite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../server/db/index.ts';
import { createApp, type AppDeps } from '../server/http/app.ts';
import { runBackup } from '../server/services/backup.ts';
import { LedgerService } from '../server/services/ledger.ts';
import { ledgers } from '../server/db/schema.ts';
import { eq } from 'drizzle-orm';

const ORIGIN = 'http://localhost';
const UPLOAD = 1024 * 1024;
let dir: string;
let deps: AppDeps;
let app: ReturnType<typeof createApp>;
let nowMs: number;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bs-mcp-'));
  nowMs = Date.parse('2026-12-05T02:00:00Z');
  deps = { db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: UPLOAD }, now: () => new Date(nowMs) };
  app = createApp(deps);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

class Client {
  cookie = '';
  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { origin: ORIGIN, ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload: string | undefined;
    if (body !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await app.request(url, { method, headers: h, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data: data as any, headers: res.headers };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b?: unknown) => this.req('POST', u, b ?? {});
  put = (u: string, b?: unknown) => this.req('PUT', u, b ?? {});
  del = (u: string) => this.req('DELETE', u);
}
async function setupAdmin() {
  const admin = new Client();
  expect((await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' })).status).toBe(200);
  return admin;
}
async function userVia(admin: Client, username: string) {
  await admin.post('/api/admin/users', { username, password: `${username} password 123`, role: 'user' });
  const c = new Client();
  expect((await c.post('/api/auth/login', { username, password: `${username} password 123` })).status).toBe(200);
  return c;
}
async function newToken(c: Client, name = 'Claude Code', scope = 'read') {
  const r = await c.post('/api/mcp-tokens', { name, scope });
  expect(r.status).toBe(200);
  expect(typeof r.data.token).toBe('string');
  return r.data as { token: string; id: string };
}

/** 向 /mcp 发一条 JSON-RPC（2025 系列旧协议，客户端不带会话）；响应可能是 JSON 或 SSE */
let rpcId = 0;
async function mcp(token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', ...headers };
  if (token !== null) h.authorization = `Bearer ${token}`;
  const res = await app.request('/mcp', { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const text = await res.text();
  let body: any = null;
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data:'));
    body = line ? JSON.parse(line.slice(5)) : null;
  } else if (text) {
    try {
      body = JSON.parse(text);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      body = text;
    }
  }
  return { status: res.status, body, headers: res.headers };
}
const initialize = (token: string, headers?: Record<string, string>) =>
  mcp(token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, headers);
/** 调用工具并期望返回可读错误，返回错误文字 */
async function callToolError(token: string, name: string, args: Record<string, unknown>) {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  expect(r.status).toBe(200);
  expect(r.body?.result?.isError).toBe(true);
  const text = r.body.result.content?.[0]?.text;
  expect(typeof text).toBe('string');
  return text as string;
}
async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  expect(r.status).toBe(200);
  expect(r.body?.result?.isError ?? false).toBe(false);
  const text = r.body.result.content?.[0]?.text;
  expect(typeof text).toBe('string');
  return JSON.parse(text);
}
const QUERY_TOOLS = ['get_fx_rate', 'list_accounts', 'list_ai_drafts', 'list_categories', 'list_merchants', 'list_subscriptions', 'list_transactions'];
const CATALOG_TOOLS = ['add_merchant_alias', 'create_category', 'move_category', 'rename_category', 'set_merchant_category'];
const SUBMIT_TOOLS = ['propose_delete', 'propose_modify', 'submit_subscription_draft', 'submit_transaction_drafts', 'upload_attachment'];

describe('MCP 令牌接口', () => {
  it('创建返回一次性明文；列表只有名称、档位、创建时间、最后使用时间；库里只有哈希', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const created = await a.post('/api/mcp-tokens', { name: 'Claude Code', scope: 'submit' });
    expect(created.status).toBe(200);
    const token = created.data.token as string;
    expect(token.length).toBeGreaterThanOrEqual(32);
    const list = await a.get('/api/mcp-tokens');
    expect(list.status).toBe(200);
    expect(list.data.items).toHaveLength(1);
    expect(Object.keys(list.data.items[0]).sort()).toEqual(['createdAt', 'id', 'lastUsedAt', 'name', 'scope']);
    expect(list.data.items[0]).toMatchObject({ name: 'Claude Code', scope: 'submit', lastUsedAt: null });
    expect(JSON.stringify(list.data)).not.toContain(token);
    const rows = deps.db.$client.prepare('select * from api_tokens').all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('名称必填、档位只能是三档之一，拒绝时带字段名', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const noName = await a.post('/api/mcp-tokens', { name: '  ', scope: 'read' });
    expect(noName.status).toBe(422);
    expect(noName.data.error.field).toBe('name');
    const badScope = await a.post('/api/mcp-tokens', { name: 'x', scope: 'admin' });
    expect(badScope.status).toBe(422);
    expect(badScope.data.error.field).toBe('scope');
    expect((await a.get('/api/mcp-tokens')).data.items).toEqual([]);
  });

  it('每用户最多 20 个：第 21 个被拒并说明上限；吊销一个后又能建', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    for (let i = 0; i < 20; i++) await newToken(a, `t${i}`);
    const over = await a.post('/api/mcp-tokens', { name: 't20', scope: 'read' });
    expect(over.status).toBe(422);
    expect(over.data.error.message).toContain('20');
    const list = await a.get('/api/mcp-tokens');
    expect(list.data.items).toHaveLength(20);
    expect(list.data.limit).toBe(20);
    expect((await a.del(`/api/mcp-tokens/${list.data.items[0].id}`)).status).toBe(200);
    expect((await a.post('/api/mcp-tokens', { name: 't20', scope: 'read' })).status).toBe(200);
  });

  it('只能看到、吊销自己的令牌；管理员接口里没有任何令牌信息', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const { id, token } = await newToken(a, 'alice-secret-name');
    expect((await b.get('/api/mcp-tokens')).data.items).toEqual([]);
    expect((await b.del(`/api/mcp-tokens/${id}`)).status).toBe(404);
    expect((await mcp(token, 'tools/list')).status).toBe(200);
    for (const url of ['/api/admin/users', '/api/admin/invites', '/api/admin/backup']) {
      const r = await admin.get(url);
      expect(r.status).toBe(200);
      const s = JSON.stringify(r.data);
      expect(s).not.toContain('alice-secret-name');
      expect(s).not.toContain(token);
      expect(s).not.toMatch(/lastUsedAt|tokenHash|scope/);
    }
  });

  it('列表给出接入地址：部署地址 + /mcp', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    expect((await a.get('/api/mcp-tokens')).data.endpoint).toBe('http://localhost/mcp');
  });

  it('全量导出不含令牌；从导出恢复后令牌全部失效，恢复结果说明这一点', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' });
    const { token } = await newToken(a, 'restore-me');
    const dump = (await a.get('/api/export/json')).data;
    const s = JSON.stringify(dump);
    expect(s).not.toContain('restore-me');
    expect(s).not.toContain(token);
    expect(s).not.toMatch(/tokenHash|apiTokens/);

    const b = await userVia(admin, 'bob');
    const { token: bobToken } = await newToken(b, 'bob-old');
    const r = await b.post('/api/export/restore', dump);
    expect(r.status).toBe(200);
    expect(r.data.message).toContain('令牌');
    expect((await b.get('/api/mcp-tokens')).data.items).toEqual([]);
    expect((await mcp(bobToken, 'tools/list')).status).toBe(401);
    expect((await mcp(token, 'tools/list')).status).toBe(200);
  });
});

describe('/mcp 鉴权', () => {
  it('缺失、错误、已吊销的令牌返回 401 且带 WWW-Authenticate: Bearer', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { id, token } = await newToken(a);
    expect((await mcp(token, 'tools/list')).status).toBe(200);
    const cases = [await mcp(null, 'tools/list'), await mcp('not-a-token', 'tools/list')];
    expect((await a.del(`/api/mcp-tokens/${id}`)).status).toBe(200);
    cases.push(await mcp(token, 'tools/list'));
    for (const r of cases) {
      expect(r.status).toBe(401);
      expect(r.headers.get('www-authenticate') ?? '').toMatch(/^Bearer/);
    }
  });

  it('账号被停用后令牌不能再用', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const uid = (await admin.get('/api/admin/users')).data.items.find((u: { username: string }) => u.username === 'alice').id;
    await admin.put(`/api/admin/users/${uid}`, { status: 'disabled' });
    expect((await mcp(token, 'tools/list')).status).toBe(401);
  });

  it('Origin 存在且不是部署地址时 403；同源或不带 Origin 照常', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    expect((await mcp(token, 'tools/list', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await mcp(token, 'tools/list', {}, { origin: ORIGIN })).status).toBe(200);
    expect((await mcp(token, 'tools/list')).status).toBe(200);
  });

  it('每令牌每分钟第 61 次请求返回 429，过了这一分钟恢复；不影响其他令牌', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a, 'busy');
    const { token: other } = await newToken(a, 'other');
    for (let i = 0; i < 60; i++) expect((await mcp(token, 'tools/list')).status).toBe(200);
    expect((await mcp(token, 'tools/list')).status).toBe(429);
    expect((await mcp(other, 'tools/list')).status).toBe(200);
    nowMs += 61_000;
    expect((await mcp(token, 'tools/list')).status).toBe(200);
  });

  it('配置了部署地址时 Host 不一致返回 403；未配置时不校验 Host', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    expect((await mcp(token, 'tools/list', {}, { host: 'evil.example' })).status).toBe(200);
    app = createApp({ ...deps, config: { ...deps.config, publicOrigin: 'https://billing.example.com' } });
    expect((await mcp(token, 'tools/list', {}, { host: 'evil.example' })).status).toBe(403);
    expect((await mcp(token, 'tools/list', {}, { host: 'billing.example.com:8443' })).status).toBe(403);
    expect((await mcp(token, 'tools/list', {}, { host: 'billing.example.com' })).status).toBe(200);
    expect((await mcp(token, 'tools/list', {}, { host: 'billing.example.com', origin: 'https://billing.example.com' })).status).toBe(200);
  });

  it('被限流的请求不更新最后使用时间', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const lastOk = new Date(nowMs).toISOString();
    for (let i = 0; i < 60; i++) expect((await mcp(token, 'tools/list')).status).toBe(200);
    nowMs += 10_000;
    expect((await mcp(token, 'tools/list')).status).toBe(429);
    expect((await a.get('/api/mcp-tokens')).data.items[0].lastUsedAt).toBe(lastOk);
  });

  it('令牌被使用后列表里的最后使用时间更新', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    nowMs += 3600_000;
    expect((await mcp(token, 'tools/list')).status).toBe(200);
    expect((await a.get('/api/mcp-tokens')).data.items[0].lastUsedAt).toBe(new Date(nowMs).toISOString());
  });

  it('日志里不出现令牌明文', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...x) => void lines.push(x.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...x) => void lines.push(x.join(' ')));
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    await mcp(token, 'tools/list');
    await mcp(token, 'tools/call', { name: 'no_such_tool', arguments: {} });
    await mcp(`${token}x`, 'tools/list');
    await app.request('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{bad json' });
    expect(lines.join('\n')).not.toContain(token);
  });
});

describe('/mcp 协议与工具', () => {
  it('旧协议客户端能完成 initialize，服务器名为 billing', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const r = await initialize(token);
    expect(r.status).toBe(200);
    expect(r.body?.result?.serverInfo?.name).toBe('billing');
  });

  it('三档令牌都能看到查询工具；工具名小写 snake_case 且不超过 40 字符', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    for (const scope of ['read', 'submit', 'confirm']) {
      const { token } = await newToken(a, scope, scope);
      const r = await mcp(token, 'tools/list');
      expect(r.status).toBe(200);
      const names = (r.body?.result?.tools ?? []).map((x: { name: string }) => x.name) as string[];
      for (const n of QUERY_TOOLS) expect(names).toContain(n);
      for (const n of names) expect(n).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
    }
  });

  it('只读档只看到查询工具', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a, 'r', 'read');
    const r = await mcp(token, 'tools/list');
    expect(r.status).toBe(200);
    expect((r.body?.result?.tools ?? []).map((x: { name: string }) => x.name).sort()).toEqual(QUERY_TOOLS);
  });

  it('查询来源、分类（两级）、商户（含别名）、汇率，只返回令牌所属用户的数据', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const acc = (await a.post('/api/accounts', { name: '招行储蓄', type: 'debit', currency: 'CNY' })).data.data;
    await b.post('/api/accounts', { name: 'Bob 的现金', type: 'cash', currency: 'CNY' });
    const parent = (await a.post('/api/categories', { name: '数码', kind: 'expense' })).data.data;
    await a.post('/api/categories', { name: '配件', parentId: parent.id });
    await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '盒马' });
    await b.post('/api/transactions', { kind: 'expense', amount: 1, accountId: (await b.get('/api/accounts')).data.items[0].id, merchantName: 'Bob 商店' });
    const m = (await a.get('/api/merchants')).data.items.find((x: { name: string }) => x.name === '盒马');
    await a.post(`/api/merchants/${m.id}/aliases`, { alias: '盒马鲜生' });
    await a.put('/api/fx', { date: '2026-12-01', currency: 'USD', rate: 7.1 });
    await b.put('/api/fx', { date: '2026-12-01', currency: 'USD', rate: 9.9 });
    const { token } = await newToken(a);

    const archived = (await a.post('/api/accounts', { name: '旧钱包', type: 'cash', currency: 'CNY' })).data.data;
    expect((await a.post(`/api/accounts/${archived.id}/archive`)).status).toBe(200);
    const accounts = await callTool(token, 'list_accounts');
    expect(accounts.items.map((x: { name: string }) => x.name)).toEqual(['招行储蓄']);
    // 来源只返回保留字段，不再有余额
    expect(accounts.items[0]).toEqual({ id: acc.id, name: '招行储蓄', type: 'debit', typeLabel: '储蓄卡', currency: 'CNY', last4: null, archived: false });
    // includeArchived: true 时连已归档账户一起返回
    const withArchived = await callTool(token, 'list_accounts', { includeArchived: true });
    expect(withArchived.items.map((x: { name: string }) => x.name).sort()).toEqual(['招行储蓄', '旧钱包'].sort());
    expect(withArchived.items.find((x: { id: string }) => x.id === archived.id)).toMatchObject({ archived: true });

    const cats = await callTool(token, 'list_categories');
    const digital = cats.items.find((x: { name: string }) => x.name === '数码');
    expect(digital).toMatchObject({ id: parent.id, kind: 'expense' });
    expect(digital.children.map((x: { name: string }) => x.name)).toEqual(['配件']);
    expect(cats.items.every((x: { children: unknown[] }) => Array.isArray(x.children))).toBe(true);

    const merchants = await callTool(token, 'list_merchants');
    expect(merchants.items.map((x: { name: string }) => x.name)).toEqual(['盒马']);
    expect(merchants.items[0].aliases).toEqual(['盒马鲜生']);

    const fx = await callTool(token, 'get_fx_rate', { date: '2026-12-01', currency: 'USD' });
    expect(fx).toMatchObject({ date: '2026-12-01', currency: 'USD', rate: 7.1, rateDate: '2026-12-01' });
    const missing = await callTool(token, 'get_fx_rate', { date: '2026-12-01', currency: 'JPY' });
    expect(missing).toMatchObject({ currency: 'JPY', rate: null });
  });

  it('查询交易：按日期范围、账户、分类（含二级）、商户、关键词筛选；只返回令牌所属用户的交易', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const cash = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const card = (await a.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    const food = (await a.post('/api/categories', { name: '吃喝', kind: 'expense' })).data.data;
    const coffee = (await a.post('/api/categories', { name: '咖啡', parentId: food.id })).data.data;
    const add = async (x: Record<string, unknown>) => (await a.post('/api/transactions', { kind: 'expense', ...x })).data.data;
    const t1 = await add({ amount: 3200, accountId: cash.id, merchantName: '星巴克', categoryId: coffee.id, date: '2026-11-03', note: '拿铁' });
    const t2 = await add({ amount: 2800, accountId: card.id, merchantName: '瑞幸', categoryId: coffee.id, date: '2026-11-20' });
    const t3 = await add({ amount: 5600, accountId: card.id, merchantName: '海底捞', categoryId: food.id, date: '2026-11-28' });
    const t4 = await add({ amount: 3000, accountId: cash.id, merchantName: '星巴克', categoryId: coffee.id, date: '2026-12-02' });
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 现金', type: 'cash', currency: 'CNY' })).data.data;
    await b.post('/api/transactions', { kind: 'expense', amount: 999, accountId: bobAcc.id, merchantName: '星巴克', date: '2026-11-10' });
    const { token } = await newToken(a);
    const ids = (r: { items: { id: string }[] }) => r.items.map((x) => x.id);

    const all = await callTool(token, 'list_transactions');
    expect(ids(all)).toEqual([t4.id, t3.id, t2.id, t1.id]);
    expect(all.hasMore).toBe(false);
    expect(all.items[3]).toMatchObject({ date: '2026-11-03', kind: 'expense', amount: '32.00', currency: 'CNY', accountId: cash.id, accountName: '现金', merchantName: '星巴克', categoryId: coffee.id, note: '拿铁' });
    expect(all.items[3].categoryLabel).toContain('咖啡');
    // 交易只有支出、收入、退款：不再返回转入来源
    for (const k of ['toAccountId', 'toAccountName']) expect(Object.keys(all.items[3])).not.toContain(k);

    expect(ids(await callTool(token, 'list_transactions', { from: '2026-11-01', to: '2026-11-30' }))).toEqual([t3.id, t2.id, t1.id]);
    expect(ids(await callTool(token, 'list_transactions', { accountId: card.id }))).toEqual([t3.id, t2.id]);
    expect(ids(await callTool(token, 'list_transactions', { categoryId: coffee.id }))).toEqual([t4.id, t2.id, t1.id]);
    // 按一级分类筛选包含其下二级分类
    expect(ids(await callTool(token, 'list_transactions', { categoryId: food.id }))).toEqual([t4.id, t3.id, t2.id, t1.id]);
    const sbux = (await a.get('/api/merchants')).data.items.find((x: { name: string }) => x.name === '星巴克');
    expect(ids(await callTool(token, 'list_transactions', { merchantId: sbux.id }))).toEqual([t4.id, t1.id]);
    expect(ids(await callTool(token, 'list_transactions', { keyword: '拿铁' }))).toEqual([t1.id]);
    expect(ids(await callTool(token, 'list_transactions', { keyword: '瑞幸', from: '2026-11-01', to: '2026-11-30', accountId: card.id }))).toEqual([t2.id]);
    // 他人账户的 id 查不到任何东西
    expect(ids(await callTool(token, 'list_transactions', { accountId: bobAcc.id }))).toEqual([]);
  });

  it('查询交易分页：limit / offset / hasMore，每页最多 200 条', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const made: string[] = [];
    for (let d = 1; d <= 5; d++) made.unshift((await a.post('/api/transactions', { kind: 'expense', amount: 100 * d, accountId: acc.id, merchantName: `店${d}`, date: `2026-11-0${d}` })).data.data.id);
    const { token } = await newToken(a);
    const p1 = await callTool(token, 'list_transactions', { limit: 2 });
    expect(p1.items.map((x: { id: string }) => x.id)).toEqual(made.slice(0, 2));
    expect(p1).toMatchObject({ limit: 2, offset: 0, hasMore: true });
    const p3 = await callTool(token, 'list_transactions', { limit: 2, offset: 4 });
    expect(p3.items.map((x: { id: string }) => x.id)).toEqual(made.slice(4));
    expect(p3.hasMore).toBe(false);
    // 正好取完时 hasMore 为 false
    expect((await callTool(token, 'list_transactions', { limit: 5 })).hasMore).toBe(false);
    expect((await callTool(token, 'list_transactions', { limit: 200 })).items).toHaveLength(5);
  });

  it('查询交易参数非法时返回可读错误', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    expect(await callToolError(token, 'list_transactions', { limit: 201 })).toContain('200');
    expect(await callToolError(token, 'list_transactions', { limit: 0 })).toContain('200');
    expect(await callToolError(token, 'list_transactions', { limit: 2.5 })).toContain('200');
    expect(await callToolError(token, 'list_transactions', { offset: -1 })).toMatch(/offset/);
    expect(await callToolError(token, 'list_transactions', { from: '2026-13-01' })).toContain('YYYY-MM-DD');
    expect(await callToolError(token, 'list_transactions', { to: '11/30' })).toContain('YYYY-MM-DD');
    expect(await callToolError(token, 'list_transactions', { from: '2026-12-01', to: '2026-11-01' })).toMatch(/开始.*结束|结束.*开始/);
  });

  it('参数类型不对或参数名不认识时返回中文可读错误，而不是 SDK 的英文校验信息', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const readable = (text: string, param: string) => {
      expect(text).toContain(param);
      expect(text).toMatch(/[\u4e00-\u9fa5]/);
      expect(text).not.toMatch(/Input validation|Invalid arguments|expected/i);
    };
    readable(await callToolError(token, 'list_transactions', { limit: 'abc' }), 'limit');
    readable(await callToolError(token, 'list_transactions', { offset: '1' }), 'offset');
    readable(await callToolError(token, 'list_transactions', { from: 123 }), 'from');
    readable(await callToolError(token, 'list_transactions', { to: true }), 'to');
    readable(await callToolError(token, 'list_transactions', { accountId: 5 }), 'accountId');
    readable(await callToolError(token, 'list_transactions', { keyword: ['咖啡'] }), 'keyword');
    readable(await callToolError(token, 'list_transactions', { limit: null }), 'limit');
    // 不认识的参数不能被悄悄忽略（否则会返回未筛选的全部交易）
    readable(await callToolError(token, 'list_transactions', { category: '咖啡' }), 'category');
    readable(await callToolError(token, 'list_subscriptions', { includeCancelled: 'yes' }), 'includeCancelled');
    readable(await callToolError(token, 'list_subscriptions', { status: 'active' }), 'status');
    // 发给客户端的参数说明仍带类型，且不出现 null 默认值
    const tools = (await mcp(token, 'tools/list')).body.result.tools as { name: string; inputSchema: { properties: Record<string, { type?: string; default?: unknown }> } }[];
    const props = tools.find((x) => x.name === 'list_transactions')!.inputSchema.properties;
    expect(props.limit).toMatchObject({ type: 'number' });
    expect(props.from).toMatchObject({ type: 'string' });
    expect('default' in props.limit).toBe(false);
    expect(tools.find((x) => x.name === 'list_subscriptions')!.inputSchema.properties.includeCancelled).toMatchObject({ type: 'boolean' });
  });

  it('账户、分类、商户、汇率查询工具的参数类型不对或参数名不认识时，同样返回中文可读错误', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const readable = (text: string, param: string) => {
      expect(text).toContain(param);
      expect(text).toMatch(/[一-龥]/);
      expect(text).not.toMatch(/Input validation|Invalid arguments|expected/i);
    };
    readable(await callToolError(token, 'list_accounts', { includeArchived: 'yes' }), 'includeArchived');
    readable(await callToolError(token, 'list_accounts', { archived: true }), 'archived');
    // 分类、商户工具没有参数：传任何参数都算不认识，值的类型不对也一样
    readable(await callToolError(token, 'list_categories', { kind: 'expense' }), 'kind');
    readable(await callToolError(token, 'list_categories', { parentId: 5 }), 'parentId');
    readable(await callToolError(token, 'list_merchants', { keyword: '盒马' }), 'keyword');
    readable(await callToolError(token, 'list_merchants', { limit: 'abc' }), 'limit');
    readable(await callToolError(token, 'get_fx_rate', { date: 20261201, currency: 'USD' }), 'date');
    readable(await callToolError(token, 'get_fx_rate', { date: '2026-12-01', currency: 5 }), 'currency');
    readable(await callToolError(token, 'get_fx_rate', { date: '2026-12-01', currency: 'EUR' }), 'currency');
    readable(await callToolError(token, 'get_fx_rate', { currency: 'USD' }), 'date');
    readable(await callToolError(token, 'get_fx_rate', { date: '2026-12-01' }), 'currency');
    readable(await callToolError(token, 'get_fx_rate', { date: '2026-12-01', currency: 'USD', base: 'CNY' }), 'base');
    expect(await callToolError(token, 'get_fx_rate', { date: '2026-13-01', currency: 'USD' })).toContain('YYYY-MM-DD');
    // 传了值但不合法报类型或可选值错误，不说「必填」；完全不传才报「必填」
    const eur = await callToolError(token, 'get_fx_rate', { date: '2026-12-01', currency: 'EUR' });
    expect(eur).toMatch(/USD.*JPY/);
    expect(eur).not.toContain('必填');
    expect(await callToolError(token, 'get_fx_rate', { date: '2026-12-01', currency: 5 })).not.toContain('必填');
    expect(await callToolError(token, 'get_fx_rate', { date: 20261201, currency: 'USD' })).not.toContain('必填');
    expect(await callToolError(token, 'get_fx_rate', { date: '2026-12-01' })).toContain('必填');
    expect(await callToolError(token, 'get_fx_rate', { currency: 'USD' })).toContain('必填');
    // 发给客户端的参数说明仍带正确类型、必填项与币种可选值，且不出现 null 默认值
    type Schema = { properties: Record<string, { type?: string; enum?: string[]; default?: unknown }>; required?: string[] };
    const tools = (await mcp(token, 'tools/list')).body.result.tools as { name: string; inputSchema: Schema }[];
    const schemaOf = (name: string) => tools.find((x) => x.name === name)!.inputSchema;
    expect(schemaOf('list_accounts').properties.includeArchived).toMatchObject({ type: 'boolean' });
    expect('default' in schemaOf('list_accounts').properties.includeArchived).toBe(false);
    expect(schemaOf('list_accounts').required ?? []).toEqual([]);
    expect(schemaOf('list_categories').properties ?? {}).toEqual({});
    expect(schemaOf('list_merchants').properties ?? {}).toEqual({});
    const fx = schemaOf('get_fx_rate');
    expect(fx.properties.date).toMatchObject({ type: 'string' });
    expect(fx.properties.currency).toMatchObject({ type: 'string', enum: ['USD', 'JPY'] });
    expect('default' in fx.properties.date).toBe(false);
    expect('default' in fx.properties.currency).toBe(false);
    expect([...(fx.required ?? [])].sort()).toEqual(['currency', 'date']);
  });

  it('列出订阅、到期自动记一笔与提前提醒天数，各期为新的派生状态，与网页订阅详情一致；只看到令牌所属用户的订阅', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    // 今天 2026-12-05
    const acc = (await a.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    await a.post('/api/transactions', { kind: 'expense', amount: 2100, accountId: acc.id, merchantName: 'iCloud', date: '2026-11-06' });
    const icloud = (await a.post('/api/subscriptions', { name: 'iCloud', amount: 2100, currency: 'CNY', accountId: acc.id, startDate: '2026-11-06', cycle: { unit: 'month', every: 1 } })).data.data;
    const netflix = (await a.post('/api/subscriptions', { name: 'Netflix', amount: 6800, currency: 'CNY', accountId: acc.id, startDate: '2026-12-03', cycle: { unit: 'month', every: 1 }, autoPost: false, remindDays: 5 })).data.data;
    const spotify = (await a.post('/api/subscriptions', { name: 'Spotify', amount: 1500, currency: 'CNY', accountId: acc.id, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, autoPost: false })).data.data;
    const janSpotify = (await a.get(`/api/subscriptions/${spotify.id}`)).data.periods.find((p: { due: string }) => p.due === '2027-01-05');
    expect((await a.post(`/api/periods/${janSpotify.id}/skip`)).status).toBe(200);
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'credit', currency: 'CNY' })).data.data;
    await b.post('/api/subscriptions', { name: 'Bob 的会员', amount: 100, currency: 'CNY', accountId: bobAcc.id, startDate: '2026-11-20', cycle: { unit: 'month', every: 1 } });
    const { token } = await newToken(a);

    const r = await callTool(token, 'list_subscriptions');
    // 与网页订阅列表同序：已到期未付的 Netflix（12-03）在前，其后按下次扣费日
    expect(r.items.map((x: { name: string }) => x.name)).toEqual(['Netflix', 'Spotify', 'iCloud']);
    const byId = (id: string) => r.items.find((x: { id: string }) => x.id === id);
    expect(byId(icloud.id)).toMatchObject({ status: 'active', amount: '21.00', currency: 'CNY', accountName: '招行信用卡', autoPost: true, remindDays: 3 });
    expect(byId(netflix.id)).toMatchObject({ autoPost: false, remindDays: 5 });
    const periodOn = (id: string, due: string) => byId(id).periods.find((p: { due: string }) => p.due === due);
    // 打开自动记账的期到期自动记一笔，记的是自动记账那一笔，不是之前手动记的 iCloud
    const autoTx = (await a.get('/api/transactions')).data.items.find((x: { source: string }) => x.source === 'subscription-auto');
    expect(periodOn(icloud.id, '2026-11-06')).toMatchObject({ status: 'paid', label: '已记账', matchedTxId: autoTx.id });
    expect(periodOn(icloud.id, '2026-12-06')).toMatchObject({ status: 'upcoming', label: '明天扣费' });
    expect(periodOn(netflix.id, '2026-12-03')).toMatchObject({ status: 'expired', label: '已到期' });
    expect(periodOn(spotify.id, '2026-12-05')).toMatchObject({ status: 'due', label: '今天扣费' });
    expect(periodOn(spotify.id, '2027-01-05')).toMatchObject({ status: 'skipped', label: '已跳过' });
    const statuses = new Set(r.items.flatMap((x: { periods: { status: string }[] }) => x.periods.map((p) => p.status)));
    expect([...statuses].every((st) => ['upcoming', 'due', 'paid', 'skipped', 'trial', 'expired'].includes(st as string))).toBe(true);

    // 与网页订阅详情逐期一致
    for (const s of [icloud, netflix, spotify]) {
      const web = (await a.get(`/api/subscriptions/${s.id}`)).data;
      const pick = (ps: { due: string; status: string; label: string }[]) => ps.map((p) => [p.due, p.status, p.label]);
      expect(pick(byId(s.id).periods)).toEqual(pick(web.periods));
    }
  });

  it('列订阅默认不含已取消的，includeCancelled 时包含', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const acc = (await a.post('/api/accounts', { name: '卡', type: 'credit', currency: 'CNY' })).data.data;
    const sub = (await a.post('/api/subscriptions', { name: '旧会员', amount: 1000, currency: 'CNY', accountId: acc.id, startDate: '2026-12-10', cycle: { unit: 'month', every: 1 } })).data.data;
    expect((await a.post(`/api/subscriptions/${sub.id}/status`, { status: 'cancelled', version: sub.version })).status).toBe(200);
    const { token } = await newToken(a);
    expect((await callTool(token, 'list_subscriptions')).items).toEqual([]);
    const all = await callTool(token, 'list_subscriptions', { includeCancelled: true });
    expect(all.items.map((x: { name: string; status: string }) => [x.name, x.status])).toEqual([['旧会员', 'cancelled']]);
  });

  it('请求体上限按上传上限的 base64 膨胀放大', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const send = (bytes: number) => mcp(token, 'tools/list', { pad: 'x'.repeat(bytes) });
    expect((await send(Math.floor(UPLOAD * 1.3))).status).not.toBe(413);
    expect((await send(UPLOAD * 2)).status).toBe(413);
  });
});

describe('AI 提交草稿', () => {
  const KEY = 'batch-key-0001';
  async function setup() {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const card = (await a.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    const usd = (await a.post('/api/accounts', { name: '美元卡', type: 'credit', currency: 'USD' })).data.data;
    const { token } = await newToken(a, 'Claude Code', 'submit');
    return { admin, a, card, usd, token };
  }
  const item = (accountId: string, x: Record<string, unknown> = {}) => ({ kind: 'expense', date: '2026-12-04', amount: 12.5, accountId, merchantName: '面包房', ...x });
  const pending = async (c: Client) => (await c.get('/api/drafts')).data.items as any[];

  it('提交档、确认档能看到提交工具；只读档看不到，强行调用被拒绝且不产生草稿', async () => {
    const { a, card } = await setup();
    for (const scope of ['submit', 'confirm']) {
      const { token } = await newToken(a, scope, scope);
      const names = ((await mcp(token, 'tools/list')).body.result.tools as { name: string }[]).map((x) => x.name);
      for (const n of [...QUERY_TOOLS, ...SUBMIT_TOOLS]) expect(names).toContain(n);
    }
    const { token: ro } = await newToken(a, 'ro', 'read');
    const names = ((await mcp(ro, 'tools/list')).body.result.tools as { name: string }[]).map((x) => x.name);
    for (const n of SUBMIT_TOOLS) expect(names).not.toContain(n);
    const r = await mcp(ro, 'tools/call', { name: 'submit_transaction_drafts', arguments: { idempotencyKey: KEY, sourceNote: '截图', items: [item(card.id)] } });
    expect(r.body?.error ?? r.body?.result?.isError).toBeTruthy();
    expect(await pending(a)).toEqual([]);
  });

  it('一次提交多条交易草稿：同一批次，来源为 AI，带令牌名与来源说明；不直接写账本', async () => {
    const { a, card, usd, token } = await setup();
    const r = await callTool(token, 'submit_transaction_drafts', {
      idempotencyKey: KEY, sourceNote: '招行信用卡 12 月账单截图',
      items: [item(card.id), item(usd.id, { merchantName: 'GitHub', amount: 4, date: '2026-12-03', time: '09:30' })],
    });
    expect(typeof r.batchId).toBe('string');
    expect(r.draftIds).toHaveLength(2);
    const ds = await pending(a);
    expect(ds.map((d) => d.id).sort()).toEqual([...r.draftIds].sort());
    for (const d of ds) expect(d).toMatchObject({ kind: 'transaction', source: 'ai', batchId: r.batchId, tokenName: 'Claude Code', sourceNote: '招行信用卡 12 月账单截图', status: 'pending' });
    const bread = ds.find((d) => d.payload.merchantName === '面包房');
    expect(bread.payload).toMatchObject({ amount: 1250, currency: 'CNY', accountId: card.id, date: '2026-12-04' });
    // 未写币种时用账户币种
    const gh = ds.find((d) => d.payload.merchantName === 'GitHub');
    expect(gh.payload).toMatchObject({ amount: 400, currency: 'USD', time: '09:30' });
    // 外部来源不能绕过草稿箱
    expect((await a.get('/api/transactions')).data.items).toEqual([]);
    expect((await callTool(token, 'list_transactions')).items).toEqual([]);
  });

  it('超过 50 条整次拒绝；空列表也拒绝', async () => {
    const { a, card, token } = await setup();
    const text = await callToolError(token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: '账单', items: Array.from({ length: 51 }, () => item(card.id)) });
    expect(text).toContain('50');
    expect(await callToolError(token, 'submit_transaction_drafts', { idempotencyKey: 'another-key-1', sourceNote: '账单', items: [] })).toMatch(/[一-龥]/);
    expect(await pending(a)).toEqual([]);
    // 正好 50 条可以
    expect((await callTool(token, 'submit_transaction_drafts', { idempotencyKey: 'fifty-items', sourceNote: '账单', items: Array.from({ length: 50 }, () => item(card.id)) })).draftIds).toHaveLength(50);
  });

  it('参数非法时整次拒绝并返回指明第几条的可读错误', async () => {
    const { admin, a, card, token } = await setup();
    const b = await userVia(admin, 'bob');
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    const call = (items: unknown[]) => callToolError(token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: '账单', items });
    const noAcc = await call([item(card.id), item(bobAcc.id)]);
    expect(noAcc).toContain('第 2 条');
    expect(noAcc).toContain('来源');
    expect(await call([item(card.id, { amount: -3 })])).toMatch(/第 1 条.*金额/);
    expect(await call([item(card.id, { amount: 1.234 })])).toMatch(/第 1 条.*金额/);
    expect(await call([item(card.id, { amount: '12' })])).toMatch(/第 1 条.*amount/);
    expect(await call([item(card.id, { date: '2026-02-30' })])).toMatch(/第 1 条.*YYYY-MM-DD/);
    expect(await call([item(card.id, { kind: 'gift' })])).toMatch(/第 1 条.*kind/);
    expect(await call([item(card.id, { merchant: '错名' })])).toMatch(/第 1 条.*merchant/);
    // 只收支出、收入、退款：转账、余额调整逐条拒绝并说明原因
    expect(await call([item(card.id), item(card.id, { kind: 'transfer' })])).toMatch(/第 2 条.*不再记转账和余额调整.*expense.*income.*refund/);
    expect(await call([item(card.id, { kind: 'adjustment' })])).toMatch(/第 1 条.*不再记转账和余额调整/);
    // 多条不合法：整次不提交，每一条坏的都报出序号和原因
    const many = await call([item(card.id, { kind: 'transfer' }), item(card.id), item(card.id, { kind: 'adjustment' }), item(card.id, { amount: -3 })]);
    expect(many).toMatch(/第 1 条.*不再记转账和余额调整/);
    expect(many).toMatch(/第 3 条.*不再记转账和余额调整/);
    expect(many).toMatch(/第 4 条.*金额/);
    expect(many).not.toMatch(/第 2 条/);
    // 参数类型错与类型不收混在一批：两条都报出，一条不写
    const mixed = await call([item(card.id, { kind: 'transfer' }), item(card.id, { amount: '12' })]);
    expect(mixed).toMatch(/第 1 条.*不再记转账和余额调整/);
    expect(mixed).toMatch(/第 2 条.*amount/);
    expect(await call([item(card.id, { toAccountId: card.id })])).toMatch(/第 1 条.*toAccountId/);
    expect(await call([item(card.id, { categoryId: 'nope' })])).toMatch(/第 1 条/);
    const old = (await a.post('/api/accounts', { name: '旧储蓄卡', type: 'debit', currency: 'CNY' })).data.data;
    expect((await a.post(`/api/accounts/${old.id}/archive`)).status).toBe(200);
    expect(await call([item(old.id)])).toMatch(/第 1 条.*旧储蓄卡.*已归档/);
    expect(await pending(a)).toEqual([]);
  });

  it('幂等键：同键同内容返回首次结果且草稿数不变；同键不同内容报错；键必填且 8–128 字符；按账本区分', async () => {
    const { admin, a, card, token } = await setup();
    const args = { idempotencyKey: KEY, sourceNote: '账单截图', items: [item(card.id), item(card.id, { merchantName: '咖啡店', amount: 30 })] };
    const first = await callTool(token, 'submit_transaction_drafts', args);
    const again = await callTool(token, 'submit_transaction_drafts', args);
    expect(again).toEqual(first);
    expect(await pending(a)).toHaveLength(2);
    // 首次结果不随之后的处理而变
    await a.post(`/api/drafts/${first.draftIds[0]}/discard`);
    expect(await callTool(token, 'submit_transaction_drafts', args)).toEqual(first);

    expect(await callToolError(token, 'submit_transaction_drafts', { ...args, items: [item(card.id)] })).toContain('幂等键已用于不同内容');
    expect(await callToolError(token, 'submit_transaction_drafts', { ...args, sourceNote: '别的说明' })).toContain('幂等键已用于不同内容');
    const sub = { idempotencyKey: KEY, sourceNote: '邮件', name: 'Netflix', amount: 68, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-10' };
    expect(await callToolError(token, 'submit_subscription_draft', sub)).toContain('幂等键已用于不同内容');
    expect(await pending(a)).toHaveLength(1);

    for (const idempotencyKey of [undefined, 'short-7', 'k'.repeat(129)]) {
      expect(await callToolError(token, 'submit_transaction_drafts', { ...args, idempotencyKey })).toContain('幂等键');
    }
    expect((await callTool(token, 'submit_transaction_drafts', { ...args, idempotencyKey: 'k'.repeat(128) })).draftIds).toHaveLength(2);
    expect((await callTool(token, 'submit_transaction_drafts', { ...args, idempotencyKey: 'exactly8' })).draftIds).toHaveLength(2);

    // 另一个账本可以用同一个键
    const b = await userVia(admin, 'bob');
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    const { token: bobToken } = await newToken(b, 'bob', 'submit');
    expect((await callTool(bobToken, 'submit_transaction_drafts', { ...args, items: [item(bobAcc.id)] })).draftIds).toHaveLength(1);
  });

  it('订阅图标不能经 MCP 写入：提交订阅草稿带 icon 被拒，提议修改订阅只改 icon 视为没有要改的内容（工单 12-11 #02）', async () => {
    const { a, card, token } = await setup();
    const sub = { idempotencyKey: 'icon-key-001', sourceNote: '邮件', name: 'Netflix', amount: 68, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-10' };
    expect(await callToolError(token, 'submit_subscription_draft', { ...sub, icon: 'javascript:alert(1)' })).toContain('icon');
    expect(await pending(a)).toEqual([]);
    const subId = (await a.post('/api/subscriptions', { name: 'Netflix', amount: 6800, currency: 'CNY', accountId: card.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-10', icon: 'netflix' })).data.data.id;
    expect(await callToolError(token, 'propose_modify', { idempotencyKey: 'icon-key-002', sourceNote: '邮件', targetType: 'subscription', targetId: subId, changes: { icon: 'url:http://example.com/a.png' } })).toContain('changes');
    expect((await a.get(`/api/subscriptions/${subId}`)).data.icon).toBe('netflix');
  });

  it('来源说明必填且不超过 200 字符', async () => {
    const { a, card, token } = await setup();
    const base = { idempotencyKey: KEY, items: [item(card.id)] };
    expect(await callToolError(token, 'submit_transaction_drafts', base)).toContain('来源说明');
    expect(await callToolError(token, 'submit_transaction_drafts', { ...base, sourceNote: '  ' })).toContain('来源说明');
    expect(await callToolError(token, 'submit_transaction_drafts', { ...base, sourceNote: '字'.repeat(201) })).toContain('200');
    expect(await pending(a)).toEqual([]);
    expect((await callTool(token, 'submit_transaction_drafts', { ...base, sourceNote: '字'.repeat(200) })).draftIds).toHaveLength(1);
  });

  it('令牌名称是快照：令牌吊销后草稿箱仍显示提交时的名称', async () => {
    const { a, card, token } = await setup();
    await callTool(token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: '截图', items: [item(card.id)] });
    const id = (await a.get('/api/mcp-tokens')).data.items.find((x: { name: string }) => x.name === 'Claude Code').id;
    expect((await a.del(`/api/mcp-tokens/${id}`)).status).toBe(200);
    expect((await pending(a))[0]).toMatchObject({ source: 'ai', tokenName: 'Claude Code', sourceNote: '截图' });
  });

  it('提交订阅草稿：可设到期自动记一笔与提前提醒天数，确认后成为正式订阅；删除的核对字段不再接受，参数非法返回可读错误', async () => {
    const { a, card, token } = await setup();
    const args = { idempotencyKey: KEY, sourceNote: '订阅确认邮件', name: 'Netflix', amount: 68, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-10', autoPost: false, remindDays: 7 };
    expect(await callToolError(token, 'submit_subscription_draft', { ...args, amount: 0 })).toContain('金额');
    expect(await callToolError(token, 'submit_subscription_draft', { ...args, cycleUnit: 'fortnight' })).toContain('cycleUnit');
    expect(await callToolError(token, 'submit_subscription_draft', { ...args, accountId: 'nope' })).toContain('来源');
    expect(await callToolError(token, 'submit_subscription_draft', { ...args, autoPost: 'yes' })).toMatch(/autoPost.*true 或 false/);
    expect(await callToolError(token, 'submit_subscription_draft', { ...args, remindDays: -1 })).toContain('提前几天提醒');
    for (const k of ['keywords', 'tolerancePct', 'earlyDays', 'lateDays', 'graceDays']) {
      expect(await callToolError(token, 'submit_subscription_draft', { ...args, [k]: k === 'keywords' ? ['Netflix'] : 3 })).toContain(k);
    }
    const r = await callTool(token, 'submit_subscription_draft', args);
    expect(r.draftIds).toHaveLength(1);
    const [d] = await pending(a);
    expect(d).toMatchObject({ id: r.draftIds[0], kind: 'subscription', source: 'ai', batchId: r.batchId, tokenName: 'Claude Code', sourceNote: '订阅确认邮件' });
    expect(d.payload).toMatchObject({ name: 'Netflix', amount: 6800, currency: 'CNY', cycle: { unit: 'month', every: 1 }, startDate: '2026-12-10', autoPost: false, remindDays: 7 });
    expect((await a.get('/api/subscriptions')).data.items).toEqual([]);
    expect((await a.post(`/api/drafts/${d.id}/confirm`, {})).data.ok).toBe(true);
    const subs = (await a.get('/api/subscriptions')).data.items;
    expect(subs.map((s: { name: string; amount: number; autoPost: boolean; remindDays: number }) => [s.name, s.amount, s.autoPost, s.remindDays])).toEqual([['Netflix', 6800, false, 7]]);
  });
  it('提交订阅草稿不写这两项时：到期自动记一笔打开、提前 3 天提醒', async () => {
    const { a, card, token } = await setup();
    await callTool(token, 'submit_subscription_draft', { idempotencyKey: KEY, sourceNote: '邮件', name: 'Spotify', amount: 15, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-20' });
    const [d] = await pending(a);
    expect((await a.post(`/api/drafts/${d.id}/confirm`, {})).data.ok).toBe(true);
    expect((await a.get('/api/subscriptions')).data.items[0]).toMatchObject({ name: 'Spotify', autoPost: true, remindDays: 3 });
  });

  it('查询 AI 草稿状态：待处理 / 已确认 / 已丢弃，三档可见，只看自己账本', async () => {
    const { admin, a, card, token } = await setup();
    const r = await callTool(token, 'submit_transaction_drafts', {
      idempotencyKey: KEY, sourceNote: '截图', items: [item(card.id, { categoryId: (await a.get('/api/categories')).data.items.find((c: { kind: string; parentId: string | null }) => c.kind === 'expense' && c.parentId).id }), item(card.id, { merchantName: '咖啡店' }), item(card.id, { merchantName: '书店' })],
    });
    const [d1, d2] = r.draftIds as string[];
    expect((await a.post(`/api/drafts/${d1}/confirm`, {})).data.ok).toBe(true);
    await a.post(`/api/drafts/${d2}/discard`);
    const b = await userVia(admin, 'bob');
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    await callTool((await newToken(b, 'bob', 'submit')).token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: 'bob', items: [item(bobAcc.id)] });

    for (const scope of ['read', 'submit', 'confirm']) {
      const { token: t } = await newToken(a, `q-${scope}`, scope);
      const all = await callTool(t, 'list_ai_drafts');
      expect(all.items).toHaveLength(3);
      const st = Object.fromEntries(all.items.map((x: { id: string; status: string }) => [x.id, x.status]));
      expect(st).toEqual({ [d1]: 'confirmed', [d2]: 'discarded', [r.draftIds[2]]: 'pending' });
      for (const x of all.items) expect(x).toMatchObject({ batchId: r.batchId, kind: 'transaction', tokenName: 'Claude Code', sourceNote: '截图' });
      expect(all.items.find((x: { id: string }) => x.id === d1).resultId).toEqual(expect.any(String));
    }
    expect((await callTool(token, 'list_ai_drafts', { status: 'pending' })).items.map((x: { id: string }) => x.id)).toEqual([r.draftIds[2]]);
    expect((await callTool(token, 'list_ai_drafts', { batchId: 'nope' })).items).toEqual([]);
    expect(await callToolError(token, 'list_ai_drafts', { status: 'done' })).toContain('status');
    expect(await callToolError(token, 'list_ai_drafts', { state: 'pending' })).toContain('state');
  });

  it('网页按批次确认、丢弃：只处理这一批，确认只收无问题的交易草稿', async () => {
    const { a, card, token } = await setup();
    const cat = (await a.get('/api/categories')).data.items.find((c: { kind: string; parentId: string | null }) => c.kind === 'expense' && c.parentId).id;
    const b1 = await callTool(token, 'submit_transaction_drafts', { idempotencyKey: 'batch-one-01', sourceNote: '一批', items: [item(card.id, { categoryId: cat }), item(card.id, { merchantName: '咖啡店', categoryId: cat, amount: 30 }), item(card.id, { merchantName: '未知店' })] });
    const b2 = await callTool(token, 'submit_transaction_drafts', { idempotencyKey: 'batch-two-02', sourceNote: '二批', items: [item(card.id, { merchantName: '书店', categoryId: cat }), item(card.id, { merchantName: '花店', categoryId: cat })] });
    // 筛选后只看得到一部分时，草稿仍带整批的待处理与可直接确认条数，界面按整批显示
    const problems = (await a.get('/api/drafts?filter=problems')).data.items as any[];
    expect(problems.map((d) => d.id)).toEqual([b1.draftIds[2]]);
    expect(problems[0]).toMatchObject({ batchPending: 3, batchClean: 2 });
    expect((await pending(a)).find((d) => d.id === b2.draftIds[0])).toMatchObject({ batchPending: 2, batchClean: 2 });
    const ok = await a.post(`/api/drafts/batches/${b1.batchId}/confirm`);
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ ok: true, data: { confirmed: 2, left: 1 } });
    expect((await a.get('/api/transactions')).data.items).toHaveLength(2);
    expect((await pending(a)).map((d) => d.id).sort()).toEqual([b1.draftIds[2], ...b2.draftIds].sort());
    expect((await pending(a)).find((d) => d.id === b1.draftIds[2])).toMatchObject({ batchPending: 1, batchClean: 0 });

    const gone = await a.post(`/api/drafts/batches/${b2.batchId}/discard`);
    expect(gone.status).toBe(200);
    expect(gone.data.ok).toBe(true);
    expect((await pending(a)).map((d) => d.id)).toEqual([b1.draftIds[2]]);
    // 批次里没有可确认的草稿时说明原因
    expect((await a.post(`/api/drafts/batches/${b1.batchId}/confirm`)).status).toBe(422);
    expect((await a.post('/api/drafts/batches/nope/discard')).status).toBe(404);
  });

  it('导出再恢复后，AI 草稿仍归同一批次，令牌名与来源说明保留', async () => {
    const { admin, a, card, token } = await setup();
    await callTool(token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: '截图', items: [item(card.id), item(card.id, { merchantName: '咖啡店' })] });
    const dump = (await a.get('/api/export/json')).data;
    const b = await userVia(admin, 'bob');
    expect((await b.post('/api/export/restore', dump)).status).toBe(200);
    const ds = await pending(b);
    expect(ds).toHaveLength(2);
    expect(ds[0].batchId).toEqual(expect.any(String));
    expect(ds[1].batchId).toBe(ds[0].batchId);
    expect(ds[0]).toMatchObject({ tokenName: 'Claude Code', sourceNote: '截图' });
  });
});

describe('AI 修改 / 删除提议', () => {
  const KEY = 'proposal-key-01';
  async function setup() {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const card = (await a.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    const cash = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const cats = (await a.get('/api/categories')).data.items as { id: string; kind: string; parentId: string | null }[];
    const [food, other] = cats.filter((c) => c.kind === 'expense' && c.parentId).map((c) => c.id);
    const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 3200, accountId: card.id, date: '2026-12-03', merchantName: '咖啡店', categoryId: food })).data.data;
    const sub = (await a.post('/api/subscriptions', { name: 'Netflix', amount: 6800, currency: 'CNY', accountId: card.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-10', categoryId: other })).data.data;
    const { token } = await newToken(a, 'Claude Code', 'submit');
    return { admin, a, card, cash, food, other, tx, sub, token };
  }
  const pending = async (c: Client) => (await c.get('/api/drafts')).data.items as any[];

  it('提议修改交易：进草稿箱，带前后对比、令牌名、来源说明与批次；账本不变；网页确认后按提议修改', async () => {
    const { a, cash, other, tx, token } = await setup();
    const r = await callTool(token, 'propose_modify', {
      idempotencyKey: KEY, sourceNote: '招行 12 月账单截图', targetType: 'transaction', targetId: tx.id,
      changes: { amount: 35, accountId: cash.id, categoryId: other, note: '和同事' }, reason: '账单上是 35 元',
    });
    expect(typeof r.batchId).toBe('string');
    expect(r.draftIds).toHaveLength(1);
    // 提议有自己的说法：不是「入账」，而是用户在网页上确认后才生效
    expect(r.message).toBe('已提交修改提议到草稿箱，等用户在网页上确认后才会生效');
    expect(await pending(a)).toHaveLength(1);
    const [d] = await pending(a);
    expect(d).toMatchObject({ id: r.draftIds[0], kind: 'modify', source: 'ai', batchId: r.batchId, tokenName: 'Claude Code', sourceNote: '招行 12 月账单截图', status: 'pending' });
    expect(d.payload).toMatchObject({
      targetId: tx.id, targetType: 'transaction', reason: '账单上是 35 元',
      before: { amount: 3200, accountId: tx.accountId, categoryId: tx.categoryId, note: '' },
      after: { amount: 3500, accountId: cash.id, categoryId: other, note: '和同事' },
    });
    expect(d.target).toMatchObject({ id: tx.id, merchantName: '咖啡店' });
    expect(d.title).toContain('咖啡店');
    // 不直接改账本
    expect((await a.get(`/api/transactions/${tx.id}`)).data).toMatchObject({ amount: 3200, version: 1 });

    const ok = await a.post(`/api/drafts/${d.id}/confirm`, {});
    expect(ok.status).toBe(200);
    expect(ok.data.ok).toBe(true);
    expect((await a.get(`/api/transactions/${tx.id}`)).data).toMatchObject({ amount: 3500, accountId: cash.id, categoryId: other, note: '和同事', version: 2 });
    const st = (await callTool(token, 'list_ai_drafts')).items;
    expect(st).toEqual([expect.objectContaining({ id: d.id, kind: 'modify', status: 'confirmed', resultId: tx.id, batchId: r.batchId })]);
  });

  it('提议删除交易：进草稿箱显示原内容；账本不变；网页确认后删除', async () => {
    const { a, tx, token } = await setup();
    const r = await callTool(token, 'propose_delete', { idempotencyKey: KEY, sourceNote: '对账发现重复', targetType: 'transaction', targetId: tx.id, reason: '同一笔记了两次' });
    expect(r.message).toBe('已提交删除提议到草稿箱，等用户在网页上确认后才会删除');
    expect(await pending(a)).toHaveLength(1);
    const [d] = await pending(a);
    expect(d).toMatchObject({ id: r.draftIds[0], kind: 'delete', source: 'ai', batchId: r.batchId, tokenName: 'Claude Code', sourceNote: '对账发现重复' });
    expect(d.payload).toMatchObject({ targetId: tx.id, reason: '同一笔记了两次', before: { amount: 3200, merchantName: '咖啡店', date: '2026-12-03' } });
    expect((await a.get(`/api/transactions/${tx.id}`)).status).toBe(200);
    expect((await a.post(`/api/drafts/${d.id}/confirm`, {})).data.ok).toBe(true);
    expect((await a.get(`/api/transactions/${tx.id}`)).status).toBe(404);
  });

  it('目标不存在、属于别的账本、订阅不能删、修改内容非法时返回可读错误且不产生草稿', async () => {
    const { admin, a, sub, tx, token } = await setup();
    const b = await userVia(admin, 'bob');
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    const bobCat = (await b.get('/api/categories')).data.items.find((c: { kind: string; parentId: string | null }) => c.kind === 'expense' && c.parentId).id;
    const bobTx = (await b.post('/api/transactions', { kind: 'expense', amount: 100, accountId: bobAcc.id, date: '2026-12-03', merchantName: '书店', categoryId: bobCat })).data.data;
    const bobSub = (await b.post('/api/subscriptions', { name: 'Spotify', amount: 1500, currency: 'CNY', accountId: bobAcc.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-10' })).data.data;
    const base = { idempotencyKey: KEY, sourceNote: '截图' };
    const modify = (x: Record<string, unknown>) => callToolError(token, 'propose_modify', { ...base, targetType: 'transaction', targetId: tx.id, changes: { note: '午饭' }, ...x });
    const del = (x: Record<string, unknown>) => callToolError(token, 'propose_delete', { ...base, targetType: 'transaction', targetId: tx.id, ...x });

    expect(await modify({ targetId: 'nope' })).toMatch(/交易不存在.*targetId/);
    expect(await modify({ targetId: bobTx.id })).toMatch(/交易不存在/);
    expect(await modify({ targetType: 'subscription', targetId: bobSub.id, changes: { name: 'x' } })).toMatch(/订阅不存在.*targetId/);
    expect(await del({ targetId: bobTx.id })).toMatch(/交易不存在/);
    expect(await del({ targetId: 'nope' })).toMatch(/交易不存在/);
    // 订阅不能经 AI 删除，提示改为提议修改或请用户在网页处理
    const subDel = await del({ targetType: 'subscription', targetId: sub.id });
    expect(subDel).toContain('订阅不能经 AI 删除');
    expect(subDel).toContain('propose_modify');
    expect(await del({ targetType: 'account' })).toContain('targetType');
    expect(await del({ targetId: undefined })).toContain('targetId');

    expect(await modify({ changes: {} })).toContain('changes');
    expect(await modify({ changes: undefined })).toContain('changes');
    expect(await modify({ changes: 'note' })).toContain('changes');
    expect(await modify({ changes: { time: '09:00' } })).toMatch(/changes\.time/);
    expect(await modify({ changes: { amount: '35' } })).toMatch(/changes\.amount.*数字/);
    expect(await modify({ changes: { amount: -1 } })).toContain('金额');
    expect(await modify({ changes: { amount: 1.234 } })).toContain('金额');
    expect(await modify({ changes: { date: '2026-02-30' } })).toContain('YYYY-MM-DD');
    expect(await modify({ changes: { accountId: bobAcc.id } })).toContain('来源');
    expect(await modify({ changes: { categoryId: 'nope' } })).toMatch(/[一-龥]/);
    expect(await modify({ changes: { merchantName: '  ' } })).toContain('merchantName');
    expect(await modify({ changes: { amount: 32 } })).toContain('相同');
    const old = (await a.post('/api/accounts', { name: '旧储蓄卡', type: 'debit', currency: 'CNY' })).data.data;
    expect((await a.post(`/api/accounts/${old.id}/archive`)).status).toBe(200);
    expect(await modify({ changes: { accountId: old.id } })).toMatch(/旧储蓄卡.*已归档/);
    // 订阅可提议修改的字段另有一套
    expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { merchantName: 'x' } })).toMatch(/changes\.merchantName/);
    expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { cycleUnit: 'fortnight' } })).toContain('cycleUnit');
    expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { name: ' ' } })).toMatch(/[一-龥]/);
    expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { autoPost: 'no' } })).toMatch(/changes\.autoPost.*true 或 false/);
    expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { remindDays: 1.5 } })).toContain('提前几天提醒');
    for (const k of ['keywords', 'tolerancePct', 'graceDays']) expect(await modify({ targetType: 'subscription', targetId: sub.id, changes: { [k]: 1 } })).toContain(`changes.${k}`);
    expect(await pending(a)).toEqual([]);
  });

  it('遵守幂等键与来源说明：同键同内容返回首次结果，同键不同内容报错，与提交工具共用同一套键', async () => {
    const { a, card, tx, token } = await setup();
    const args = { idempotencyKey: KEY, sourceNote: '截图', targetType: 'transaction', targetId: tx.id, changes: { note: '午饭' } };
    const first = await callTool(token, 'propose_modify', args);
    expect(await callTool(token, 'propose_modify', args)).toEqual(first);
    expect(await pending(a)).toHaveLength(1);
    expect(await callToolError(token, 'propose_modify', { ...args, changes: { note: '晚饭' } })).toContain('幂等键已用于不同内容');
    expect(await callToolError(token, 'propose_delete', { idempotencyKey: KEY, sourceNote: '截图', targetType: 'transaction', targetId: tx.id })).toContain('幂等键已用于不同内容');
    expect(await callToolError(token, 'submit_transaction_drafts', { idempotencyKey: KEY, sourceNote: '截图', items: [{ kind: 'expense', date: '2026-12-04', amount: 1, accountId: card.id, merchantName: 'x' }] })).toContain('幂等键已用于不同内容');
    const del = { idempotencyKey: 'delete-key-01', sourceNote: '重复', targetType: 'transaction', targetId: tx.id };
    const d1 = await callTool(token, 'propose_delete', del);
    expect(await callTool(token, 'propose_delete', del)).toEqual(d1);
    expect(await pending(a)).toHaveLength(2);
    for (const idempotencyKey of [undefined, 'short-7']) expect(await callToolError(token, 'propose_delete', { ...del, idempotencyKey })).toContain('幂等键');
    expect(await callToolError(token, 'propose_modify', { ...args, idempotencyKey: 'another-key', sourceNote: undefined })).toContain('来源说明');
    expect(await callToolError(token, 'propose_delete', { ...del, idempotencyKey: 'another-key', sourceNote: '字'.repeat(201) })).toContain('200');
    expect(await pending(a)).toHaveLength(2);
  });

  it('AI 提议的交易在提议后被改过：确认被拒并标为冲突，重新生成对比后可确认', async () => {
    const { a, tx, token } = await setup();
    await callTool(token, 'propose_modify', { idempotencyKey: KEY, sourceNote: '截图', targetType: 'transaction', targetId: tx.id, changes: { amount: 35, note: '午饭' } });
    // 用户在网页上先改了原交易
    expect((await a.put(`/api/transactions/${tx.id}`, { changes: { note: '自己改的' }, version: 1 })).data.ok).toBe(true);
    expect(await pending(a)).toHaveLength(1);
    const [d] = await pending(a);
    const no = await a.post(`/api/drafts/${d.id}/confirm`, {});
    expect(no.status).toBe(409);
    expect(no.data.ok).toBe(false);
    expect(no.data.message).toContain('第 1 版 → 第 2 版');
    const [flagged] = await pending(a);
    expect(flagged.flags.conflict).toEqual({ currentVersion: 2 });
    expect(flagged.blockers.map((x: { code: string }) => x.code)).toContain('conflict');
    expect((await a.get(`/api/transactions/${tx.id}`)).data).toMatchObject({ amount: 3200, note: '自己改的', version: 2 });

    expect((await a.post(`/api/drafts/${d.id}/refresh`)).data.ok).toBe(true);
    const [fresh] = await pending(a);
    expect(fresh.flags.conflict).toBeUndefined();
    expect(fresh.payload).toMatchObject({ targetVersion: 2, before: { amount: 3200, note: '自己改的' }, after: { amount: 3500, note: '午饭' } });
    expect((await a.post(`/api/drafts/${d.id}/confirm`, {})).data.ok).toBe(true);
    expect((await a.get(`/api/transactions/${tx.id}`)).data).toMatchObject({ amount: 3500, note: '午饭', version: 3 });
  });

  it('AI 提议的删除在原交易被改过后确认被拒并标冲突；原交易已被删除时只能丢弃', async () => {
    const { a, tx, token } = await setup();
    await callTool(token, 'propose_delete', { idempotencyKey: KEY, sourceNote: '重复', targetType: 'transaction', targetId: tx.id });
    expect((await a.put(`/api/transactions/${tx.id}`, { changes: { note: '改过' }, version: 1 })).data.ok).toBe(true);
    expect(await pending(a)).toHaveLength(1);
    const [d] = await pending(a);
    expect((await a.post(`/api/drafts/${d.id}/confirm`, {})).status).toBe(409);
    expect((await a.get(`/api/transactions/${tx.id}`)).status).toBe(200);
    expect((await a.del(`/api/transactions/${tx.id}?version=2`)).status).toBe(200);
    const gone = await a.post(`/api/drafts/${d.id}/confirm`, {});
    expect(gone.status).toBe(409);
    expect((await pending(a))[0].flags.conflict).toEqual({ deleted: true });
  });

  it('提议修改订阅：前后对比、确认后按 P1 修改订阅；订阅在提议后被改过时确认被拒、标冲突，重新生成对比后可确认', async () => {
    const { a, cash, sub, token } = await setup();
    const r = await callTool(token, 'propose_modify', {
      idempotencyKey: KEY, sourceNote: 'Netflix 涨价邮件', targetType: 'subscription', targetId: sub.id,
      changes: { amount: 78, accountId: cash.id, cycleUnit: 'year', cycleEvery: 1, name: 'Netflix 高级', autoPost: false, remindDays: 7 }, reason: '12 月起涨价',
    });
    expect(r.message).toBe('已提交修改提议到草稿箱，等用户在网页上确认后才会生效');
    expect(await pending(a)).toHaveLength(1);
    const [d] = await pending(a);
    expect(d).toMatchObject({ id: r.draftIds[0], kind: 'modify', source: 'ai', batchId: r.batchId, tokenName: 'Claude Code', sourceNote: 'Netflix 涨价邮件' });
    expect(d.payload).toMatchObject({
      targetType: 'subscription', targetId: sub.id, targetVersion: 1,
      before: { amount: 6800, accountId: sub.accountId, cycleUnit: 'month', cycleEvery: 1, name: 'Netflix' },
      after: { amount: 7800, accountId: cash.id, cycleUnit: 'year', cycleEvery: 1, name: 'Netflix 高级', autoPost: false, remindDays: 7 },
    });
    expect(d.targetSubscription).toMatchObject({ id: sub.id, name: 'Netflix', amount: 6800, currency: 'CNY' });
    expect(d.title).toContain('Netflix');
    expect((await a.get(`/api/subscriptions/${sub.id}`)).data).toMatchObject({ amount: 6800, version: 1 });

    // 用户在网页上先改了订阅
    expect((await a.put(`/api/subscriptions/${sub.id}`, { changes: { note: '家庭共享' }, version: 1 })).data.ok).toBe(true);
    const no = await a.post(`/api/drafts/${d.id}/confirm`, {});
    expect(no.status).toBe(409);
    expect(no.data.message).toContain('第 1 版 → 第 2 版');
    expect((await pending(a))[0].flags.conflict).toEqual({ currentVersion: 2 });
    expect((await a.post(`/api/drafts/${d.id}/refresh`)).data.ok).toBe(true);
    const [fresh] = await pending(a);
    expect(fresh.flags.conflict).toBeUndefined();
    expect(fresh.payload.targetVersion).toBe(2);

    const ok = await a.post(`/api/drafts/${d.id}/confirm`, {});
    expect(ok.data.ok).toBe(true);
    const subs = (await a.get('/api/subscriptions')).data.items as any[];
    expect(subs.find((s) => s.id === sub.id)).toMatchObject({ name: 'Netflix 高级', amount: 7800, accountId: cash.id, cycleUnit: 'year', cycleEvery: 1, note: '家庭共享', autoPost: false, remindDays: 7, version: 3 });
    expect((await callTool(token, 'list_ai_drafts')).items[0]).toMatchObject({ id: d.id, status: 'confirmed', resultId: sub.id });
  });
});

describe('AI 附件', () => {
  // 按文件头识别类型：后面的填充字节无所谓
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
  const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(40, 3)]);
  const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(40, 4)]);
  const b64 = (b: Buffer) => b.toString('base64');
  let seq = 0;
  const upload = (token: string, draftId: string, data: Buffer, fileName = 'shot.png', idempotencyKey = `attach-key-${++seq}`) =>
    callTool(token, 'upload_attachment', { idempotencyKey, draftId, fileName, dataBase64: b64(data) });
  const uploadError = (token: string, draftId: string, data: Buffer, fileName = 'shot.png', idempotencyKey = `attach-key-${++seq}`) =>
    callToolError(token, 'upload_attachment', { idempotencyKey, draftId, fileName, dataBase64: b64(data) });
  async function download(c: Client | null, id: string) {
    const res = await app.request(`/api/attachments/${id}`, { headers: c?.cookie ? { cookie: c.cookie } : {} });
    return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition') ?? '', bytes: Buffer.from(await res.arrayBuffer()) };
  }
  const pending = async (c: Client) => (await c.get('/api/drafts')).data.items as any[];
  const attachmentsOf = async (c: Client, draftId: string) => ((await pending(c)).find((d) => d.id === draftId)?.attachments ?? null) as any[] | null;
  async function setup() {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const card = (await a.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    const cat = (await a.get('/api/categories')).data.items.find((c: { kind: string; parentId: string | null }) => c.kind === 'expense' && c.parentId).id as string;
    const { token } = await newToken(a, 'Claude Code', 'submit');
    // base 让不同批次的金额错开，免得已入账的同额交易把新草稿标成疑似重复
    const submit = async (key: string, n = 1, base = 10) => (await callTool(token, 'submit_transaction_drafts', {
      idempotencyKey: key, sourceNote: '账单截图', items: Array.from({ length: n }, (_, i) => ({ kind: 'expense', date: '2026-12-04', amount: base + i, accountId: card.id, merchantName: `面包房${i}`, categoryId: cat })),
    })) as { batchId: string; draftIds: string[] };
    return { admin, a, card, cat, token, submit };
  }

  it('向待处理草稿上传 PNG、JPEG、WebP、PDF：按内容识别类型，草稿箱里带附件信息，能下载原内容；不写账本', async () => {
    const { a, token, submit } = await setup();
    const { draftIds: [id] } = await submit('draft-key-01');
    const png = await upload(token, id, PNG, 'a.png');
    expect(png).toMatchObject({ attachmentId: expect.any(String), draftId: id, fileName: 'a.png', mimeType: 'image/png', size: PNG.length });
    expect(png.message).toMatch(/[一-龥]/);
    await upload(token, id, JPEG, 'photo.jpg');
    await upload(token, id, WEBP, 'b.webp');
    // 扩展名不算数：叫 .pdf 的 PNG 仍按 PNG 存
    await upload(token, id, PNG, 'scan.pdf');
    const pdf = await upload(token, id, PDF, '12 月账单.pdf');
    const list = await attachmentsOf(a, id);
    expect(list!.map((x) => [x.fileName, x.mimeType, x.size])).toEqual([
      ['a.png', 'image/png', PNG.length], ['photo.jpg', 'image/jpeg', JPEG.length], ['b.webp', 'image/webp', WEBP.length], ['scan.pdf', 'image/png', PNG.length], ['12 月账单.pdf', 'application/pdf', PDF.length],
    ]);
    const img = await download(a, png.attachmentId);
    expect(img.status).toBe(200);
    expect(img.type).toBe('image/png');
    expect(img.bytes.equals(PNG)).toBe(true);
    expect(img.disposition).toMatch(/^inline/);
    const doc = await download(a, pdf.attachmentId);
    expect(doc.status).toBe(200);
    expect(doc.type).toBe('application/pdf');
    expect(doc.bytes.equals(PDF)).toBe(true);
    expect(doc.disposition).toMatch(/^attachment/);
    expect(doc.disposition).toContain(encodeURIComponent('12 月账单.pdf'));
    // 图片也能按下载方式取
    expect((await app.request(`/api/attachments/${png.attachmentId}?download=1`, { headers: { cookie: a.cookie } })).headers.get('content-disposition')).toMatch(/^attachment/);
    expect((await a.get('/api/transactions')).data.items).toEqual([]);
  });

  it('修改提议、删除提议、订阅草稿也能挂附件', async () => {
    const { a, card, token } = await setup();
    const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 3200, accountId: card.id, date: '2026-12-03', merchantName: '咖啡店' })).data.data;
    const mod = await callTool(token, 'propose_modify', { idempotencyKey: 'modify-key-1', sourceNote: '截图', targetType: 'transaction', targetId: tx.id, changes: { amount: 35 } });
    const del = await callTool(token, 'propose_delete', { idempotencyKey: 'delete-key-1', sourceNote: '截图', targetType: 'transaction', targetId: tx.id });
    const sub = await callTool(token, 'submit_subscription_draft', { idempotencyKey: 'sub-key-0001', sourceNote: '邮件', name: 'Netflix', amount: 68, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-10' });
    for (const id of [mod.draftIds[0], del.draftIds[0], sub.draftIds[0]]) {
      await upload(token, id, PNG);
      expect(await attachmentsOf(a, id)).toEqual([expect.objectContaining({ mimeType: 'image/png', size: PNG.length })]);
    }
  });

  it('类型不符、超过上限、第 6 个、别人的草稿、已处理的草稿、参数不对：返回可读错误且不产生附件', async () => {
    const { admin, a, token, submit } = await setup();
    const { draftIds: [id, done, dropped] } = await submit('draft-key-02', 3);
    expect(await uploadError(token, id, Buffer.from('<html>not an image</html>'), 'fake.png')).toMatch(/PNG.*PDF/);
    expect(await uploadError(token, id, Buffer.from('GIF89a......'), 'anim.gif')).toMatch(/PNG.*PDF/);
    expect(await uploadError(token, id, Buffer.alloc(0), 'empty.png')).toMatch(/[一-龥]/);
    const big = Buffer.concat([PNG, Buffer.alloc(UPLOAD - PNG.length + 1)]);
    expect(await uploadError(token, id, big, 'big.png')).toContain('1 MB');
    // 恰好等于上限可以
    expect((await upload(token, id, Buffer.concat([PNG, Buffer.alloc(UPLOAD - PNG.length)]), 'max.png')).size).toBe(UPLOAD);
    for (let i = 0; i < 4; i++) await upload(token, id, PNG, `p${i}.png`);
    expect(await uploadError(token, id, PNG, 'six.png')).toContain('5');
    expect(await attachmentsOf(a, id)).toHaveLength(5);

    // 别人账本的草稿：与不存在一样
    const b = await userVia(admin, 'bob');
    const bobAcc = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    const { token: bobToken } = await newToken(b, 'bob', 'submit');
    const bobDraft = (await callTool(bobToken, 'submit_transaction_drafts', { idempotencyKey: 'bob-key-0001', sourceNote: '截图', items: [{ kind: 'expense', date: '2026-12-04', amount: 5, accountId: bobAcc.id, merchantName: '面馆' }] })).draftIds[0];
    expect(await uploadError(token, bobDraft, PNG)).toContain('草稿不存在');
    expect(await uploadError(token, 'no-such-draft', PNG)).toContain('草稿不存在');
    expect(await attachmentsOf(b, bobDraft)).toEqual([]);

    // 已处理的草稿
    expect((await a.post(`/api/drafts/${done}/confirm`, {})).data.ok).toBe(true);
    expect((await a.post(`/api/drafts/${dropped}/discard`)).data.ok).toBe(true);
    expect(await uploadError(token, done, PNG)).toContain('已经处理');
    expect(await uploadError(token, dropped, PNG)).toContain('已经处理');

    // 参数不对
    expect(await callToolError(token, 'upload_attachment', { idempotencyKey: 'param-key-01', draftId: id, fileName: 'x.png', dataBase64: '这不是 base64!!' })).toContain('base64');
    expect(await callToolError(token, 'upload_attachment', { idempotencyKey: 'param-key-02', draftId: id, dataBase64: b64(PNG) })).toContain('fileName');
    expect(await callToolError(token, 'upload_attachment', { idempotencyKey: 'param-key-03', draftId: id, fileName: 'x.png', dataBase64: b64(PNG), mime: 'image/png' })).toContain('mime');
    expect(await callToolError(token, 'upload_attachment', { idempotencyKey: 'param-key-04', draftId: 42, fileName: 'x.png', dataBase64: b64(PNG) })).toContain('draftId');
    expect(await attachmentsOf(a, id)).toHaveLength(5);
  });

  it('幂等键：同键同内容返回首次结果不重复；同键不同内容报错；键必填且 8–128 字符', async () => {
    const { a, token, submit } = await setup();
    const { draftIds: [id, other] } = await submit('draft-key-03', 2);
    const first = await upload(token, id, PNG, 'a.png', 'same-key-001');
    const again = await upload(token, id, PNG, 'a.png', 'same-key-001');
    expect(again.attachmentId).toBe(first.attachmentId);
    expect(await attachmentsOf(a, id)).toHaveLength(1);
    expect(await uploadError(token, id, JPEG, 'a.png', 'same-key-001')).toContain('幂等键已用于不同内容');
    expect(await uploadError(token, other, PNG, 'a.png', 'same-key-001')).toContain('幂等键已用于不同内容');
    expect(await uploadError(token, id, PNG, 'b.png', 'same-key-001')).toContain('幂等键已用于不同内容');
    expect(await uploadError(token, id, PNG, 'a.png', 'short')).toContain('幂等键');
    expect(await callToolError(token, 'upload_attachment', { draftId: id, fileName: 'x.png', dataBase64: b64(PNG) })).toContain('idempotencyKey');
    expect(await attachmentsOf(a, id)).toHaveLength(1);
    expect(await attachmentsOf(a, other)).toEqual([]);
  });

  it('丢弃草稿（单条或整批）后附件被删除，草稿行仍在、AI 能查到已丢弃', async () => {
    const { a, token, submit } = await setup();
    const one = await submit('draft-key-04');
    const att = await upload(token, one.draftIds[0], PNG);
    expect((await a.post(`/api/drafts/${one.draftIds[0]}/discard`)).data.ok).toBe(true);
    expect((await download(a, att.attachmentId)).status).toBe(404);
    expect((await callTool(token, 'list_ai_drafts')).items.find((d: { id: string }) => d.id === one.draftIds[0])).toMatchObject({ status: 'discarded' });

    const batch = await submit('draft-key-05', 2);
    const ids = [await upload(token, batch.draftIds[0], PNG), await upload(token, batch.draftIds[1], PDF, 'b.pdf')].map((x) => x.attachmentId);
    expect((await a.post(`/api/drafts/batches/${batch.batchId}/discard`)).data.ok).toBe(true);
    for (const x of ids) expect((await download(a, x)).status).toBe(404);
  });

  it('确认交易草稿（单条或整批）后附件转挂到生成的交易，可在交易详情查看下载；删除交易时附件一并删除', async () => {
    const { a, token, submit } = await setup();
    const one = await submit('draft-key-06');
    const att = await upload(token, one.draftIds[0], PDF, '小票.pdf');
    const ok = await a.post(`/api/drafts/${one.draftIds[0]}/confirm`, {});
    expect(ok.data.ok).toBe(true);
    const txId = ok.data.data.id as string;
    const list = await a.get(`/api/transactions/${txId}/attachments`);
    expect(list.status).toBe(200);
    expect(list.data.items).toEqual([expect.objectContaining({ id: att.attachmentId, fileName: '小票.pdf', mimeType: 'application/pdf', size: PDF.length })]);
    expect((await download(a, att.attachmentId)).bytes.equals(PDF)).toBe(true);

    const batch = await submit('draft-key-07', 2, 20);
    const [x, y] = [await upload(token, batch.draftIds[0], PNG), await upload(token, batch.draftIds[1], JPEG, 'b.jpg')];
    expect((await a.post(`/api/drafts/batches/${batch.batchId}/confirm`)).data.ok).toBe(true);
    const st = (await callTool(token, 'list_ai_drafts', { batchId: batch.batchId })).items as { id: string; resultId: string }[];
    for (const [d, file] of [[batch.draftIds[0], x], [batch.draftIds[1], y]] as const) {
      const resultId = st.find((s) => s.id === d)!.resultId;
      expect((await a.get(`/api/transactions/${resultId}/attachments`)).data.items.map((i: { id: string }) => i.id)).toEqual([file.attachmentId]);
    }

    const tx = (await a.get(`/api/transactions/${txId}`)).data;
    expect((await a.del(`/api/transactions/${txId}?version=${tx.version}`)).status).toBe(200);
    expect((await download(a, att.attachmentId)).status).toBe(404);
  });

  it('确认订阅草稿后附件在订阅详情；修改提议确认后挂到被修改的交易或订阅；删除提议确认后附件随记录删除', async () => {
    const { a, card, token } = await setup();
    const subDraft = await callTool(token, 'submit_subscription_draft', { idempotencyKey: 'sub-key-0002', sourceNote: '邮件', name: 'Netflix', amount: 68, accountId: card.id, cycleUnit: 'month', startDate: '2026-12-10' });
    const s1 = await upload(token, subDraft.draftIds[0], PNG, '订阅邮件.png');
    const subId = (await a.post(`/api/drafts/${subDraft.draftIds[0]}/confirm`, {})).data.data.id as string;
    expect((await a.get(`/api/subscriptions/${subId}`)).data.attachments).toEqual([expect.objectContaining({ id: s1.attachmentId, fileName: '订阅邮件.png', mimeType: 'image/png' })]);

    const subMod = await callTool(token, 'propose_modify', { idempotencyKey: 'sub-mod-key-1', sourceNote: '涨价邮件', targetType: 'subscription', targetId: subId, changes: { amount: 78 } });
    const s2 = await upload(token, subMod.draftIds[0], PDF, '涨价.pdf');
    expect((await a.post(`/api/drafts/${subMod.draftIds[0]}/confirm`, {})).data.ok).toBe(true);
    expect((await a.get(`/api/subscriptions/${subId}`)).data.attachments.map((x: { id: string }) => x.id)).toEqual([s1.attachmentId, s2.attachmentId]);

    const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 3200, accountId: card.id, date: '2026-12-03', merchantName: '咖啡店' })).data.data;
    const txMod = await callTool(token, 'propose_modify', { idempotencyKey: 'tx-mod-key-1', sourceNote: '截图', targetType: 'transaction', targetId: tx.id, changes: { amount: 35 } });
    const t1 = await upload(token, txMod.draftIds[0], JPEG, '小票.jpg');
    expect((await a.post(`/api/drafts/${txMod.draftIds[0]}/confirm`, {})).data.ok).toBe(true);
    expect((await a.get(`/api/transactions/${tx.id}/attachments`)).data.items.map((x: { id: string }) => x.id)).toEqual([t1.attachmentId]);

    const txDel = await callTool(token, 'propose_delete', { idempotencyKey: 'tx-del-key-1', sourceNote: '重复', targetType: 'transaction', targetId: tx.id });
    const t2 = await upload(token, txDel.draftIds[0], PNG, '重复.png');
    expect((await a.post(`/api/drafts/${txDel.draftIds[0]}/confirm`, {})).data.ok).toBe(true);
    expect((await download(a, t1.attachmentId)).status).toBe(404);
    expect((await download(a, t2.attachmentId)).status).toBe(404);
    // 订阅的附件不受影响
    expect((await download(a, s1.attachmentId)).status).toBe(200);
  });

  it('附件下载按用户隔离：别的用户与未登录都拿不到', async () => {
    const { admin, a, token, submit } = await setup();
    const one = await submit('draft-key-08');
    const att = await upload(token, one.draftIds[0], PNG);
    const txId = (await a.post(`/api/drafts/${one.draftIds[0]}/confirm`, {})).data.data.id as string;
    const b = await userVia(admin, 'bob');
    const stolen = await download(b, att.attachmentId);
    expect(stolen.status).toBe(404);
    expect(stolen.bytes.includes(PNG)).toBe(false);
    expect((await b.get(`/api/transactions/${txId}/attachments`)).status).toBe(404);
    expect((await download(null, att.attachmentId)).status).toBe(401);
    expect((await download(a, att.attachmentId)).status).toBe(200);
  });

  it('全量导出含附件（base64），恢复后附件仍可查看下载；内容与类型对不上的文件整份拒绝', async () => {
    const { admin, a, token, submit } = await setup();
    const [d1, d2] = (await submit('draft-key-09', 2)).draftIds;
    await upload(token, d1, PNG, '待确认.png');
    await upload(token, d2, PDF, '已入账.pdf');
    expect((await a.post(`/api/drafts/${d2}/confirm`, {})).data.ok).toBe(true);
    const dump = (await a.get('/api/export/json')).data;
    expect(dump.data.attachments.map((x: { fileName: string; content: string }) => [x.fileName, x.content])).toEqual([['待确认.png', b64(PNG)], ['已入账.pdf', b64(PDF)]]);

    const b = await userVia(admin, 'bob');
    expect((await b.post('/api/export/restore', dump)).status).toBe(200);
    const [draft] = await pending(b);
    expect(draft.attachments).toEqual([expect.objectContaining({ fileName: '待确认.png', mimeType: 'image/png', size: PNG.length })]);
    expect((await download(b, draft.attachments[0].id)).bytes.equals(PNG)).toBe(true);
    const tx = (await b.get('/api/transactions')).data.items[0];
    const [pdf] = (await b.get(`/api/transactions/${tx.id}/attachments`)).data.items;
    expect(pdf).toMatchObject({ fileName: '已入账.pdf', mimeType: 'application/pdf' });
    expect((await download(b, pdf.id)).bytes.equals(PDF)).toBe(true);

    const c = await userVia(admin, 'carol');
    const bad = structuredClone(dump);
    bad.data.attachments[0].mimeType = 'application/pdf';
    expect((await c.post('/api/export/restore', bad)).status).toBe(422);
    const notB64 = structuredClone(dump);
    notB64.data.attachments[0].content = '不是 base64';
    expect((await c.post('/api/export/restore', notB64)).status).toBe(422);
    expect((await c.get('/api/accounts')).data.items).toEqual([]);
  });

  it('附件多的导出也能恢复：恢复接口的上限随上传上限放大；超过上限返回中文 JSON 错误', async () => {
    const { admin, a, submit } = await setup();
    const { draftIds: [id] } = await submit('draft-key-12');
    // 直接经账本服务挂两个大附件（单个上限放宽到 64 MB），让导出文件超过原来固定的 50 MB
    const me = (await a.get('/api/me')).data.user;
    const ledgerId = deps.db.select().from(ledgers).where(eq(ledgers.ownerUserId, me.id)).get()!.id;
    const svc = new LedgerService(deps.db, { ledgerId, userId: me.id, today: () => '2026-12-05' });
    for (const [i, key] of ['big-key-0001', 'big-key-0002'].entries()) {
      const big = Buffer.concat([PDF, Buffer.alloc(20 * 1024 * 1024, i + 1)]);
      expect(svc.uploadAiAttachment({ idempotencyKey: key, draftId: id, fileName: `大账单${i}.pdf`, dataBase64: big.toString('base64') }, 64 * 1024 * 1024).ok).toBe(true);
    }
    const text = await (await app.request('/api/export/json', { headers: { cookie: a.cookie } })).text();
    expect(text.length).toBeGreaterThan(50 * 1024 * 1024);
    const b = await userVia(admin, 'bob');
    const r = await app.request('/api/export/restore', { method: 'POST', headers: { cookie: b.cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: text });
    expect(r.status).toBe(200);
    expect((await attachmentsOf(b, (await pending(b))[0].id))!.map((x) => x.size)).toEqual([PDF.length + 20 * 1024 * 1024, PDF.length + 20 * 1024 * 1024]);

    const c = await userVia(admin, 'carol');
    const huge = `{"pad":"${'a'.repeat(100 * 1024 * 1024)}"}`;
    const over = await app.request('/api/export/restore', { method: 'POST', headers: { cookie: c.cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: huge });
    expect(over.status).toBe(413);
    expect(over.headers.get('content-type')).toContain('json');
    expect(((await over.json()) as any).error.message).toMatch(/[一-龥].*MB/);
  }, 120_000);

  it('整库备份恢复后附件仍在', async () => {
    const { a, token, submit } = await setup();
    const { draftIds: [id] } = await submit('draft-key-10');
    const att = await upload(token, id, PDF, '账单.pdf');
    const r = await runBackup(deps.db, dir, new Date(nowMs));
    expect(r.ok).toBe(true);
    // 用备份文件起一个新服务，原账号登录后附件照样能看
    app = createApp({ ...deps, db: openDatabase(path.join(dir, 'backups', (r as { fileName: string }).fileName)) });
    const again = new Client();
    expect((await again.post('/api/auth/login', { username: 'alice', password: 'alice password 123' })).status).toBe(200);
    expect((await attachmentsOf(again, id))!.map((x) => x.id)).toEqual([att.attachmentId]);
    expect((await download(again, att.attachmentId)).bytes.equals(PDF)).toBe(true);
    void a;
  });

  it('日志里不出现附件内容（含被拒绝的上传）', async () => {
    vi.stubEnv('VITEST', '');
    vi.stubEnv('NODE_ENV', 'production');
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...x) => void lines.push(x.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...x) => void lines.push(x.join(' ')));
    try {
      const { a, token, submit } = await setup();
      const { draftIds: [id] } = await submit('draft-key-11');
      const secret = Buffer.concat([PNG, Buffer.from('SECRET-RECEIPT-CONTENT-0123456789')]);
      const att = await upload(token, id, secret, 'r.png');
      await uploadError(token, id, Buffer.from('SECRET-NOT-AN-IMAGE-0123456789'), 'x.png');
      await uploadError(token, id, Buffer.concat([PNG, Buffer.alloc(UPLOAD)]), 'big.png');
      await download(a, att.attachmentId);
      await a.get('/api/export/json');
      expect(lines.length).toBeGreaterThan(0);
      const all = lines.join('\n');
      expect(all).not.toContain('SECRET');
      expect(all).not.toContain(b64(secret).slice(0, 40));
      expect(all).not.toContain(b64(secret).slice(-40));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('AI 确认草稿', () => {
  const CONFIRM_TOOL = 'confirm_drafts';
  const toolNames = async (token: string) => ((await mcp(token, 'tools/list')).body.result.tools as { name: string }[]).map((x) => x.name);
  const pending = async (c: Client) => (await c.get('/api/drafts')).data.items as any[];
  /** 一个用户的账本：人民币卡、美元卡、一个支出二级分类、关掉自动记账的 Netflix 月订阅（12-01 起） */
  async function ledgerOf(c: Client) {
    const card = (await c.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data;
    const usd = (await c.post('/api/accounts', { name: '美元卡', type: 'credit', currency: 'USD' })).data.data;
    const cat = (await c.get('/api/categories')).data.items.find((x: { kind: string; parentId: string | null }) => x.kind === 'expense' && x.parentId) as { id: string };
    const sub = (await c.post('/api/subscriptions', { name: 'Netflix', amount: 6800, currency: 'CNY', accountId: card.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-01', autoPost: false, categoryId: cat.id })).data.data;
    return { card, usd, cat: cat.id, sub };
  }
  async function setup() {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const l = await ledgerOf(a);
    const { token: submitToken } = await newToken(a, 'Claude Code', 'submit');
    const { token } = await newToken(a, 'Claude 自动', 'confirm');
    return { admin, a, ...l, submitToken, token };
  }
  const tx = (accountId: string, x: Record<string, unknown> = {}) => ({ kind: 'expense', date: '2026-12-04', amount: 12.5, accountId, merchantName: '面包房', ...x });
  let seq = 0;
  const submit = async (token: string, items: Record<string, unknown>[]) =>
    (await callTool(token, 'submit_transaction_drafts', { idempotencyKey: `confirm-key-${++seq}`, sourceNote: '账单截图', items })) as { batchId: string; draftIds: string[] };
  const submitSub = async (token: string, accountId: string, categoryId: string) =>
    (await callTool(token, 'submit_subscription_draft', { idempotencyKey: `confirm-sub-${++seq}`, sourceNote: '订阅邮件', name: 'Spotify', amount: 15, accountId, cycleUnit: 'month', startDate: '2026-12-20', categoryId })).draftIds[0] as string;

  it('确认工具只对确认档可见；提交档、只读档强行调用被拒绝，草稿仍待处理', async () => {
    const { a, card, cat, submitToken, token } = await setup();
    expect(await toolNames(token)).toContain(CONFIRM_TOOL);
    const { token: ro } = await newToken(a, 'ro', 'read');
    expect(await toolNames(submitToken)).not.toContain(CONFIRM_TOOL);
    expect(await toolNames(ro)).not.toContain(CONFIRM_TOOL);
    const { draftIds: [id] } = await submit(submitToken, [tx(card.id, { categoryId: cat })]);
    for (const t of [submitToken, ro]) {
      const r = await mcp(t, 'tools/call', { name: CONFIRM_TOOL, arguments: { draftIds: [id] } });
      expect(r.body?.error ?? r.body?.result?.isError).toBeTruthy();
    }
    expect((await pending(a)).map((d) => d.id)).toEqual([id]);
    expect((await a.get('/api/transactions')).data.items).toEqual([]);
  });

  it('确认结果与网页确认一致：生成交易和订阅、新商户记住分类；同名交易不会拿去对订阅的一期', async () => {
    const { admin, a, card, cat, token } = await setup();
    const b = await userVia(admin, 'bob');
    const lb = await ledgerOf(b);
    const { token: bobToken } = await newToken(b, 'Claude 自动', 'confirm');

    const items = (l: { card: { id: string }; cat: string }) => [tx(l.card.id, { categoryId: l.cat }), tx(l.card.id, { merchantName: 'Netflix', amount: 68, date: '2026-12-01', categoryId: l.cat })];
    const ra = await submit(token, items({ card, cat }));
    const sa = await submitSub(token, card.id, cat);
    const rb = await submit(bobToken, items(lb));
    const sb = await submitSub(bobToken, lb.card.id, lb.cat);

    // alice 经 MCP 一次确认，bob 在网页逐条确认
    const r = await callTool(token, CONFIRM_TOOL, { draftIds: [...ra.draftIds, sa] });
    expect(r).toMatchObject({ confirmed: 3, rejected: 0 });
    expect(r.items.map((x: { draftId: string; status: string }) => [x.draftId, x.status])).toEqual([[ra.draftIds[0], 'confirmed'], [ra.draftIds[1], 'confirmed'], [sa, 'confirmed']]);
    for (const id of [...rb.draftIds, sb]) expect((await b.post(`/api/drafts/${id}/confirm`, {})).data.ok).toBe(true);

    expect(await pending(a)).toEqual([]);
    const txs = async (c: Client) => ((await c.get('/api/transactions')).data.items as any[])
      .map((x) => ({ kind: x.kind, date: x.date, amount: x.amount, currency: x.currency, accountName: x.accountName, merchantName: x.merchantName, categoryLabel: x.categoryLabel, source: x.source, subscriptionName: x.subscriptionName ?? null }))
      .sort((x, y) => x.merchantName.localeCompare(y.merchantName));
    const aliceTxs = await txs(a);
    expect(aliceTxs).toEqual(await txs(b));
    expect(aliceTxs.map((x) => [x.merchantName, x.amount, x.source, x.subscriptionName])).toEqual([['Netflix', 6800, 'ai', null], ['面包房', 1250, 'ai', null]]);
    // 新商户带上确认时的分类，之后自动归类
    const merchants = async (c: Client) => ((await c.get('/api/merchants')).data.items as any[]).map((m) => [m.name, m.autoCategoryLabel]).sort();
    expect(await merchants(a)).toEqual(await merchants(b));
    expect(((await a.get('/api/merchants')).data.items as any[]).find((m) => m.name === '面包房')).toMatchObject({ autoCategoryId: cat });
    const subs = async (c: Client) => ((await c.get('/api/subscriptions')).data.items as any[]).map((s) => [s.name, s.amount, s.cycleLabel]).sort();
    expect(await subs(a)).toEqual(await subs(b));
    expect((await subs(a)).map((s) => s[0])).toEqual(['Netflix', 'Spotify']);
    // Netflix 12-01 这一期关掉了自动记账：只提醒，不和 AI 确认的同名交易对上
    const netflix = (await callTool(token, 'list_subscriptions')).items.find((s: { name: string }) => s.name === 'Netflix');
    const dec = netflix.periods.find((p: { due: string }) => p.due === '2026-12-01');
    const netflixTx = ((await a.get('/api/transactions')).data.items as any[]).find((x) => x.merchantName === 'Netflix');
    expect(dec).toMatchObject({ status: 'expired', matchedTxId: null });
    // AI 查得到处理结果，resultId 即生成的记录
    const st = (await callTool(token, 'list_ai_drafts')).items as { id: string; status: string; resultId: string | null }[];
    expect(st.find((x) => x.id === ra.draftIds[1])).toMatchObject({ status: 'confirmed', resultId: netflixTx.id });
    expect(r.items[1].resultId).toBe(netflixTx.id);
  });

  it('逐条返回结果：有阻碍项、修改提议、删除提议、已处理、别人的、不存在的草稿被拒并说明原因，其余照常确认', async () => {
    const { admin, a, card, cat, submitToken, token } = await setup();
    const existing = (await a.post('/api/transactions', { kind: 'expense', amount: 3200, accountId: card.id, date: '2026-12-03', merchantName: '咖啡店', categoryId: cat })).data.data;
    const { draftIds: [clean, blocked, done, clean2] } = await submit(submitToken, [
      tx(card.id, { categoryId: cat }), tx(card.id, { merchantName: '未知店', amount: 7 }), tx(card.id, { merchantName: '书店', amount: 20, categoryId: cat }), tx(card.id, { merchantName: '花店', amount: 30, categoryId: cat }),
    ]);
    const mod = (await callTool(submitToken, 'propose_modify', { idempotencyKey: 'confirm-mod-1', sourceNote: '截图', targetType: 'transaction', targetId: existing.id, changes: { amount: 35 } })).draftIds[0];
    const del = (await callTool(submitToken, 'propose_delete', { idempotencyKey: 'confirm-del-1', sourceNote: '重复', targetType: 'transaction', targetId: existing.id })).draftIds[0];
    expect((await a.post(`/api/drafts/${done}/confirm`, {})).data.ok).toBe(true);
    const b = await userVia(admin, 'bob');
    const bobCard = (await b.post('/api/accounts', { name: 'Bob 卡', type: 'cash', currency: 'CNY' })).data.data;
    const bobCat = (await b.get('/api/categories')).data.items.find((x: { kind: string; parentId: string | null }) => x.kind === 'expense' && x.parentId).id;
    const { draftIds: [bobs] } = await submit((await newToken(b, 'bob', 'submit')).token, [tx(bobCard.id, { categoryId: bobCat })]);

    const ids = [clean, blocked, mod, del, done, bobs, 'nope', clean2];
    const r = await callTool(token, CONFIRM_TOOL, { draftIds: ids });
    expect(r).toMatchObject({ confirmed: 2, rejected: 6 });
    expect(r.items.map((x: { draftId: string }) => x.draftId)).toEqual(ids);
    const by = (id: string) => r.items.find((x: { draftId: string }) => x.draftId === id);
    expect(by(clean)).toMatchObject({ status: 'confirmed', resultId: expect.any(String) });
    expect(by(clean2)).toMatchObject({ status: 'confirmed', resultId: expect.any(String) });
    expect(by(blocked)).toMatchObject({ status: 'rejected' });
    expect(by(blocked).reason).toContain('未知商户');
    for (const id of [mod, del]) {
      expect(by(id)).toMatchObject({ status: 'rejected' });
      expect(by(id).reason).toContain('提议');
      expect(by(id).reason).toContain('网页');
    }
    expect(by(done)).toMatchObject({ status: 'rejected', reason: '这条草稿已经处理过了' });
    expect(by(bobs)).toMatchObject({ status: 'rejected', reason: '草稿不存在' });
    expect(by('nope')).toMatchObject({ status: 'rejected', reason: '草稿不存在' });
    for (const x of r.items.filter((y: { status: string }) => y.status === 'rejected')) expect(x.resultId).toBeUndefined();

    // 被拒的仍待处理，原交易未改未删，bob 的草稿不受影响
    expect((await pending(a)).map((d) => d.id).sort()).toEqual([blocked, mod, del].sort());
    expect((await a.get(`/api/transactions/${existing.id}`)).data).toMatchObject({ amount: 3200 });
    expect((await pending(b)).map((d) => d.id)).toEqual([bobs]);
    expect(((await a.get('/api/transactions')).data.items as any[]).map((x) => x.merchantName).sort()).toEqual(['书店', '咖啡店', '花店', '面包房'].sort());
  });

  it('只确认来源为 AI 或手动的草稿：导入的账单草稿被拒并提示到网页处理，不影响其余', async () => {
    const { a, card, cat, token } = await setup();
    const csv = iconv.encode([
      '------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------',
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
      '2026-12-04 19:42:10,餐饮美食,美团外卖,x,黄焖鸡米饭,支出,36.80,余额,交易成功,2026120422001400001\t,T1\t,,',
    ].join('\r\n'), 'gb18030');
    const f = new FormData();
    f.append('file', new Blob([new Uint8Array(csv)]), '支付宝交易明细.csv');
    expect((await app.request('/api/imports', { method: 'POST', headers: { origin: ORIGIN, cookie: a.cookie }, body: f })).status).toBe(200);
    const imported = (await pending(a))[0];
    expect(imported).toMatchObject({ source: 'alipay' });
    // 网页上补好账户和分类，导入草稿本身已没有阻碍项
    expect((await a.put(`/api/drafts/${imported.id}`, { accountId: card.id, categoryId: cat })).status).toBe(200);
    expect((await pending(a))[0].blockers).toEqual([]);
    const me = (await a.get('/api/me')).data.user;
    const ledgerId = deps.db.select().from(ledgers).where(eq(ledgers.ownerUserId, me.id)).get()!.id;
    const svc = new LedgerService(deps.db, { ledgerId, userId: me.id, today: () => '2026-12-05' });
    const manual = svc.submitTransactionDraft('manual', { kind: 'expense', amount: 900, date: '2026-12-04', accountId: card.id, merchantName: '早餐铺', categoryId: cat }).data!.id;
    const { draftIds: [ai] } = await submit(token, [tx(card.id, { categoryId: cat })]);

    const r = await callTool(token, CONFIRM_TOOL, { draftIds: [imported.id, manual, ai] });
    expect(r).toMatchObject({ confirmed: 2, rejected: 1 });
    expect(r.items.map((x: { status: string }) => x.status)).toEqual(['rejected', 'confirmed', 'confirmed']);
    expect(r.items[0].reason).toContain('导入');
    expect(r.items[0].reason).toContain('网页');
    expect((await pending(a)).map((d) => d.id)).toEqual([imported.id]);
  });

  it('缺汇率的草稿被拒并说明缺哪种币种，不留下任何写入；同批其余照常确认', async () => {
    const { a, card, cat, token } = await setup();
    const { draftIds: [usdOnCny, ok] } = await submit(token, [tx(card.id, { merchantName: 'GitHub', amount: 4, currency: 'USD', categoryId: cat }), tx(card.id, { categoryId: cat })]);
    const r = await callTool(token, CONFIRM_TOOL, { draftIds: [usdOnCny, ok] });
    expect(r).toMatchObject({ confirmed: 1, rejected: 1 });
    expect(r.items[0].status).toBe('rejected');
    expect(r.items[0].reason).toContain('美元');
    expect((await pending(a)).map((d) => d.id)).toEqual([usdOnCny]);
    // 新商户 GitHub 没被建出来
    expect(((await a.get('/api/merchants')).data.items as any[]).map((m) => m.name)).toEqual(['面包房']);
  });

  it('单次超过 50 条整次拒绝、什么都不确认；空列表与参数不对返回中文可读错误', async () => {
    const { a, card, cat, token } = await setup();
    const { draftIds } = await submit(token, Array.from({ length: 50 }, (_, i) => tx(card.id, { merchantName: `店${i}`, amount: 10 + i, categoryId: cat })));
    const over = await callToolError(token, CONFIRM_TOOL, { draftIds: [...draftIds, draftIds[0]] });
    expect(over).toContain('50');
    expect(over).toContain('51');
    expect(await pending(a)).toHaveLength(50);
    expect((await a.get('/api/transactions')).data.items).toEqual([]);
    expect(await callToolError(token, CONFIRM_TOOL, { draftIds: [] })).toContain('至少');
    expect(await callToolError(token, CONFIRM_TOOL, {})).toContain('draftIds');
    expect(await callToolError(token, CONFIRM_TOOL, { draftIds: 'abc' })).toContain('draftIds');
    expect(await callToolError(token, CONFIRM_TOOL, { draftIds: [1, 2] })).toContain('draftIds');
    expect(await callToolError(token, CONFIRM_TOOL, { draftIds: [draftIds[0]], force: true })).toContain('force');
    // 正好 50 条可以一次确认
    expect(await callTool(token, CONFIRM_TOOL, { draftIds })).toMatchObject({ confirmed: 50, rejected: 0 });
    expect((await a.get('/api/transactions')).data.items).toHaveLength(50);
  });

  it('确认后附件转挂到生成的交易，与网页确认一样', async () => {
    const { a, card, cat, token } = await setup();
    const { draftIds: [id] } = await submit(token, [tx(card.id, { categoryId: cat })]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
    const att = await callTool(token, 'upload_attachment', { idempotencyKey: 'confirm-att-01', draftId: id, fileName: '小票.png', dataBase64: png.toString('base64') });
    const r = await callTool(token, CONFIRM_TOOL, { draftIds: [id] });
    expect(r.items).toHaveLength(1);
    expect((await a.get(`/api/transactions/${r.items[0].resultId}/attachments`)).data.items.map((x: { id: string }) => x.id)).toEqual([att.attachmentId]);
  });
});

describe('AI 管理分类与商户', () => {
  async function setup(scope = 'submit') {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const acc = (await a.post('/api/accounts', { name: '招行储蓄', type: 'debit', currency: 'CNY' })).data.data;
    await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '盒马' });
    await a.post('/api/transactions', { kind: 'expense', amount: 800, accountId: acc.id, merchantName: '星巴克' });
    const merchants = (await a.get('/api/merchants')).data.items as { id: string; name: string }[];
    const hema = merchants.find((m) => m.name === '盒马')!;
    const sbux = merchants.find((m) => m.name === '星巴克')!;
    const { token } = await newToken(a, 'Claude Code', scope);
    return { a, acc, hema, sbux, token };
  }
  const categories = async (c: Client) => (await c.get('/api/categories')).data.items as { id: string; name: string; parentId: string | null; kind: string }[];
  let n = 0;
  const key = () => `catalog-key-${String(++n).padStart(4, '0')}`;

  it('提交档、确认档能看到分类与商户工具；只读档看不到，强行调用被拒绝且什么都不改；任何档位都没有删除分类或商户的工具', async () => {
    const { a } = await setup();
    for (const scope of ['submit', 'confirm']) {
      const { token } = await newToken(a, scope, scope);
      const names = ((await mcp(token, 'tools/list')).body.result.tools as { name: string }[]).map((x) => x.name);
      for (const t of CATALOG_TOOLS) expect(names).toContain(t);
      expect(names.filter((x) => /delete|remove/.test(x) && /categor|merchant|alias/.test(x))).toEqual([]);
    }
    const { token: ro } = await newToken(a, 'ro', 'read');
    const names = ((await mcp(ro, 'tools/list')).body.result.tools as { name: string }[]).map((x) => x.name);
    for (const t of CATALOG_TOOLS) expect(names).not.toContain(t);
    const before = await categories(a);
    const r = await mcp(ro, 'tools/call', { name: 'create_category', arguments: { idempotencyKey: key(), name: '宠物', kind: 'expense' } });
    expect(r.body?.error ?? r.body?.result?.isError).toBeTruthy();
    expect(await categories(a)).toEqual(before);
  });

  it('新建一级、二级分类直接生效，返回新分类；二级分类跟随一级的收支类型', async () => {
    const { a, token } = await setup();
    const top = await callTool(token, 'create_category', { idempotencyKey: key(), name: ' 宠物 ', kind: 'expense' });
    expect(top).toEqual({ id: expect.any(String), name: '宠物', kind: 'expense', parentId: null, parentName: null });
    const income = await callTool(token, 'create_category', { idempotencyKey: key(), name: '稿费', kind: 'income' });
    expect(income).toMatchObject({ name: '稿费', kind: 'income', parentId: null });
    const child = await callTool(token, 'create_category', { idempotencyKey: key(), name: '猫粮', parentId: top.id });
    expect(child).toEqual({ id: expect.any(String), name: '猫粮', kind: 'expense', parentId: top.id, parentName: '宠物' });
    // 不进草稿箱，网页上立刻能看到
    expect((await a.get('/api/drafts')).data.items).toEqual([]);
    const cats = await categories(a);
    expect(cats.find((c) => c.id === child.id)).toMatchObject({ name: '猫粮', parentId: top.id });
    const listed = (await callTool(token, 'list_categories')).items.find((x: { id: string }) => x.id === top.id);
    expect(listed.children.map((x: { name: string }) => x.name)).toEqual(['猫粮']);
  });

  it('新建分类的规则与网页一致：名称必填、最多两级、上级不存在、kind 只能是支出或收入', async () => {
    const { a, token } = await setup();
    const top = await callTool(token, 'create_category', { idempotencyKey: key(), name: '宠物', kind: 'expense' });
    const child = await callTool(token, 'create_category', { idempotencyKey: key(), name: '猫粮', parentId: top.id });
    const before = await categories(a);
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '  ', kind: 'expense' })).toBe('请填写名称');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '罐头', parentId: child.id })).toBe('只支持两级分类');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '罐头', parentId: 'no-such-id' })).toBe('分类不存在');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '罐头', kind: 'transfer' })).toContain('kind');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), kind: 'expense' })).toContain('name');
    expect(await callToolError(token, 'create_category', { name: '罐头', kind: 'expense' })).toContain('idempotencyKey');
    expect(await categories(a)).toEqual(before);
  });

  it('改名直接生效并返回改名后的分类；名称为空、分类不存在给出原因', async () => {
    const { a, token } = await setup();
    const top = await callTool(token, 'create_category', { idempotencyKey: key(), name: '宠物', kind: 'expense' });
    const renamed = await callTool(token, 'rename_category', { idempotencyKey: key(), categoryId: top.id, name: '萌宠' });
    expect(renamed).toEqual({ id: top.id, name: '萌宠', kind: 'expense', parentId: null, parentName: null });
    expect((await categories(a)).find((c) => c.id === top.id)?.name).toBe('萌宠');
    expect(await callToolError(token, 'rename_category', { idempotencyKey: key(), categoryId: top.id, name: ' ' })).toBe('请填写名称');
    expect(await callToolError(token, 'rename_category', { idempotencyKey: key(), categoryId: 'no-such-id', name: '新名' })).toBe('分类不存在');
    expect((await categories(a)).find((c) => c.id === top.id)?.name).toBe('萌宠');
  });

  it('把二级分类移到另一个一级下直接生效；一级不能移、只能移到同收支类型的一级下、不存在给出原因', async () => {
    const { a, token } = await setup();
    const pets = await callTool(token, 'create_category', { idempotencyKey: key(), name: '宠物', kind: 'expense' });
    const home = await callTool(token, 'create_category', { idempotencyKey: key(), name: '居家', kind: 'expense' });
    const salary = await callTool(token, 'create_category', { idempotencyKey: key(), name: '稿费', kind: 'income' });
    const litter = await callTool(token, 'create_category', { idempotencyKey: key(), name: '猫砂', parentId: pets.id });
    const moved = await callTool(token, 'move_category', { idempotencyKey: key(), categoryId: litter.id, parentId: home.id });
    expect(moved).toEqual({ id: litter.id, name: '猫砂', kind: 'expense', parentId: home.id, parentName: '居家' });
    expect((await categories(a)).find((c) => c.id === litter.id)?.parentId).toBe(home.id);
    expect(await callToolError(token, 'move_category', { idempotencyKey: key(), categoryId: pets.id, parentId: home.id })).toBe('只有子分类可以移到别的大类；大类不能变成子分类');
    expect(await callToolError(token, 'move_category', { idempotencyKey: key(), categoryId: litter.id, parentId: salary.id })).toBe('只能移到同为支出或同为收入的大类下');
    expect(await callToolError(token, 'move_category', { idempotencyKey: key(), categoryId: litter.id, parentId: 'no-such-id' })).toBe('分类不存在');
    expect(await callToolError(token, 'move_category', { idempotencyKey: key(), categoryId: 'no-such-id', parentId: home.id })).toBe('分类不存在');
    expect((await categories(a)).find((c) => c.id === litter.id)?.parentId).toBe(home.id);
  });

  it('设置商户默认分类直接生效（与网页规则相同，已有规则时改那条），返回商户；商户或分类不存在给出原因', async () => {
    const { a, hema, token } = await setup();
    const food = await callTool(token, 'create_category', { idempotencyKey: key(), name: '买菜', kind: 'expense' });
    const snack = await callTool(token, 'create_category', { idempotencyKey: key(), name: '零食', kind: 'expense' });
    const r = await callTool(token, 'set_merchant_category', { idempotencyKey: key(), merchantId: hema.id, categoryId: food.id });
    expect(r).toEqual({ id: hema.id, name: '盒马', aliases: [], categoryId: food.id, categoryLabel: '买菜' });
    const again = await callTool(token, 'set_merchant_category', { idempotencyKey: key(), merchantId: hema.id, categoryId: snack.id });
    expect(again).toMatchObject({ categoryId: snack.id, categoryLabel: '零食' });
    const rules = (await a.get('/api/rules')).data.items as { merchantId: string; categoryId: string; source: string }[];
    expect(rules.filter((x) => x.merchantId === hema.id)).toEqual([expect.objectContaining({ categoryId: snack.id, source: 'manual' })]);
    // 以后同一商户自动归到这个分类
    const acc = (await a.get('/api/accounts')).data.items[0];
    const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 300, accountId: acc.id, merchantName: '盒马' })).data.data;
    expect((await a.get('/api/transactions')).data.items.find((x: { id: string }) => x.id === tx.id).categoryId).toBe(snack.id);
    expect(await callToolError(token, 'set_merchant_category', { idempotencyKey: key(), merchantId: 'no-such-id', categoryId: food.id })).toBe('商户不存在');
    expect(await callToolError(token, 'set_merchant_category', { idempotencyKey: key(), merchantId: hema.id, categoryId: 'no-such-id' })).toBe('分类不存在');
    expect((await callTool(token, 'list_merchants')).items.find((x: { id: string }) => x.id === hema.id).categoryId).toBe(snack.id);
  });

  it('给商户加别名直接生效并返回商户；别名为空、已是别的商户的名字、重复、商户不存在给出原因', async () => {
    const { a, hema, token } = await setup();
    const r = await callTool(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: hema.id, alias: '盒马鲜生' });
    expect(r).toEqual({ id: hema.id, name: '盒马', aliases: ['盒马鲜生'], categoryId: null, categoryLabel: null });
    expect(await callToolError(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: hema.id, alias: '  ' })).toBe('请填写别名');
    expect(await callToolError(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: hema.id, alias: '星巴克' })).toBe('「星巴克」已经用来识别商户「星巴克」；如果是同一个商户，请用合并');
    expect(await callToolError(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: hema.id, alias: '盒马鲜生' })).toBe('这个商户已经有别名「盒马鲜生」');
    expect(await callToolError(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: 'no-such-id', alias: '新别名' })).toBe('商户不存在');
    const m = (await a.get('/api/merchants')).data.items.find((x: { id: string }) => x.id === hema.id);
    expect(m.aliases.map((x: { alias: string }) => x.alias)).toEqual(['盒马鲜生']);
  });

  it('同键同内容返回第一次的结果、不重复执行；同键不同内容或换工具报冲突；被拒的调用不占用键', async () => {
    const { a, hema, token } = await setup('confirm');
    const k = key();
    const first = await callTool(token, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' });
    const count = (await categories(a)).length;
    expect(await callTool(token, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' })).toEqual(first);
    expect(await categories(a)).toHaveLength(count);
    // 之后分类又被改过，重试仍返回第一次的结果
    await callTool(token, 'rename_category', { idempotencyKey: key(), categoryId: first.id, name: '萌宠' });
    expect(await callTool(token, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' })).toEqual(first);
    const conflict = '幂等键已用于不同内容：如果是新的提交，请换一个新的幂等键';
    expect(await callToolError(token, 'create_category', { idempotencyKey: k, name: '宠物用品', kind: 'expense' })).toBe(conflict);
    expect(await callToolError(token, 'rename_category', { idempotencyKey: k, categoryId: first.id, name: '宠物' })).toBe(conflict);
    expect(await categories(a)).toHaveLength(count);

    const ak = key();
    const alias = await callTool(token, 'add_merchant_alias', { idempotencyKey: ak, merchantId: hema.id, alias: '盒马鲜生' });
    expect(await callTool(token, 'add_merchant_alias', { idempotencyKey: ak, merchantId: hema.id, alias: '盒马鲜生' })).toEqual(alias);

    // 第一次因规则被拒时没有记下结果，修正后可以用同一个键重试
    const rk = key();
    expect(await callToolError(token, 'create_category', { idempotencyKey: rk, name: ' ', kind: 'expense' })).toBe('请填写名称');
    expect(await callTool(token, 'create_category', { idempotencyKey: rk, name: '旅行', kind: 'expense' })).toMatchObject({ name: '旅行' });
    // 键长度不合法
    expect(await callToolError(token, 'create_category', { idempotencyKey: 'short', name: '旅行', kind: 'expense' })).toContain('幂等键');
  });

  it('重名、子分类给了相反的收支类型、名称或别名过长时拒绝并给原因，与网页规则一致', async () => {
    const { a, hema, token } = await setup();
    const pets = await callTool(token, 'create_category', { idempotencyKey: key(), name: '宠物', kind: 'expense' });
    const home = await callTool(token, 'create_category', { idempotencyKey: key(), name: '居家', kind: 'expense' });
    const food = await callTool(token, 'create_category', { idempotencyKey: key(), name: '猫粮', parentId: pets.id });
    const other = await callTool(token, 'create_category', { idempotencyKey: key(), name: '猫粮', parentId: home.id });
    const before = await categories(a);
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '宠物', kind: 'expense' })).toBe('已经有叫「宠物」的支出大类');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '猫粮', parentId: pets.id })).toBe('「宠物」下已经有叫「猫粮」的子分类');
    expect(await callToolError(token, 'rename_category', { idempotencyKey: key(), categoryId: home.id, name: '宠物' })).toBe('已经有叫「宠物」的支出大类');
    expect(await callToolError(token, 'move_category', { idempotencyKey: key(), categoryId: other.id, parentId: pets.id })).toBe('「宠物」下已经有叫「猫粮」的子分类');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '奖金', parentId: pets.id, kind: 'income' })).toBe('子分类的收支类型跟随大类「宠物」（支出），kind 不用填或填成一样的');
    expect(await callToolError(token, 'create_category', { idempotencyKey: key(), name: '长'.repeat(21), kind: 'expense' })).toBe('分类名称最多 20 个字');
    expect(await callToolError(token, 'rename_category', { idempotencyKey: key(), categoryId: food.id, name: '长'.repeat(21) })).toBe('分类名称最多 20 个字');
    expect(await categories(a)).toEqual(before);
    expect(await callToolError(token, 'add_merchant_alias', { idempotencyKey: key(), merchantId: hema.id, alias: '名'.repeat(61) })).toBe('别名最多 60 个字');
    expect((await callTool(token, 'list_merchants')).items.find((x: { id: string }) => x.id === hema.id).aliases).toEqual([]);
  });

  it('从导出恢复后清空分类与商户工具的幂等记录：同一个键重新执行，不返回恢复前的旧 id', async () => {
    const { a, token } = await setup();
    const k = key();
    const first = await callTool(token, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' });
    const dump = (await a.get('/api/export/json')).data;
    const admin = new Client();
    expect((await admin.post('/api/auth/login', { username: 'admin', password: 'admin password 123' })).status).toBe(200);
    const b = await userVia(admin, 'bob');
    const me = (await b.get('/api/me')).data.user;
    const ledgerId = deps.db.select().from(ledgers).where(eq(ledgers.ownerUserId, me.id)).get()!.id;
    // 先在 bob 的账本里用同一个键做一次，再恢复：恢复会换新全部分类 id，旧记录随之清空
    const { token: bt } = await newToken(b, 'bob', 'submit');
    expect(await callTool(bt, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' })).toMatchObject({ name: '宠物' });
    expect((await b.post('/api/export/restore', dump)).status).toBe(200);
    expect(deps.db.$client.prepare('select count(*) as n from ai_catalog_ops where ledger_id = ?').get(ledgerId)).toEqual({ n: 0 });
    const { token: bt2 } = await newToken(b, 'bob2', 'submit');
    const again = await callTool(bt2, 'create_category', { idempotencyKey: k, name: '旅行', kind: 'expense' });
    expect(again.id).not.toBe(first.id);
    expect((await categories(b)).some((c) => c.id === again.id)).toBe(true);
  });

  it('幂等键按账本隔离：别的用户用同一个键互不影响', async () => {
    const { a, token } = await setup();
    const k = key();
    const mine = await callTool(token, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' });
    const admin = new Client();
    expect((await admin.post('/api/auth/login', { username: 'admin', password: 'admin password 123' })).status).toBe(200);
    const b = await userVia(admin, 'bob');
    const { token: bt } = await newToken(b, 'bob', 'submit');
    const theirs = await callTool(bt, 'create_category', { idempotencyKey: k, name: '宠物', kind: 'expense' });
    expect(theirs.id).not.toBe(mine.id);
    expect((await categories(b)).some((c) => c.id === theirs.id)).toBe(true);
    expect((await categories(a)).some((c) => c.id === theirs.id)).toBe(false);
  });
});
