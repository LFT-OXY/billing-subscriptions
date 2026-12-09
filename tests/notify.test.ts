// 通知渠道（Bark）与推送投递：配置与测试消息经 createApp 的 /api 测；投递由调度器在指定时刻驱动，Bark 换成假服务器（注入 barkFetch）。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage } from 'node:http';
import { isIP, Socket, type AddressInfo, type LookupFunction } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type DB } from '../server/db/index.ts';
import { eq } from 'drizzle-orm';
import { ledgers, reminders } from '../server/db/schema.ts';
import { LedgerService } from '../server/services/ledger.ts';
import { createApp } from '../server/http/app.ts';
import { createScheduler } from '../server/jobs/scheduler.ts';
import { pinnedFetch } from '../server/services/notify-bark.ts';
import { settingsLink } from '../shared/settings.ts';

const ORIGIN = 'http://localhost';
const KEY = 'SecretDeviceKey123456';
const OFFICIAL = 'https://api.day.app';

/** 假 Bark 服务器：记录收到的请求，按剧本返回；汇率请求一律成功，免得混进提醒。
 * 模拟连接：调用方给了已检查的地址（第三个参数）就连那个地址，否则像普通 fetch 一样连接时再解析一次主机名，记在 connectedTo */
class FakeBark {
  pushes: { url: string; init?: RequestInit; body: Record<string, unknown>; connectedTo: string; pinned?: string[] | null }[] = [];
  /** 'ok' | 'bad-key' | 'down' | 'redirect' | 'network' */
  mode = 'ok';
  fetch = async (url: string, init?: RequestInit, pinned?: string[] | null): Promise<Response> => {
    if (url.includes('frankfurter')) return new Response(JSON.stringify({ rates: { '2026-12-04': { CNY: 7.1 } } }), { status: 200 });
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const connectedTo = pinned?.[0] ?? (isIP(host) ? host : (await resolveHost(host))[0]);
    this.pushes.push({ url, init, body: JSON.parse(String(init?.body ?? '{}')), connectedTo, pinned });
    if (this.mode === 'network') throw new TypeError('fetch failed');
    if (this.mode === 'redirect') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
    if (this.mode === 'bad-key') return new Response(JSON.stringify({ code: 400, message: `failed to get device token: ${KEY} not found`, timestamp: 1 }), { status: 400, headers: { 'content-type': 'application/json' } });
    if (this.mode === 'down') return new Response('oops', { status: 500 });
    return new Response(JSON.stringify({ code: 200, message: 'success', timestamp: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

let dir: string;
let db: DB;
let bark: FakeBark;
let app: ReturnType<typeof createApp>;
let nowMs: number;
let publicOrigin: string | undefined;
/** 假 DNS：主机名 → 地址；测试里可改，模拟 DNS 重绑定。afterResolve 在每次解析后调用，可在两次解析之间改记录 */
let dns: Record<string, string[]>;
let afterResolve: ((host: string) => void) | undefined;
const resolveHost = async (host: string) => {
  const r = dns[host];
  if (!r) throw new Error('ENOTFOUND');
  afterResolve?.(host);
  return r;
};

/** 为 false 时 createApp 不注入 barkFetch，Bark 走生产默认的出站连接 */
let injectBark: boolean;
function makeApp() {
  app = createApp({ db, config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024, publicOrigin }, now: () => new Date(nowMs), fetchImpl: (u, i) => bark.fetch(u, i), barkFetch: injectBark ? (u, i, pinned) => bark.fetch(u, i, pinned) : undefined, resolveHost });
}
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bs-notify-'));
  db = openDatabase(':memory:');
  bark = new FakeBark();
  nowMs = Date.parse('2026-12-05T02:00:00Z');
  publicOrigin = undefined;
  afterResolve = undefined;
  injectBark = true;
  dns = { 'api.day.app': ['93.184.216.34'], 'bark.example.com': ['93.184.216.35', '2606:2800:220:1::35'], localhost: ['127.0.0.1', '::1'] };
  makeApp();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

class Client {
  cookie = '';
  id = '';
  async req(method: string, url: string, body?: unknown) {
    const h: Record<string, string> = { origin: publicOrigin ?? ORIGIN };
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
    return { status: res.status, data: data as any, raw: JSON.stringify(data) };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b?: unknown) => this.req('POST', u, b ?? {});
  put = (u: string, b?: unknown) => this.req('PUT', u, b ?? {});
}
async function setupAdmin() {
  const admin = new Client();
  expect((await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' })).status).toBe(200);
  admin.id = (await admin.get('/api/me')).data.user.id;
  return admin;
}
async function userVia(admin: Client, username: string) {
  await admin.post('/api/admin/users', { username, password: `${username} password 123`, role: 'user' });
  const c = new Client();
  expect((await c.post('/api/auth/login', { username, password: `${username} password 123` })).status).toBe(200);
  c.id = (await c.get('/api/me')).data.user.id;
  return c;
}
/** 提醒中心新增一条提醒（与各业务模块写提醒的方式相同） */
function addReminder(userId: string, kind: string, title: string, link: string | null = '/subscriptions/x') {
  db.insert(reminders).values({ id: randomUUID(), userId, ledgerId: null, kind, refKey: `${kind}:${randomUUID()}`, title, link, tone: 'neutral' }).run();
}
const scheduler = () => createScheduler({ db, dataDir: dir, now: () => new Date(nowMs), fetchImpl: (u, i) => bark.fetch(u, i), barkFetch: (u, i, pinned) => bark.fetch(u, i, pinned), publicOrigin, sleep: async () => {}, resolveHost });
const bark$ = async (c: Client) => {
  const r = await c.get('/api/notify');
  expect(r.status).toBe(200);
  expect(r.data.channels).toBeTypeOf('object');
  return r.data.channels.bark as any;
};
const remindersOf = async (c: Client) => {
  const r = await c.get('/api/reminders');
  expect(r.status).toBe(200);
  return r.data.items as { kind: string; title: string; link: string | null }[];
};
const USER_TYPES = ['due', 'trial', 'auto-posted', 'fx-failed'];

describe('Bark 渠道配置', () => {
  it('未配置时没有 Bark 渠道；保存后服务器默认官方地址、5 类（成员 4 类）开关默认全开、key 不回显', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    expect(await bark$(u)).toBeNull();
    const saved = await u.put('/api/notify/bark', { server: '', deviceKey: KEY });
    expect(saved.status).toBe(200);
    expect(saved.raw).not.toContain(KEY);
    const r = await u.get('/api/notify');
    expect(r.raw).not.toContain(KEY);
    expect(r.data.types).toEqual(USER_TYPES);
    const b = r.data.channels.bark;
    expect(b).toMatchObject({ status: 'enabled', server: OFFICIAL, keySet: true, failCount: 0 });
    expect(Object.entries(b.types).filter(([, on]) => on).map(([k]) => k)).toEqual(USER_TYPES);
    // 管理员多一类「备份失败」
    const a = await admin.get('/api/notify');
    expect(a.data.types).toEqual([...USER_TYPES, 'backup-failed']);
  });
  it('地址只收 http/https、不带账号密码；首次保存必须填 key；之后只改地址时保留原 key', async () => {
    const u = await setupAdmin();
    for (const server of ['ftp://bark.example.com', 'https://user:pass@bark.example.com', 'not a url', 'javascript:alert(1)']) {
      const r = await u.put('/api/notify/bark', { server, deviceKey: KEY });
      expect(r.status).toBe(422);
      expect(r.data.error.field).toBe('server');
    }
    const noKey = await u.put('/api/notify/bark', { server: OFFICIAL });
    expect(noKey.status).toBe(422);
    expect(noKey.data.error.field).toBe('deviceKey');
    expect((await u.put('/api/notify/bark', { server: OFFICIAL, deviceKey: KEY })).status).toBe(200);
    expect((await u.put('/api/notify/bark', { server: 'http://192.168.1.20:8080/' })).status).toBe(422);
    expect((await u.put('/api/admin/notify', { allowPrivateBark: true })).status).toBe(200);
    expect((await u.put('/api/notify/bark', { server: 'http://192.168.1.20:8080/' })).status).toBe(200);
    expect(await bark$(u)).toMatchObject({ server: 'http://192.168.1.20:8080', keySet: true });
    expect((await u.post('/api/notify/bark/test')).status).toBe(200);
    expect(bark.pushes.at(-1)!.url).toBe('http://192.168.1.20:8080/push');
    expect(bark.pushes.at(-1)!.body.device_key).toBe(KEY);
  });
});

describe('发送测试消息', () => {
  it('成功时当场返回成功；推送发往配置的服务器，group 固定「账单订阅」，不跟随跳转', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(bark.pushes).toHaveLength(1);
    expect(bark.pushes[0].url).toBe(`${OFFICIAL}/push`);
    expect(bark.pushes[0].body).toMatchObject({ device_key: KEY, group: '账单订阅' });
    expect(bark.pushes[0].init?.redirect).toBe('manual');
  });
  it('失败时返回可读原因（不含 key），且不计入连续失败次数', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    for (const mode of ['bad-key', 'down', 'network', 'redirect']) {
      bark.mode = mode;
      const r = await u.post('/api/notify/bark/test');
      expect(r.status).toBe(502);
      expect(r.data.error.field).toBe('test');
      expect(r.data.error.message).toMatch(/^测试消息发送失败：/);
      expect(r.raw).not.toContain(KEY);
    }
    expect(bark.pushes).toHaveLength(4); // 测试消息不重试
    expect(await bark$(u)).toMatchObject({ status: 'enabled', failCount: 0 });
  });
  it('还没配置时不能发送', async () => {
    const u = await setupAdmin();
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(422);
    expect(bark.pushes).toHaveLength(0);
  });
});

describe('推送投递', () => {
  it('启用后新增的提醒推送一次；启用前已有的不补推；重复跑调度不重复推', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    addReminder(u.id, 'trial', '启用前的旧提醒');
    await u.put('/api/notify/bark', { deviceKey: KEY });
    addReminder(u.id, 'due-tomorrow', 'Netflix 明天扣费 ¥68.00', '/subscriptions/abc');
    const s = scheduler();
    await s.tick();
    await s.tick();
    const mine = bark.pushes.filter((p) => p.body.body === 'Netflix 明天扣费 ¥68.00');
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toMatchObject({ device_key: KEY, group: '账单订阅', title: '订阅即将扣费' });
    expect(mine[0].body.url).toBeUndefined(); // 没配 PUBLIC_ORIGIN 不带链接
    expect(bark.pushes.some((p) => p.body.body === '启用前的旧提醒')).toBe(false);
    expect(bark.pushes.every((p) => p.url === `${OFFICIAL}/push`)).toBe(true);
  });
  it('配置了 PUBLIC_ORIGIN 时带跳转链接', async () => {
    publicOrigin = 'https://bill.example.com';
    makeApp();
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    addReminder(u.id, 'due-tomorrow', 'iCloud 明天扣费 ¥21.00', '/subscriptions/abc');
    await scheduler().tick();
    expect(bark.pushes.find((p) => p.body.body === 'iCloud 明天扣费 ¥21.00')!.body.url).toBe('https://bill.example.com/subscriptions/abc');
  });
  it('删掉的价格变化、宽限期、可能漏扣、还款日、余额校准不能再开关，库里残留的这几类提醒也不推送', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await u.put('/api/notify/bark', { deviceKey: KEY });
    for (const k of ['price-change', 'grace', 'repayment', 'calibrate']) {
      const r = await u.put('/api/notify/bark/types', { types: { [k]: false } });
      expect(r.status).toBe(422);
    }
    for (const k of ['price-change', 'grace', 'missed', 'repayment', 'calibrate']) addReminder(u.id, k, `旧类型 ${k}`);
    addReminder(u.id, 'trial', '试用转正提醒');
    await scheduler().tick();
    expect(bark.pushes.map((p) => p.body.body)).toEqual(['试用转正提醒']);
  });
  it('关闭某类提醒或停用渠道后不推送', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await u.put('/api/notify/bark', { deviceKey: KEY });
    expect((await u.put('/api/notify/bark/types', { types: { due: false } })).status).toBe(200);
    expect((await bark$(u)).types).toMatchObject({ due: false, trial: true });
    addReminder(u.id, 'due-tomorrow', 'iCloud 3 天后扣费 ¥21.00');
    addReminder(u.id, 'trial', '试用转正提醒');
    const s = scheduler();
    await s.tick();
    expect(bark.pushes.map((p) => p.body.body)).toEqual(expect.arrayContaining(['试用转正提醒']));
    expect(bark.pushes.some((p) => p.body.body === 'iCloud 3 天后扣费 ¥21.00')).toBe(false);
    expect((await u.put('/api/notify/bark/status', { enabled: false })).status).toBe(200);
    expect(await bark$(u)).toMatchObject({ status: 'disabled', keySet: true, server: OFFICIAL });
    addReminder(u.id, 'trial', '停用期间的提醒');
    await s.tick();
    expect(bark.pushes.some((p) => p.body.body === '停用期间的提醒')).toBe(false);
    // 重新启用：停用期间的提醒不补推，之后的照常推
    expect((await u.put('/api/notify/bark/status', { enabled: true })).status).toBe(200);
    addReminder(u.id, 'trial', '重新启用后的提醒');
    await s.tick();
    expect(bark.pushes.some((p) => p.body.body === '停用期间的提醒')).toBe(false);
    expect(bark.pushes.some((p) => p.body.body === '重新启用后的提醒')).toBe(true);
  });
  it('「备份失败」只推给管理员；成员没有这个开关，也不推', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await admin.put('/api/notify/bark', { deviceKey: 'AdminKey' });
    await u.put('/api/notify/bark', { deviceKey: KEY });
    expect((await bark$(u)).types['backup-failed']).toBeUndefined();
    addReminder(admin.id, 'backup-failed', '整库备份失败：磁盘已满', '/settings');
    addReminder(u.id, 'backup-failed', '成员不该收到的备份失败', '/settings');
    await scheduler().tick();
    expect(bark.pushes.filter((p) => p.body.body === '整库备份失败：磁盘已满').map((p) => p.body.device_key)).toEqual(['AdminKey']);
    expect(bark.pushes.some((p) => p.body.body === '成员不该收到的备份失败')).toBe(false);
  });
  it('调度器每天生成的提醒（明天扣费）同一轮里推送出去', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    const ledger = db.select().from(ledgers).where(eq(ledgers.ownerUserId, u.id)).get()!;
    const L = new LedgerService(db, { ledgerId: ledger.id, userId: u.id, today: () => '2026-12-05' });
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY' }).data!.id;
    L.addSubscription({ name: '视频会员', amount: 3000, currency: 'CNY', accountId: acc, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });
    await scheduler().tick();
    expect(bark.pushes.some((p) => p.body.title === '订阅即将扣费')).toBe(true);
  });
  it('没标记已支付的期每天推一次扣费提醒，过了扣费日照推；同一天多跑几轮不重复推', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    const ledger = db.select().from(ledgers).where(eq(ledgers.ownerUserId, u.id)).get()!;
    const L = new LedgerService(db, { ledgerId: ledger.id, userId: u.id, today: () => '2026-12-05' });
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY' }).data!.id;
    L.addSubscription({ name: '视频会员', amount: 3000, currency: 'CNY', accountId: acc, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 }, autoPost: false });
    const s = scheduler();
    for (let i = 0; i < 3; i++) {
      await s.tick();
      await s.tick();
      nowMs += 86_400_000;
    }
    expect(bark.pushes.filter((p) => p.body.title === '订阅即将扣费').map((p) => p.body.body)).toEqual([
      '视频会员 明天扣费 ¥30.00', '视频会员 今天扣费 ¥30.00', '视频会员 已过扣费日 1 天，还没标记已支付 ¥30.00',
    ]);
  });
});

