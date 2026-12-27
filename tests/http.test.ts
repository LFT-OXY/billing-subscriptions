// HTTP 接口集成测试：临时 SQLite 与临时数据目录，覆盖鉴权、用户隔离、乐观并发、CSRF、上传。
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/index.ts';
import { createApp, type AppDeps } from '../server/http/app.ts';
import { totpAt } from '../server/auth/totp.ts';
import { LedgerService } from '../server/services/ledger.ts';
import { ledgerOf } from '../server/services/accounts-admin.ts';

const ORIGIN = 'http://localhost';
let dir: string;
let deps: AppDeps;
let app: ReturnType<typeof createApp>;
let nowMs: number;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bs-http-'));
  nowMs = Date.parse('2026-12-05T02:00:00Z');
  deps = { db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date(nowMs) };
  app = createApp(deps);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

class Client {
  cookie = '';
  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { origin: ORIGIN, ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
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
  post = (u: string, b?: unknown, h?: Record<string, string>) => this.req('POST', u, b ?? {}, h);
  put = (u: string, b?: unknown) => this.req('PUT', u, b ?? {});
  del = (u: string) => this.req('DELETE', u);
}
async function setupAdmin() {
  const admin = new Client();
  expect((await admin.get('/api/setup')).data).toEqual({ needsSetup: true });
  const r = await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' });
  expect(r.status).toBe(200);
  return admin;
}
async function userVia(admin: Client, username: string) {
  await admin.post('/api/admin/users', { username, password: `${username} password 123`, role: 'user' });
  const c = new Client();
  expect((await c.post('/api/auth/login', { username, password: `${username} password 123` })).status).toBe(200);
  return c;
}

describe('部署与账号', () => {
  it('首次打开进入创建管理员；创建后不能再创建；没有公开注册入口', async () => {
    const admin = await setupAdmin();
    expect((await admin.get('/api/me')).data.user).toMatchObject({ username: 'admin', role: 'admin' });
    expect((await new Client().get('/api/setup')).data).toEqual({ needsSetup: false });
    expect((await new Client().post('/api/setup', { username: 'x', password: 'another password 1' })).status).toBe(403);
    expect((await admin.post('/api/auth/register', { username: 'x', password: 'another password 1' })).status).toBe(404);
  });
  it('邀请链接有时效；用过或过期都不能再用', async () => {
    const admin = await setupAdmin();
    const inv = await admin.post('/api/admin/invites', { hours: 24 });
    const token = inv.data.token as string;
    expect((await new Client().get(`/api/invites/${token}`)).data).toEqual({ valid: true });
    const u = new Client();
    expect((await u.post(`/api/invites/${token}/accept`, { username: 'mom', password: 'mom password 123' })).status).toBe(200);
    expect((await u.get('/api/me')).data.user.username).toBe('mom');
    expect((await new Client().post(`/api/invites/${token}/accept`, { username: 'x2', password: 'x2 password 123' })).status).toBe(410);
    const inv2 = await admin.post('/api/admin/invites', { hours: 1 });
    nowMs += 2 * 3600 * 1000;
    expect((await new Client().get(`/api/invites/${inv2.data.token}`)).data).toEqual({ valid: false });
    expect((await new Client().post(`/api/invites/${inv2.data.token}/accept`, { username: 'x3', password: 'x3 password 123' })).status).toBe(410);
  });
  it('停用账号后无法登录，已有会话失效', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const id = (await admin.get('/api/admin/users')).data.items.find((x: any) => x.username === 'bob').id;
    expect((await admin.put(`/api/admin/users/${id}`, { status: 'disabled' })).status).toBe(200);
    expect((await bob.get('/api/me')).status).toBe(401);
    expect((await new Client().post('/api/auth/login', { username: 'bob', password: 'bob password 123' })).status).toBe(401);
  });
  it('开启 TOTP 后登录必须输入验证码', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const { secret } = (await bob.post('/api/me/totp/setup')).data;
    const step = Math.floor(nowMs / 30000);
    expect((await bob.post('/api/me/totp/enable', { code: totpAt(secret, step) })).status).toBe(200);
    const c = new Client();
    const noCode = await c.post('/api/auth/login', { username: 'bob', password: 'bob password 123' });
    expect([noCode.status, noCode.data.totpRequired]).toEqual([401, true]);
    expect((await c.post('/api/auth/login', { username: 'bob', password: 'bob password 123', code: '000000' })).status).toBe(401);
    nowMs += 30000;
    expect((await c.post('/api/auth/login', { username: 'bob', password: 'bob password 123', code: totpAt(secret, step + 1) })).status).toBe(200);
  });
  it('连续登录失败会被限流', async () => {
    const admin = await setupAdmin();
    await userVia(admin, 'bob');
    const c = new Client();
    for (let i = 0; i < 5; i++) expect((await c.post('/api/auth/login', { username: 'bob', password: 'wrong password!' })).status).toBe(401);
    expect((await c.post('/api/auth/login', { username: 'bob', password: 'bob password 123' })).status).toBe(429);
  });
  it('同一 IP 换着用户名猜密码也会被限流（经反向代理按 X-Forwarded-For 计）', async () => {
    const admin = await setupAdmin();
    await userVia(admin, 'bob');
    app = createApp({ ...deps, config: { ...deps.config, trustProxy: true } });
    const h = { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'http', origin: ORIGIN };
    for (let i = 0; i < 5; i++) expect((await new Client().req('POST', '/api/auth/login', { username: `nobody${i}`, password: 'wrong password!' }, h)).status).toBe(401);
    expect((await new Client().req('POST', '/api/auth/login', { username: 'bob', password: 'bob password 123' }, h)).status).toBe(429);
    expect((await new Client().req('POST', '/api/auth/login', { username: 'bob', password: 'bob password 123' }, { ...h, 'x-forwarded-for': '198.51.100.7' })).status).toBe(200);
  });
  it('删除账号时一并删除它的原始账单文件', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const f = new FormData();
    f.append('file', new Blob([new Uint8Array(iconv.encode(['交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,', '2026-12-04 19:42:10,餐饮美食,美团外卖,x,饭,支出,36.80,余额,交易成功,T9\t,M9\t,,'].join('\r\n'), 'gb18030'))]), 'a.csv');
    expect((await bob.post('/api/imports', f)).status).toBe(200);
    const id = (await admin.get('/api/admin/users')).data.items.find((x: any) => x.username === 'bob').id;
    const importsDir = path.join(dir, 'imports');
    const before = readdirSync(importsDir);
    expect(before).toHaveLength(1);
    expect((await admin.del(`/api/admin/users/${id}`)).status).toBe(200);
    expect(readdirSync(importsDir)).toEqual([]);
  });
  it('响应带 CSP 等安全头', async () => {
    const r = await new Client().get('/api/setup');
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'self'/);
    expect(r.headers.get('content-security-policy')).toMatch(/img-src 'self' data: https:/);
    expect(r.headers.get('content-security-policy')).toMatch(/script-src 'self';/);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
  });
  it('会话 Cookie 为 HttpOnly、SameSite；经 HTTPS 反向代理时带 Secure', async () => {
    const admin = await setupAdmin();
    void admin;
    const plain = await new Client().post('/api/auth/login', { username: 'admin', password: 'admin password 123' });
    const cookie = plain.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i);
    app = createApp({ ...deps, config: { ...deps.config, trustProxy: true } });
    const viaProxy = await new Client().req('POST', '/api/auth/login', { username: 'admin', password: 'admin password 123' }, { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'bills.example.com', origin: 'https://bills.example.com' });
    expect(viaProxy.status).toBe(200);
    expect(viaProxy.headers.get('set-cookie')).toMatch(/Secure/);
  });
  it('跨站来源的写请求被拒绝（CSRF）', async () => {
    const admin = await setupAdmin();
    const r = await admin.req('POST', '/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' }, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });
});

