// MCP 令牌与 /mcp 端点：令牌接口经 /api 测，MCP 经 createApp 向 /mcp 发 JSON-RPC 测（鉴权、Origin、限流、档位、查询工具、请求体上限）。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../server/db/index.ts';
import { createApp, type AppDeps } from '../server/http/app.ts';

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
async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  expect(r.status).toBe(200);
  expect(r.body?.result?.isError ?? false).toBe(false);
  const text = r.body.result.content?.[0]?.text;
  expect(typeof text).toBe('string');
  return JSON.parse(text);
}
const QUERY_TOOLS = ['get_fx_rate', 'list_accounts', 'list_categories', 'list_merchants'];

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
    await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY', openingBalance: 100 });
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

  it('查询账户、分类（两级）、商户（含别名）、汇率，只返回令牌所属用户的数据', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const acc = (await a.post('/api/accounts', { name: '招行储蓄', type: 'debit', currency: 'CNY', openingBalance: 12345 })).data.data;
    await b.post('/api/accounts', { name: 'Bob 的现金', type: 'cash', currency: 'CNY', openingBalance: 1 });
    const parent = (await a.post('/api/categories', { name: '数码', kind: 'expense' })).data.data;
    await a.post('/api/categories', { name: '配件', parentId: parent.id });
    await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '盒马' });
    await b.post('/api/transactions', { kind: 'expense', amount: 1, accountId: (await b.get('/api/accounts')).data.items[0].id, merchantName: 'Bob 商店' });
    const m = (await a.get('/api/merchants')).data.items.find((x: { name: string }) => x.name === '盒马');
    await a.post(`/api/merchants/${m.id}/aliases`, { alias: '盒马鲜生' });
    await a.put('/api/fx', { date: '2026-12-01', currency: 'USD', rate: 7.1 });
    await b.put('/api/fx', { date: '2026-12-01', currency: 'USD', rate: 9.9 });
    const { token } = await newToken(a);

    const accounts = await callTool(token, 'list_accounts');
    expect(accounts.items.map((x: { name: string }) => x.name)).toEqual(['招行储蓄']);
    expect(accounts.items[0]).toMatchObject({ id: acc.id, currency: 'CNY', balance: '111.45' });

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

  it('请求体上限按上传上限的 base64 膨胀放大', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const { token } = await newToken(a);
    const send = (bytes: number) => mcp(token, 'tools/list', { pad: 'x'.repeat(bytes) });
    expect((await send(Math.floor(UPLOAD * 1.3))).status).not.toBe(413);
    expect((await send(UPLOAD * 2)).status).toBe(413);
  });
});