describe('失败重试与自动停用', () => {
  it('失败重试 3 次仍失败：提醒中心出现「推送失败」并计一次连续失败；这条提醒本身不推送', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    const s = scheduler();
    await s.tick(); // 先把每日提醒推掉
    bark.pushes = [];
    bark.mode = 'down';
    addReminder(u.id, 'trial', '会失败的提醒');
    await s.tick();
    expect(bark.pushes.filter((p) => p.body.body === '会失败的提醒')).toHaveLength(4);
    const rs = await remindersOf(u);
    expect(rs.filter((r) => r.kind === 'push-failed')).toHaveLength(1);
    expect(rs.find((r) => r.kind === 'push-failed')!.title).toContain('Bark');
    expect(rs.find((r) => r.kind === 'push-failed')!.title).toContain('已重试 3 次');
    // 点提醒直接到设置页「通知」组
    expect(rs.find((r) => r.kind === 'push-failed')!.link).toBe('/settings?section=notify');
    expect(rs.find((r) => r.kind === 'push-failed')!.link).toBe(settingsLink('notify'));
    expect(await bark$(u)).toMatchObject({ status: 'enabled', failCount: 1 });
    bark.mode = 'ok';
    bark.pushes = [];
    await s.tick();
    expect(bark.pushes).toHaveLength(0); // 「推送失败」只进提醒中心
  });
  it('连续失败 5 次自动停用并写提醒；成功一次清零；重新启用清零计数', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    const s = scheduler();
    await s.tick();
    bark.mode = 'bad-key';
    for (let i = 0; i < 4; i++) addReminder(u.id, 'trial', `失败 ${i}`);
    await s.tick();
    expect(await bark$(u)).toMatchObject({ status: 'enabled', failCount: 4 });
    bark.mode = 'ok';
    addReminder(u.id, 'trial', '成功的一条');
    await s.tick();
    expect(await bark$(u)).toMatchObject({ status: 'enabled', failCount: 0 });
    bark.mode = 'bad-key';
    for (let i = 0; i < 6; i++) addReminder(u.id, 'trial', `再失败 ${i}`);
    await s.tick();
    const b = await bark$(u);
    expect(b).toMatchObject({ status: 'auto-disabled', failCount: 5, keySet: true });
    // 停用后第 6 条不再尝试
    expect(bark.pushes.some((p) => p.body.body === '再失败 5')).toBe(false);
    const rs = await remindersOf(u);
    expect(rs.filter((r) => r.kind === 'channel-auto-disabled')).toHaveLength(1);
    expect(rs.find((r) => r.kind === 'channel-auto-disabled')!.link).toBe(settingsLink('notify'));
    bark.mode = 'ok';
    bark.pushes = [];
    await s.tick();
    expect(bark.pushes).toHaveLength(0);
    expect((await u.put('/api/notify/bark/status', { enabled: true })).status).toBe(200);
    expect(await bark$(u)).toMatchObject({ status: 'enabled', failCount: 0 });
  });
  it('日志里没有 device key', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { lines.push(a.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...a) => { lines.push(a.join(' ')); });
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { deviceKey: KEY });
    bark.mode = 'bad-key';
    addReminder(u.id, 'trial', '失败');
    await scheduler().tick();
    await u.post('/api/notify/bark/test');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(KEY);
  });
});