describe('用户隔离', () => {
  it('A 的数据 B 拿不到；管理员接口只有账号信息，看不到账本内容', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '午饭' })).data.data;
    const sub = (await a.post('/api/subscriptions', { name: 'iCloud', amount: 2100, currency: 'CNY', accountId: acc.id, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } })).data.data;
    expect((await b.get('/api/accounts')).data.items).toEqual([]);
    expect((await b.get('/api/transactions')).data.items).toEqual([]);
    expect((await b.get(`/api/transactions/${tx.id}`)).status).toBe(404);
    expect((await b.put(`/api/transactions/${tx.id}`, { changes: { note: 'x' }, version: 1 })).status).toBe(404);
    expect((await b.del(`/api/transactions/${tx.id}?version=1`)).status).toBe(404);
    expect((await b.get(`/api/subscriptions/${sub.id}`)).status).toBe(404);
    expect((await b.post(`/api/accounts/${acc.id}/archive`)).status).toBe(404);
    expect((await b.post('/api/transactions', { kind: 'expense', amount: 100, accountId: acc.id, merchantName: 'x' })).status).toBe(422);
    expect((await b.get('/api/export/json')).data.data.transactions).toEqual([]);
    // 管理员：账号列表只有账号字段；账本接口只作用于管理员自己的账本
    const users = (await admin.get('/api/admin/users')).data.items;
    expect(Object.keys(users[0]).sort()).toEqual(['createdAt', 'id', 'lastLoginAt', 'role', 'status', 'totpEnabled', 'username']);
    expect((await admin.get('/api/transactions')).data.items).toEqual([]);
    expect((await admin.get(`/api/transactions/${tx.id}`)).status).toBe(404);
    expect(JSON.stringify(await admin.get('/api/admin/users'))).not.toContain('午饭');
  });
  it('订阅 CSV 需登录，下载文件按当天命名且只包含自己的订阅', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const url = '/api/export/subscriptions.csv';
    expect((await new Client().get(url)).status).toBe(401);
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    await admin.post('/api/subscriptions', { name: '家庭云盘', amount: 2100, currency: 'CNY', accountId: acc.id, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });

    const csv = await admin.get(url);
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csv.headers.get('content-disposition')).toBe('attachment; filename="subscriptions-2026-12-05.csv"');
    expect(csv.data).toContain('家庭云盘,扣费中,未分类,现金,21.00,CNY');
    const other = await bob.get(url);
    expect(other.status).toBe(200);
    expect(other.data).not.toContain('家庭云盘');
  });
  it('未登录访问账本接口返回 401', async () => {
    await setupAdmin();
    expect((await new Client().get('/api/accounts')).status).toBe(401);
  });
});

describe('来源接口不带余额', () => {
  it('账户名称：新增和修改拒绝非字符串，返回 422 并指出 name', async () => {
    const admin = await setupAdmin();
    const input = { name: '现金', type: 'cash', currency: 'CNY' };
    const acc = (await admin.post('/api/accounts', input)).data.data;
    const invalid = { status: 422, data: { error: { message: '请填写名称', field: 'name' } } };
    for (const name of [123, false, ['现金'], {}]) {
      const added = await admin.post('/api/accounts', { ...input, name });
      const edited = await admin.put(`/api/accounts/${acc.id}`, { changes: { name }, version: acc.version });
      expect([added, edited]).toMatchObject([invalid, invalid]);
    }
  });
  it('分类、商户名称和别名：改名、加别名、拆分与账户名称一样拒绝非字符串和不可见字符，数据不变', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const category = (await admin.post('/api/categories', { name: '宠物', kind: 'expense' })).data.data.id;
    await admin.post('/api/transactions', { kind: 'expense', amount: 100, accountId: acc.id, merchantName: '美团' });
    const merchant = (await admin.get('/api/merchants')).data.items[0].id;
    const aliasId = (await admin.post(`/api/merchants/${merchant}/aliases`, { alias: '美团买菜' })).data.data.id;
    const state = async () => [(await admin.get('/api/categories')).data, (await admin.get('/api/merchants')).data];
    const before = await state();
    const invalid = (message: string, field: string) => ({ status: 422, data: { error: { message, field } } });
    for (const name of [123, false, ['现金'], {}, null, undefined, '\u200b']) {
      const label = JSON.stringify(name);
      expect.soft(await admin.put(`/api/categories/${category}`, { name }), `分类改名 ${label}`).toMatchObject(invalid('请填写名称', 'name'));
      expect.soft(await admin.put(`/api/merchants/${merchant}`, { name }), `商户改名 ${label}`).toMatchObject(invalid('请填写名称', 'name'));
      expect.soft(await admin.post(`/api/merchants/${merchant}/aliases`, { alias: name }), `加别名 ${label}`).toMatchObject(invalid('请填写别名', 'alias'));
      expect.soft(await admin.post(`/api/merchants/${merchant}/split`, { aliasId, name, moveTransactions: false }), `拆分 ${label}`).toMatchObject(invalid('请填写名称', 'name'));
    }
    expect(await state()).toEqual(before);
  });
  it('账户类型：新增和修改拒绝原型链属性名和数组，返回 422 并指出 type', async () => {
    const admin = await setupAdmin();
    const input = { name: '现金', type: 'cash', currency: 'CNY' };
    const acc = (await admin.post('/api/accounts', input)).data.data;
    const invalid = { status: 422, data: { error: { field: 'type' } } };
    for (const type of ['constructor', ['cash']]) {
      expect(await admin.post('/api/accounts', { ...input, type })).toMatchObject(invalid);
      expect(await admin.put(`/api/accounts/${acc.id}`, { changes: { type }, version: acc.version })).toMatchObject(invalid);
    }
  });
  it('来源列表与总览不返回余额、净资产；余额校准接口已删除', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123', openingBalance: -500 })).data.data;
    const list = await admin.get('/api/accounts');
    expect(list.status).toBe(200);
    expect(list.data).not.toHaveProperty('netWorth');
    expect(list.data.items).toEqual([expect.objectContaining({ id: acc.id, name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123', archived: false })]);
    for (const k of ['openingBalance', 'openingDate', 'repaymentDay', 'lastCalibratedOn', 'balance', 'balanceCNY']) expect(list.data.items[0]).not.toHaveProperty(k);
    const overview = await admin.get('/api/overview');
    expect(overview.status).toBe(200);
    expect(overview.data).not.toHaveProperty('accounts');
    expect(overview.data).not.toHaveProperty('netWorth');
    expect((await admin.get(`/api/accounts/${acc.id}/calibrate?actual=100`)).status).toBe(404);
    expect((await admin.post(`/api/accounts/${acc.id}/calibrate`, { actual: 100 })).status).toBe(404);
  });
});

describe('乐观并发', () => {
  it('带旧版本号修改交易返回 409', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const tx = (await admin.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '午饭' })).data.data;
    expect((await admin.put(`/api/transactions/${tx.id}`, { changes: { note: 'a' }, version: 1 })).status).toBe(200);
    const stale = await admin.put(`/api/transactions/${tx.id}`, { changes: { note: 'b' }, version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.data.error.message).toBe('这条记录刚被别处改过，请刷新后再改');
  });
  it.each(['EUR', '', 5])('修改交易拒绝非法原币币种 %j，内容和版本号不变', async (originalCurrency) => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const tx = (await admin.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, original: { amount: 170, currency: 'USD' } })).data.data;
    const url = `/api/transactions/${tx.id}`;
    const r = await admin.put(url, { changes: { originalCurrency, note: '改过' }, version: tx.version });
    expect([r.status, r.data.error]).toEqual([422, { message: '不支持的币种', field: 'originalCurrency' }]);
    expect((await admin.get(url)).data).toEqual(tx);
  });
  it('修改交易可以保存和清空原币币种', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const tx = (await admin.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id })).data.data;
    const url = `/api/transactions/${tx.id}`;
    const saved = await admin.put(url, { changes: { originalCurrency: 'USD' }, version: tx.version });
    expect(saved.status).toBe(200);
    expect((await admin.get(url)).data.originalCurrency).toBe('USD');
    const cleared = await admin.put(url, { changes: { originalCurrency: null }, version: saved.data.data.version });
    expect(cleared.status).toBe(200);
    expect((await admin.get(url)).data.originalCurrency).toBeNull();
  });
  it('修改接口必须带版本号', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const tx = (await admin.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '午饭' })).data.data;
    const r = await admin.put(`/api/transactions/${tx.id}`, { changes: { note: 'a' } });
    expect([r.status, r.data.error.field]).toEqual([422, 'version']);
    expect((await admin.del(`/api/transactions/${tx.id}`)).status).toBe(422);
    expect((await admin.put(`/api/accounts/${acc.id}`, { changes: { name: 'x' } })).status).toBe(422);
  });
  async function newSub(admin: Client) {
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const sub = (await admin.post('/api/subscriptions', { name: '哔哩哔哩', amount: 1500, currency: 'CNY', accountId: acc.id, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } })).data.data;
    return (await admin.get(`/api/subscriptions/${sub.id}`)).data;
  }
  it('订阅核对的接口已删除：手动关联、取消关联、候选交易、按实际扣费更新价格都是 404', async () => {
    const admin = await setupAdmin();
    const sub = await newSub(admin);
    const period = sub.periods[0];
    expect((await admin.post(`/api/periods/${period.id}/link`, { txId: 'x' })).status).toBe(404);
    expect((await admin.post(`/api/periods/${period.id}/unlink`, {})).status).toBe(404);
    expect((await admin.get(`/api/periods/${period.id}/candidates`)).status).toBe(404);
    expect((await admin.post(`/api/subscriptions/${sub.id}/update-price`, { version: sub.version })).status).toBe(404);
  });
  it('标记已支付与撤销：今天扣费的期标记后记一笔、变为已记账；撤销后回到今天扣费；不能标记的期返回 422', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const created = await admin.post('/api/subscriptions', { name: '哔哩哔哩', amount: 1500, currency: 'CNY', accountId: acc.id, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, autoPost: false });
    expect(created.status).toBe(200);
    const periodOf = async (due: string) => {
      const r = await admin.get(`/api/subscriptions/${created.data.data.id}`);
      expect(r.status).toBe(200);
      return r.data.periods.find((p: { due: string }) => p.due === due);
    };
    const today = await periodOf('2026-12-05');
    const marked = await admin.post(`/api/periods/${today.id}/mark-paid`);
    expect([marked.status, marked.data.ok]).toEqual([200, true]);
    expect(await periodOf('2026-12-05')).toMatchObject({ status: 'paid', canUndoPaid: true });
    const txs = (await admin.get('/api/transactions')).data.items;
    expect(txs.map((x: { source: string; amount: number }) => [x.source, x.amount])).toEqual([['subscription-paid', 1500]]);
    const undone = await admin.post(`/api/periods/${today.id}/unmark-paid`);
    expect([undone.status, undone.data.ok]).toEqual([200, true]);
    expect(await periodOf('2026-12-05')).toMatchObject({ status: 'due', canMarkPaid: true });
    const far = await periodOf('2027-01-05');
    expect((await admin.post(`/api/periods/${far.id}/mark-paid`)).status).toBe(422);
    expect((await admin.post(`/api/periods/${far.id}/unmark-paid`)).status).toBe(422);
    // 别人的账本里的期：找不到，不记账
    const bob = await userVia(admin, 'bob');
    expect((await bob.post(`/api/periods/${today.id}/mark-paid`)).status).toBe(404);
    expect((await bob.post(`/api/periods/${today.id}/unmark-paid`)).status).toBe(404);
    expect((await admin.get('/api/transactions')).data.items).toEqual([]);
    expect(await periodOf('2026-12-05')).toMatchObject({ status: 'due', canMarkPaid: true });
  });
  it('总览即将扣费：已到期未付的期排最前，合计只算今天及以后的期；订阅列表按下次扣费排序', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const add = (name: string, startDate: string, amount: number) =>
      admin.post('/api/subscriptions', { name, amount, currency: 'CNY', accountId: acc.id, startDate, cycle: { unit: 'month', every: 1 }, autoPost: false });
    expect((await add('今天扣', '2026-12-05', 1500)).status).toBe(200);
    expect((await add('已到期', '2026-12-01', 800)).status).toBe(200);
    const overview = await admin.get('/api/overview');
    expect(overview.status).toBe(200);
    expect(overview.data.upcoming.slice(0, 2).map((v: { name: string; due: string; status: string }) => [v.name, v.due, v.status]))
      .toEqual([['已到期', '2026-12-01', 'expired'], ['今天扣', '2026-12-05', 'due']]);
    expect(overview.data.upcoming[0].canMarkPaid).toBe(true);
    expect(overview.data.upcomingTotal).toBe(1500 + 800); // 12 月 5 日与 1 月 1 日两期；12 月 1 日已到期不算
    const list = await admin.get('/api/subscriptions');
    expect(list.status).toBe(200);
    expect(list.data.items.map((x: { name: string; next: { due: string } | null }) => [x.name, x.next?.due])).toEqual([['已到期', '2026-12-01'], ['今天扣', '2026-12-05']]);
  });
  it('订阅的动作接口用旧版本号返回 409，订阅不变', async () => {
    const admin = await setupAdmin();
    const sub = await newSub(admin);
    expect((await admin.put(`/api/subscriptions/${sub.id}`, { changes: { note: '改过' }, version: sub.version })).status).toBe(200);
    const before = (await admin.get(`/api/subscriptions/${sub.id}`)).data;
    for (const [url, b] of [
      [`/api/subscriptions/${sub.id}/status`, { status: 'no-renew' }],
      [`/api/subscriptions/${sub.id}/status`, { status: 'cancelled' }],
    ] as const) {
      const r = await admin.post(url, { ...b, version: sub.version });
      expect([url, b, r.status]).toEqual([url, b, 409]);
    }
    expect((await admin.post(`/api/subscriptions/${sub.id}/status`, { status: 'no-renew', version: before.version })).status).toBe(200);
    const paused = (await admin.get(`/api/subscriptions/${sub.id}`)).data;
    expect((await admin.post(`/api/subscriptions/${sub.id}/status`, { status: 'active', version: before.version })).status).toBe(409);
    expect((await admin.get(`/api/subscriptions/${sub.id}`)).data).toMatchObject({ status: 'no-renew', amount: 1500, version: paused.version });
  });
  it('订阅的动作接口必须带版本号，用当前版本号照常可用', async () => {
    const admin = await setupAdmin();
    const sub = await newSub(admin);
    for (const [url, b] of [
      [`/api/subscriptions/${sub.id}/status`, { status: 'no-renew' }],
      [`/api/subscriptions/${sub.id}/status`, { status: 'cancelled' }],
      [`/api/subscriptions/${sub.id}/status`, { status: 'active' }],
    ] as const) {
      const r = await admin.post(url, b);
      expect([url, b, r.status, r.data.error?.field]).toEqual([url, b, 422, 'version']);
    }
    expect((await admin.get(`/api/subscriptions/${sub.id}`)).data).toMatchObject({ status: 'active', amount: 1500, version: sub.version });
    // 退订后的「恢复」撤销按钮用退订接口返回的新版本号
    const cancelled = await admin.post(`/api/subscriptions/${sub.id}/status`, { status: 'cancelled', version: sub.version });
    expect([cancelled.status, cancelled.data.data.status]).toEqual([200, 'cancelled']);
    expect((await admin.post(`/api/subscriptions/${sub.id}/status`, { status: 'active', version: cancelled.data.data.version })).status).toBe(200);
    expect((await admin.get(`/api/subscriptions/${sub.id}`)).data.status).toBe('active');
  });
  it('规则错误带字段名', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const r = await admin.post('/api/transactions', { kind: 'expense', amount: 0, accountId: acc.id });
    expect([r.status, r.data.error]).toEqual([422, { message: '金额要大于 0', field: 'amount' }]);
  });
});