describe('导出与恢复', () => {
  it('全量导出含类型开关、不含 device key；恢复后 Bark 停用待重填 key，结果提示这一点', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await a.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: KEY });
    await a.put('/api/notify/bark/types', { types: { 'auto-posted': false } });
    const dump = await a.get('/api/export/json');
    expect(dump.status).toBe(200);
    expect(dump.raw).not.toContain(KEY);
    expect(dump.data.notify).toEqual([{ type: 'bark', server: 'https://bark.example.com', types: expect.objectContaining({ 'auto-posted': false, trial: true }) }]);

    const b = await userVia(admin, 'bob');
    const r = await b.post('/api/export/restore', dump.data);
    expect(r.status).toBe(200);
    expect(r.data.message).toContain('Bark');
    const ch = await bark$(b);
    expect(ch).toMatchObject({ status: 'disabled', keySet: false, server: 'https://bark.example.com' });
    expect(ch.types).toMatchObject({ 'auto-posted': false, trial: true });
    // 没填 key 不能启用，填了之后可以
    const en = await b.put('/api/notify/bark/status', { enabled: true });
    expect(en.status).toBe(422);
    expect(en.data.error.field).toBe('deviceKey');
    await b.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: 'NewKey' });
    expect((await b.put('/api/notify/bark/status', { enabled: true })).status).toBe(200);
  });
  it('恢复文件里的渠道数据不合法时整份拒绝', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const dump = (await a.get('/api/export/json')).data;
    const b = await userVia(admin, 'bob');
    for (const notify of [[{ type: 'bark', server: 'ftp://x', types: {} }], [{ type: 'email', server: OFFICIAL, types: {} }], [{ type: 'bark', server: OFFICIAL, types: { trial: 'yes' } }], 'x']) {
      expect((await b.post('/api/export/restore', { ...dump, notify })).status).toBe(422);
    }
    expect(await bark$(b)).toBeNull();
  });
});