describe('导入疑似重复：用导入的这条替换', () => {
  it('指向订阅交易时替换成功，这一期仍是已记账；指向手动记账、别人的草稿被拒绝', async () => {
    const admin = await setupAdmin();
    const acc = (await admin.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
    const sub = (await admin.post('/api/subscriptions', { name: '哔哩哔哩', amount: 1500, currency: 'CNY', accountId: acc.id, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } })).data.data;
    expect((await admin.post('/api/transactions', { kind: 'expense', amount: 3300, accountId: acc.id, merchantName: '午饭', date: '2026-12-04' })).status).toBe(200);
    const me = (await admin.get('/api/me')).data;
    const L = new LedgerService(deps.db, { ledgerId: ledgerOf(deps.db, me.user.id).id, userId: me.user.id, today: () => '2026-12-05' });
    L.runDaily();
    L.mapPayMethod('alipay', '余额', acc.id);
    L.addMerchant({ name: '哔哩哔哩', categoryId: L.categoryIdByKey('digital-cloud') });
    const base = { direction: '支出', goods: '', payMethod: '余额', status: '交易成功', txType: '', note: '', raw: {} };
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [
      { ...base, line: 1, time: '2026-12-06 09:00:00', counterparty: '哔哩哔哩', amount: 1500, platformTxId: 'B-1', merchantOrderId: 'MB-1' },
      { ...base, line: 2, time: '2026-12-04 12:00:00', counterparty: '午饭', amount: 3300, platformTxId: 'B-2', merchantOrderId: 'MB-2' },
    ] });
    const list = await admin.get('/api/drafts');
    expect(list.status).toBe(200);
    const items = list.data.items as { id: string; payload: { merchantName: string }; duplicateOf: { canReplace: boolean } | null }[];
    const bili = items.find((d) => d.payload.merchantName === '哔哩哔哩')!;
    const lunch = items.find((d) => d.payload.merchantName === '午饭')!;
    expect([bili.duplicateOf?.canReplace, lunch.duplicateOf?.canReplace]).toEqual([true, false]);
    const bob = await userVia(admin, 'bob');
    expect((await bob.post(`/api/drafts/${bili.id}/duplicate`, { decision: 'replace' })).status).toBe(404);
    const rejected = await admin.post(`/api/drafts/${lunch.id}/duplicate`, { decision: 'replace' });
    expect(rejected.status).toBe(422);
    expect(rejected.data.error.message).toBe('只有与订阅记的那笔疑似重复时，才能用导入的这条替换');
    const replaced = await admin.post(`/api/drafts/${bili.id}/duplicate`, { decision: 'replace' });
    expect([replaced.status, replaced.data.ok]).toEqual([200, true]);
    const txs = (await admin.get('/api/transactions')).data.items as { id: string; source: string; date: string }[];
    expect(txs.map((x) => [x.source, x.date]).sort()).toEqual([['alipay', '2026-12-06'], ['manual', '2026-12-04']]);
    const period = (await admin.get(`/api/subscriptions/${sub.id}`)).data.periods.find((p: { due: string }) => p.due === '2026-12-05');
    expect(period).toMatchObject({ status: 'paid', matchedTxId: txs.find((x) => x.source === 'alipay')!.id });
  });
});

describe('账单上传', () => {
  const csv = iconv.encode([
    '------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------',
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    '2026-12-04 19:42:10,餐饮美食,美团外卖,x,黄焖鸡米饭,支出,36.80,余额,交易成功,2026120422001400001\t,T1\t,,',
    '2026-12-02 10:00:00,充值缴费,一卡通充值,/,一卡通,支出,50.00,余额,交易关闭,2026120222001500009\t,\t,,',
  ].join('\r\n'), 'gb18030');
  const form = (bytes: Uint8Array, name = '支付宝交易明细.csv') => {
    const f = new FormData();
    f.append('file', new Blob([new Uint8Array(bytes)]), name);
    return f;
  };
  it('预览 → 导入 → 原始文件只能自己下载 → 撤销后删除原始文件', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const preview = await admin.post('/api/imports/preview', form(csv));
    expect(preview.data).toMatchObject({ platform: 'alipay', format: 'alipay-app-csv', rowCount: 2, toDrafts: 1, skippedClosed: 1, skippedDuplicate: 0 });
    // 交易样例只含将进草稿箱的那一行，金额以分为单位
    expect(preview.data.sample).toEqual([{ merchantName: '美团外卖', amount: 3680, currency: 'CNY', date: '2026-12-04', kind: 'expense' }]);
    const imp = await admin.post('/api/imports', form(csv));
    expect(imp.status).toBe(200);
    const again = await admin.post('/api/imports', form(csv));
    expect(again.data.data).toMatchObject({ draftCount: 0, skippedDuplicate: 1 });
    const batchId = imp.data.data.batchId;
    const file = await admin.get(`/api/imports/${batchId}/file`);
    expect(file.status).toBe(200);
    expect((await bob.get(`/api/imports/${batchId}/file`)).status).toBe(404);
    expect((await admin.post(`/api/imports/${batchId}/undo`)).data.message).toMatch(/^已撤销/);
    expect((await admin.get(`/api/imports/${batchId}/file`)).status).toBe(404);
  });
  it('金额写错的行：预览与导入结果都报告格式不对被跳过的行数，其余行照常导入', async () => {
    const admin = await setupAdmin();
    const bad = iconv.encode([
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
      '2026-12-04 19:42:10,餐饮美食,美团外卖,x,黄焖鸡米饭,支出,36.80,余额,交易成功,2026120422001400001\t,T1\t,,',
      '2026-12-04 12:00:00,餐饮美食,麦当劳,x,汉堡,支出,三十元,余额,交易成功,2026120422001400002\t,\t,,',
      '',
    ].join('\r\n'), 'gb18030');
    const preview = await admin.post('/api/imports/preview', form(bad));
    expect(preview.data).toMatchObject({ rowCount: 1, toDrafts: 1, skippedMalformed: 1 });
    const imp = await admin.post('/api/imports', form(bad));
    expect(imp.data.data).toMatchObject({ draftCount: 1, skippedMalformed: 1 });
    expect(imp.data.message).toBe('已导入「支付宝交易明细.csv」：1 条进入草稿箱，跳过 1 行格式不对');
  });
  it('超过大小上限或无法识别的文件被拒绝', async () => {
    const admin = await setupAdmin();
    expect((await admin.post('/api/imports', form(new Uint8Array(2 * 1024 * 1024)))).status).toBe(413);
    const bad = await admin.post('/api/imports', form(new TextEncoder().encode('hello'), 'x.csv'));
    expect([bad.status, bad.data.error.message]).toEqual([422, '无法识别的账单文件：请上传支付宝 App/网页 CSV 或微信 CSV/XLSX']);
  });
});