describe('内网地址', () => {
  it('默认拒绝内网、回环、链路本地地址（含 IPv6、IPv4 映射地址、解析到内网的主机名），字段错误可读', async () => {
    const u = await setupAdmin();
    dns['internal.example.com'] = ['93.184.216.36', '10.0.0.8'];
    for (const server of ['http://127.0.0.1:8080', 'http://10.1.2.3', 'http://172.16.0.1', 'http://192.168.0.2', 'http://169.254.169.254', 'http://100.64.0.1', 'http://0.0.0.0',
      'http://[::1]', 'http://[fd00::1]', 'http://[fe80::1]', 'http://[::ffff:127.0.0.1]', 'http://2130706433', 'http://localhost:8080', 'https://internal.example.com']) {
      const r = await u.put('/api/notify/bark', { server, deviceKey: KEY });
      expect(r.status, server).toBe(422);
      expect(r.data.error.field).toBe('server');
      expect(r.data.error.message).toContain('内网');
    }
    const nx = await u.put('/api/notify/bark', { server: 'https://no-such-host.example', deviceKey: KEY });
    expect(nx.status).toBe(422);
    expect(nx.data.error.field).toBe('server');
    expect(await bark$(u)).toBeNull();
    expect((await u.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: KEY })).status).toBe(200);
  });
  it('「允许内网 Bark 服务器」是全站设置，默认关，只有管理员能改', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    expect((await admin.get('/api/admin/notify')).data).toEqual({ allowPrivateBark: false });
    expect((await u.put('/api/admin/notify', { allowPrivateBark: true })).status).toBe(403);
    expect((await admin.put('/api/admin/notify', { allowPrivateBark: 'yes' })).status).toBe(422);
    expect((await u.put('/api/notify/bark', { server: 'http://192.168.1.20:8080', deviceKey: KEY })).status).toBe(422);
    expect((await admin.put('/api/admin/notify', { allowPrivateBark: true })).status).toBe(200);
    expect((await u.put('/api/notify/bark', { server: 'http://192.168.1.20:8080', deviceKey: KEY })).status).toBe(200);
    expect((await u.post('/api/notify/bark/test')).status).toBe(200);
    // 允许内网时不锁定地址，照常解析连接
    expect(bark.pushes.at(-1)?.pinned).toBeNull();
    // 再关掉：已保存的内网地址发送时被拒，不发出请求
    expect((await admin.put('/api/admin/notify', { allowPrivateBark: false })).status).toBe(200);
    bark.pushes = [];
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(502);
    expect(r.data.error.message).toContain('内网');
    expect(bark.pushes).toHaveLength(0);
  });
  it('保存后主机名改解析到内网（DNS 重绑定）：发送前再校验，测试消息与投递都不发出请求', async () => {
    const u = await setupAdmin();
    await u.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: KEY });
    dns['bark.example.com'] = ['169.254.169.254'];
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(502);
    expect(r.data.error.message).toContain('内网');
    addReminder(u.id, 'trial', '重绑定后的提醒');
    await scheduler().tick();
    expect(bark.pushes).toHaveLength(0);
    expect((await remindersOf(u)).some((x) => x.kind === 'push-failed')).toBe(true);
  });
  it('检查时解析到公网、连接时改解析到内网（DNS 重绑定间隙）：测试消息与投递都连到检查通过的公网地址，不连内网', async () => {
    const u = await setupAdmin();
    expect((await u.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: KEY })).status).toBe(200);
    // 每次检查解析完之后，记录立刻改成内网地址（TTL 极短的重绑定）；下一次检查前再恢复成公网
    const rebind = () => {
      afterResolve = (host) => {
        if (host === 'bark.example.com') dns[host] = ['10.0.0.8'];
      };
      dns['bark.example.com'] = ['93.184.216.35'];
    };
    rebind();
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(200);
    addReminder(u.id, 'trial', '重绑定间隙里的提醒');
    rebind();
    await scheduler().tick();
    expect(bark.pushes.map((p) => p.body.body)).toContain('重绑定间隙里的提醒');
    expect(bark.pushes.length).toBeGreaterThanOrEqual(2);
    for (const p of bark.pushes) {
      expect(p.connectedTo).toBe('93.184.216.35');
      expect(p.url).toBe('https://bark.example.com/push');
    }
  });
});