describe('请求体大小上限', () => {
  const big = 'x'.repeat(70 * 1024);
  /** 不带 Content-Length 的流式请求体：每块 16 KB、最多 200 块（约 3 MB），记录服务端实际读了几块 */
  const streamReq = (url: string) => {
    let pulled = 0;
    const chunk = new TextEncoder().encode('x'.repeat(16 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        pulled++;
        if (pulled > 200) ctrl.close();
        else ctrl.enqueue(chunk);
      },
    });
    const res = app.request(url, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit);
    return { res, pulled: () => pulled };
  };
  it('未登录接口的超大请求体返回 413，且不读完整个请求体', async () => {
    const admin = await setupAdmin();
    const token = (await admin.post('/api/admin/invites', { hours: 24 })).data.token as string;
    for (const url of ['/api/auth/login', '/api/setup', `/api/invites/${token}/accept`]) {
      expect((await new Client().post(url, { username: 'bob', password: big })).status, url).toBe(413);
      const s = streamReq(url);
      expect((await s.res).status, url).toBe(413);
      expect(s.pulled(), url).toBeLessThan(10);
    }
  });
  it('已被限流的 IP 再登录直接 429，不解析请求体', async () => {
    const c = new Client();
    for (let i = 0; i < 5; i++) await c.post('/api/auth/login', { username: `nobody${i}`, password: 'wrong password!' });
    const r = await app.request('/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{不是 JSON' });
    expect(r.status).toBe(429);
  });
  it('恢复接口保留更大的上限', async () => {
    const admin = await setupAdmin();
    const r = await admin.post('/api/export/restore', { padding: big });
    expect(r.status).not.toBe(413);
  });
});