describe('Bark 出站连接（锁定已检查的地址）', () => {
  const servers: { close(): void }[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });
  const init = (signal?: AbortSignal): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}', redirect: 'manual', signal: signal ?? AbortSignal.timeout(5000) });
  async function httpServer(handler: (req: IncomingMessage, body: string, res: import('node:http').ServerResponse) => void) {
    const s = createHttpServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => handler(req, body, res));
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return (s.address() as AddressInfo).port;
  }

  it('连接锁定到给定地址、不再解析主机名；Host 头仍是原主机名，方法与内容照常发出', async () => {
    let seen: { host?: string; method?: string; body: string } | undefined;
    const port = await httpServer((req, body, res) => {
      seen = { host: req.headers.host, method: req.method, body };
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"code":200}');
    });
    // .invalid 永远解析不了：能连上只能是因为用了给定地址
    const res = await pinnedFetch(`http://bark-pin.invalid:${port}/push`, init(), ['127.0.0.1']);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"code":200}');
    expect(seen).toEqual({ host: `bark-pin.invalid:${port}`, method: 'POST', body: '{"a":1}' });
  });
  /** 接管发往 host 的 TCP 连接：记下连接时实际用的地址（锁定时是给定地址，没锁定时按假 DNS 现查），再把连接落到本机测试服务上，不发外网请求 */
  function interceptConnections(host: string) {
    const used: string[] = [];
    const fakeDnsLookup: LookupFunction = (h, o, cb) => {
      const r = dns[h];
      if (!r) return cb(Object.assign(new Error(`ENOTFOUND ${h}`), { code: 'ENOTFOUND' }), '');
      if (o.all) cb(null, r.map((address) => ({ address, family: isIP(address) })));
      else cb(null, r[0], isIP(r[0]));
    };
    const original = Socket.prototype.connect;
    vi.spyOn(Socket.prototype, 'connect').mockImplementation(function (this: Socket, ...args: unknown[]) {
      const first = args[0] as { host?: string; lookup?: LookupFunction } | [{ host?: string; lookup?: LookupFunction }];
      const opts = Array.isArray(first) ? first[0] : first;
      if (opts && typeof opts === 'object' && opts.host === host) {
        const resolve = opts.lookup ?? fakeDnsLookup;
        opts.lookup = (h, o, cb) => resolve(h, o, (err, addr) => {
          if (err) return cb(err, '');
          used.push(...(Array.isArray(addr) ? addr.map((a) => a.address) : [addr]));
          if (o.all) cb(null, [{ address: '127.0.0.1', family: 4 }]);
          else cb(null, '127.0.0.1', 4);
        });
      }
      return (original as (...a: unknown[]) => Socket).apply(this, args);
    });
    return used;
  }

  it('不给地址（允许内网时）照常在连接时解析主机名', async () => {
    const port = await httpServer((_req, _body, res) => res.writeHead(200).end('ok'));
    dns['bark-plain.invalid'] = ['10.1.2.3'];
    const used = interceptConnections('bark-plain.invalid');
    const res = await pinnedFetch(`http://bark-plain.invalid:${port}/push`, init(), null);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    expect(used).toEqual(['10.1.2.3']);
  });
  it('生产默认接线：未注入 barkFetch 时，检查时解析到 A、之后改解析到别的地址，测试消息实际连到 A', async () => {
    let seen: { host?: string; body: string } | undefined;
    const port = await httpServer((req, body, res) => {
      seen = { host: req.headers.host, body };
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"code":200,"message":"success"}');
    });
    const HOST = 'bark-rebind.invalid';
    injectBark = false;
    makeApp();
    const u = await setupAdmin();
    const rebind = () => {
      dns[HOST] = ['93.184.216.40'];
      afterResolve = (h) => {
        if (h === HOST) dns[h] = ['93.184.216.41'];
      };
    };
    rebind();
    expect((await u.put('/api/notify/bark', { server: `http://${HOST}:${port}`, deviceKey: KEY })).status).toBe(200);
    rebind();
    const used = interceptConnections(HOST);
    const r = await u.post('/api/notify/bark/test');
    expect(r.status).toBe(200);
    expect(used).toEqual(['93.184.216.40']);
    expect(seen?.host).toBe(`${HOST}:${port}`);
    expect(JSON.parse(seen?.body ?? '{}')).toMatchObject({ device_key: KEY });
    expect(bark.pushes).toHaveLength(0);
  });
  it('不跟随跳转：3xx 原样返回', async () => {
    const port = await httpServer((_req, _body, res) => res.writeHead(302, { location: 'http://169.254.169.254/' }).end());
    const res = await pinnedFetch(`http://bark-pin.invalid:${port}/push`, init(), ['127.0.0.1']);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://169.254.169.254/');
  });
  it('超时信号触发时请求以超时错误结束', async () => {
    const port = await httpServer(() => {});
    const err = await pinnedFetch(`http://bark-pin.invalid:${port}/push`, init(AbortSignal.timeout(100)), ['127.0.0.1']).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(['TimeoutError', 'AbortError']).toContain((err as Error).name);
  });
  it('HTTPS 连接锁定地址时 TLS 的 SNI 仍是原主机名（证书也按它校验）', async () => {
    let sni: string | undefined;
    const s = createTlsServer({ SNICallback: (name, cb) => { sni = name; cb(new Error('no cert in test')); } });
    s.on('tlsClientError', () => {});
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const port = (s.address() as AddressInfo).port;
    const err = await pinnedFetch(`https://bark-pin.invalid:${port}/push`, init(), ['127.0.0.1']).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(sni).toBe('bark-pin.invalid');
  });
});