describe('请求体格式', () => {
  it('JSON 请求体是 null 时返回 400', async () => {
    const admin = await setupAdmin();
    for (const [client, method, url] of [
      [new Client(), 'POST', '/api/auth/login'],
      [admin, 'PUT', '/api/me/settings'],
      [admin, 'PUT', '/api/accounts/x'],
    ] as const) {
      const r = await client.req(method, url, null);
      expect([r.status, r.data], url).toEqual([400, { error: { message: '请求格式不对' } }]);
    }
  });
});

describe('关闭两步验证', () => {
  const PW = 'bob password 123';
  const codeNow = (secret: string) => totpAt(secret, Math.floor(nowMs / 30000));
  async function bobWithTotp() {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const { secret } = (await bob.post('/api/me/totp/setup')).data;
    expect((await bob.post('/api/me/totp/enable', { code: codeNow(secret) })).status).toBe(200);
    nowMs += 30000;
    return { bob, secret };
  }
  it('连续输错验证码 5 次后被限流，正确的验证码也要等锁定结束', async () => {
    const { bob, secret } = await bobWithTotp();
    for (let i = 0; i < 5; i++) expect((await bob.post('/api/me/totp/disable', { password: PW, code: '000000' })).status).toBe(422);
    expect((await bob.post('/api/me/totp/disable', { password: PW, code: codeNow(secret) })).status).toBe(429);
    expect((await bob.get('/api/me')).data.user.totpEnabled).toBe(true);
    nowMs += 15 * 60e3;
    expect((await bob.post('/api/me/totp/disable', { password: PW, code: codeNow(secret) })).status).toBe(200);
    expect((await bob.get('/api/me')).data.user.totpEnabled).toBe(false);
  });
  it('不带当前密码或密码错误被拒绝', async () => {
    const { bob, secret } = await bobWithTotp();
    const none = await bob.post('/api/me/totp/disable', { code: codeNow(secret) });
    expect([none.status, none.data.error.field]).toEqual([422, 'password']);
    const wrong = await bob.post('/api/me/totp/disable', { password: 'not my password', code: codeNow(secret) });
    expect([wrong.status, wrong.data.error.field]).toEqual([422, 'password']);
    expect((await bob.get('/api/me')).data.user.totpEnabled).toBe(true);
  });
  it('两步验证未开启时同样校验当前密码，密码错计入失败次数', async () => {
    const admin = await setupAdmin();
    const bob = await userVia(admin, 'bob');
    const wrong = await bob.post('/api/me/totp/disable', { password: 'not my password', code: '000000' });
    expect([wrong.status, wrong.data.error?.field]).toEqual([422, 'password']);
    for (let i = 0; i < 4; i++) await bob.post('/api/me/totp/disable', { password: 'not my password', code: '000000' });
    expect((await bob.post('/api/me/totp/disable', { password: PW, code: '000000' })).status).toBe(429);
  });
  it('关闭成功后同账号的其他会话失效，当前会话仍有效', async () => {
    const { bob, secret } = await bobWithTotp();
    const other = new Client();
    expect((await other.post('/api/auth/login', { username: 'bob', password: PW, code: codeNow(secret) })).status).toBe(200);
    nowMs += 30000;
    expect((await bob.post('/api/me/totp/disable', { password: PW, code: codeNow(secret) })).status).toBe(200);
    expect((await other.get('/api/me')).status).toBe(401);
    expect((await bob.get('/api/me')).status).toBe(200);
  });
});

describe('会话续期', () => {
  it('续期的那次请求响应里带新的 Cookie，有效期从这次请求起算', async () => {
    const admin = await setupAdmin();
    const token = admin.cookie;
    // 一小时内不续期，不重发 Cookie
    nowMs += 10 * 60e3;
    expect((await admin.get('/api/me')).headers.get('set-cookie')).toBeNull();
    nowMs += 29 * 86400e3;
    const renewed = await admin.get('/api/me');
    const cookie = renewed.headers.get('set-cookie')!;
    expect(cookie.split(';')[0]).toBe(token);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).toMatch(/HttpOnly/i);
    // 登录满 30 天后仍然有效（数据库里的过期时间也从续期那次起算）
    nowMs += 2 * 86400e3;
    expect((await admin.get('/api/me')).status).toBe(200);
  });
});