describe('投递的健壮性', () => {
  it('删除了提醒表里最新的提醒（删除账号）之后，别的用户的新提醒照样推送', async () => {
    const admin = await setupAdmin();
    const b = await userVia(admin, 'bob');
    const a = await userVia(admin, 'alice');
    addReminder(b.id, 'trial', 'bob 的旧提醒');
    addReminder(a.id, 'trial', 'alice 的提醒 1');
    addReminder(a.id, 'trial', 'alice 的提醒 2');
    await b.put('/api/notify/bark', { deviceKey: KEY });
    expect((await admin.req('DELETE', `/api/admin/users/${a.id}`)).status).toBe(200);
    addReminder(b.id, 'trial', 'bob 删除账号后的新提醒');
    await scheduler().tick();
    expect(bark.pushes.filter((p) => p.body.body === 'bob 删除账号后的新提醒')).toHaveLength(1);
    expect(bark.pushes.some((p) => p.body.body === 'bob 的旧提醒')).toBe(false);
  });
  it('读响应时连接中断：这条按失败处理，同一轮里别的用户照常推送，调度不抛错', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    await a.put('/api/notify/bark', { deviceKey: 'AliceKey' });
    await b.put('/api/notify/bark', { deviceKey: 'BobKey' });
    const s = scheduler();
    await s.tick(); // 先把每日提醒推掉
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...x) => { lines.push(x.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...x) => { lines.push(x.join(' ')); });
    const inner = bark.fetch;
    bark.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.device_key !== 'AliceKey') return inner(url, init);
      bark.pushes.push({ url, init, body, connectedTo: '' });
      return new Response(new ReadableStream({ start(c) { c.error(new Error('socket hang up AliceKey')); } }), { status: 200 });
    };
    addReminder(a.id, 'trial', 'alice 的提醒');
    addReminder(b.id, 'trial', 'bob 的提醒');
    await expect(s.tick()).resolves.toBeUndefined();
    expect(bark.pushes.filter((p) => p.body.body === 'bob 的提醒')).toHaveLength(1);
    expect(bark.pushes.filter((p) => p.body.body === 'alice 的提醒')).toHaveLength(4);
    expect((await remindersOf(a)).some((x) => x.kind === 'push-failed')).toBe(true);
    expect(await bark$(a)).toMatchObject({ failCount: 1 });
    expect(lines.join('\n')).not.toContain('AliceKey');
  });
  it('适配器抛出意外异常时整轮不中断：记 error 日志（不含 key），这条投递标为失败', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    await a.put('/api/notify/bark', { deviceKey: 'AliceKey' });
    await b.put('/api/notify/bark', { deviceKey: 'BobKey' });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...x) => { errors.push(x.join(' ')); });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const inner = bark.fetch;
    bark.fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.device_key === 'AliceKey') return { get status(): number { throw new Error('boom AliceKey'); } } as unknown as Response;
      return inner(url, init);
    };
    addReminder(a.id, 'trial', 'alice 的提醒');
    addReminder(b.id, 'trial', 'bob 的提醒');
    await expect(scheduler().tick()).resolves.toBeUndefined();
    expect(bark.pushes.filter((p) => p.body.body === 'bob 的提醒')).toHaveLength(1);
    expect(errors.some((l) => l.includes('notify'))).toBe(true);
    expect(errors.join('\n')).not.toContain('AliceKey');
    expect((await remindersOf(a)).some((x) => x.kind === 'push-failed')).toBe(true);
  });
});

describe('恢复时已有 Bark', () => {
  it('已有 Bark 配置时只合并类型开关，保留 key、地址与状态，提示文字如实说明', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await a.put('/api/notify/bark', { server: 'https://bark.example.com', deviceKey: KEY });
    await a.put('/api/notify/bark/types', { types: { 'auto-posted': false } });
    const dump = (await a.get('/api/export/json')).data;
    const b = await userVia(admin, 'bob');
    await b.put('/api/notify/bark', { deviceKey: 'BobKey' });
    const r = await b.post('/api/export/restore', dump);
    expect(r.status).toBe(200);
    expect(r.data.message).toContain('保留');
    expect(r.data.message).not.toContain('重新填写');
    expect(await bark$(b)).toMatchObject({ status: 'enabled', keySet: true, server: OFFICIAL, types: expect.objectContaining({ 'auto-posted': false, trial: true }) });
    bark.pushes = [];
    expect((await b.post('/api/notify/bark/test')).status).toBe(200);
    expect(bark.pushes[0].body.device_key).toBe('BobKey');
  });
});