describe('交易查询：来源、类型可多选', () => {
  // 三个来源，各有支出、收入，信用卡上再有一笔退款（退款经草稿确认入账）
  async function seed() {
    const admin = await setupAdmin();
    const acc = async (name: string, type: string) => (await admin.post('/api/accounts', { name, type, currency: 'CNY' })).data.data.id as string;
    const card = await acc('招行信用卡', 'credit');
    const debit = await acc('建行储蓄卡', 'debit');
    const cash = await acc('现金', 'cash');
    const cats = (await admin.get('/api/categories')).data.items as { id: string; name: string }[];
    const coffee = cats.find((c) => c.name === '咖啡茶饮')!.id;
    const add = async (kind: 'expense' | 'income', accountId: string, merchantName: string, amount: number, date: string, categoryId?: string) =>
      expect((await admin.post('/api/transactions', { kind, amount, accountId, merchantName, date, categoryId })).status).toBe(200);
    await add('expense', card, '盒马', 26800, '2026-11-28');
    await add('expense', card, '咖啡', 1800, '2026-12-02', coffee);
    await add('income', card, '返现', 500, '2026-12-01');
    await add('expense', debit, '盒马', 4500, '2026-12-03');
    await add('income', debit, '工资', 1000000, '2026-12-01');
    await add('expense', cash, '早餐', 800, '2026-12-03');
    const me = (await admin.get('/api/me')).data;
    const L = new LedgerService(deps.db, { ledgerId: ledgerOf(deps.db, me.user.id).id, userId: me.user.id, today: () => '2026-12-05' });
    const draft = L.submitTransactionDraft('manual', { kind: 'refund', amount: 1800, date: '2026-12-04', accountId: card, merchantName: '盒马 退款' });
    expect(draft.ok).toBe(true);
    expect((await admin.post(`/api/drafts/${draft.data!.id}/confirm`)).status).toBe(200);
    const names = async (qs: string) => {
      const r = await admin.get(`/api/transactions?${qs}`);
      expect(r.status).toBe(200);
      return (r.data.items as { merchantName: string }[]).map((x) => x.merchantName).sort();
    };
    const merchants = (await admin.get('/api/merchants')).data.items as { id: string; name: string }[];
    const hema = merchants.find((m) => m.name === '盒马')!.id;
    return { card, debit, cash, coffee, hema, names };
  }
  it('多个来源：只返回这几个来源的交易；不传来源为全部', async () => {
    const { card, debit, names } = await seed();
    expect(await names(`accountId=${card}&accountId=${debit}`)).toEqual(['咖啡', '工资', '盒马', '盒马', '盒马 退款', '返现']);
    expect(await names(`accountId=${debit}`)).toEqual(['工资', '盒马']);
    expect(await names('')).toHaveLength(7);
  });
  it('多个类型：支出与退款一起查，不含收入；不传类型为全部', async () => {
    const { names } = await seed();
    expect(await names('kind=expense&kind=refund')).toEqual(['咖啡', '早餐', '盒马', '盒马', '盒马 退款']);
    expect(await names('kind=income')).toEqual(['工资', '返现']);
  });
  it('多来源、多类型与关键词、日期、分类、商户、金额组合生效', async () => {
    const { card, debit, cash, coffee, hema, names } = await seed();
    const both = `accountId=${card}&accountId=${debit}`;
    expect(await names(`${both}&kind=expense&kind=refund&keyword=${encodeURIComponent('盒马')}`)).toEqual(['盒马', '盒马', '盒马 退款']);
    expect(await names(`${both}&kind=expense&kind=refund&from=2026-12-01&to=2026-12-31`)).toEqual(['咖啡', '盒马', '盒马 退款']);
    expect(await names(`${both}&kind=expense&min=2000&max=30000`)).toEqual(['盒马', '盒马']);
    expect(await names(`${both}&kind=expense&kind=income&categoryId=${coffee}`)).toEqual(['咖啡']);
    expect(await names(`accountId=${debit}&accountId=${cash}&kind=expense&merchantId=${hema}`)).toEqual(['盒马']);
    expect(await names(`accountId=${cash}&accountId=${debit}&kind=expense&from=2026-12-03&to=2026-12-03`)).toEqual(['早餐', '盒马']);
  });
});

describe('个人设置：液态玻璃色调', () => {
  it('新用户默认清透；接受清透、蓝、暖灰三个值并保存在账号上', async () => {
    const admin = await setupAdmin();
    const r0 = await admin.get('/api/me');
    expect(r0.status).toBe(200);
    expect(r0.data.settings.glassTint).toBe('clear');
    for (const v of ['blue', 'warm', 'clear']) {
      const r = await admin.put('/api/me/settings', { glassTint: v });
      expect(r.status).toBe(200);
      expect(r.data.settings.glassTint).toBe(v);
      expect((await admin.get('/api/me')).data.settings.glassTint).toBe(v);
    }
  });
  it('其他值返回色调字段错误，原设置不变', async () => {
    const admin = await setupAdmin();
    expect((await admin.put('/api/me/settings', { glassTint: 'warm' })).status).toBe(200);
    for (const v of ['red', '', null, 1, 'Blue']) {
      const r = await admin.put('/api/me/settings', { glassTint: v });
      expect([r.status, r.data.error?.field]).toEqual([422, 'glassTint']);
    }
    expect((await admin.get('/api/me')).data.settings.glassTint).toBe('warm');
  });
});
