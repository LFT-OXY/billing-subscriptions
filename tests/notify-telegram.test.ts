// Telegram 机器人、绑定与推送：配置、绑定码、导出经 createApp 的 /api 测；长轮询与投递由调度器驱动，
// Telegram 换成假服务器（注入 fetchImpl），按剧本返回 getUpdates（含 /start <码>、429）。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type DB } from '../server/db/index.ts';
import { reminders } from '../server/db/schema.ts';
import { createApp } from '../server/http/app.ts';
import { createScheduler } from '../server/jobs/scheduler.ts';

const ORIGIN = 'http://localhost';
const TOKEN_A = '123456789:AAFakeTokenAlphaAlphaAlphaAlphaAlpha';
const TOKEN_B = '987654321:BBFakeTokenBravoBravoBravoBravoBravo';
const API = 'https://api.telegram.org/bot';

interface Sent { token: string; chat_id: unknown; text: string; parse_mode?: string }
type Update = Record<string, unknown> & { update_id: number };

/** 假 Telegram：按 token 认 bot；getUpdates 按 offset 返回剧本里的更新；sendMessage 按 sendMode 返回 */
class FakeTelegram {
  bots: Record<string, { id: number; username: string }> = { [TOKEN_A]: { id: 111, username: 'billing_a_bot' }, [TOKEN_B]: { id: 222, username: 'billing_b_bot' } };
  updates: Update[] = [];
  calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  sent: Sent[] = [];
  /** 'ok' | 'blocked' | 'down' | 'network'；rateLimitOnce 设了时下一次 sendMessage 回 429 */
  sendMode = 'ok';
  rateLimitOnce: number | null = null;
  /** 设了时下一次 getUpdates 回 429 */
  pollRateLimitOnce: number | null = null;
  /** 每次 sendMessage 成功前调用（测试里在这时模拟管理员换 bot） */
  onSend: (() => Promise<void>) | null = null;
  fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.includes('frankfurter')) return new Response(JSON.stringify({ rates: { '2026-12-04': { CNY: 7.1 } } }), { status: 200 });
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    if (!m) throw new Error(`unexpected url ${url}`);
    const [, token, method] = m;
    this.calls.push({ url, method, body });
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    const bot = this.bots[token];
    if (!bot) return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    if (method === 'getMe') return json(200, { ok: true, result: { id: bot.id, is_bot: true, first_name: 'Billing', username: bot.username } });
    if (method === 'getUpdates') {
      if (this.pollRateLimitOnce != null) {
        const s = this.pollRateLimitOnce;
        this.pollRateLimitOnce = null;
        return json(429, { ok: false, error_code: 429, description: `Too Many Requests: retry after ${s}`, parameters: { retry_after: s } });
      }
      const offset = typeof body.offset === 'number' ? body.offset : 0;
      return json(200, { ok: true, result: this.updates.filter((u) => u.update_id >= offset) });
    }
    if (method === 'sendMessage') {
      if (this.rateLimitOnce != null) {
        const s = this.rateLimitOnce;
        this.rateLimitOnce = null;
        return json(429, { ok: false, error_code: 429, description: `Too Many Requests: retry after ${s}`, parameters: { retry_after: s } });
      }
      if (this.sendMode === 'network') throw new TypeError('fetch failed');
      if (this.sendMode === 'blocked') return json(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
      if (this.sendMode === 'down') return new Response('oops', { status: 502 });
      if (this.onSend) await this.onSend();
      this.sent.push({ token, chat_id: body.chat_id, text: String(body.text), parse_mode: body.parse_mode as string | undefined });
      return json(200, { ok: true, result: { message_id: this.sent.length } });
    }
    return json(404, { ok: false, error_code: 404, description: 'Not Found' });
  };
  methods = (name: string) => this.calls.filter((c) => c.method === name);
}

let dir: string;
let db: DB;
let tg: FakeTelegram;
let app: ReturnType<typeof createApp>;
let nowMs: number;
let sleeps: number[];

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bs-telegram-'));
  db = openDatabase(':memory:');
  tg = new FakeTelegram();
  nowMs = Date.parse('2026-12-05T02:00:00Z');
  sleeps = [];
  app = createApp({ db, config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date(nowMs), fetchImpl: (u, i) => tg.fetch(u, i) });
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

class Client {
  cookie = '';
  id = '';
  async req(method: string, url: string, body?: unknown) {
    const h: Record<string, string> = { origin: ORIGIN };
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
  del = (u: string) => this.req('DELETE', u);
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
function addReminder(userId: string, kind: string, title: string, link: string | null = '/subscriptions/x') {
  db.insert(reminders).values({ id: randomUUID(), userId, ledgerId: null, kind, refKey: `${kind}:${randomUUID()}`, title, link, tone: 'neutral' }).run();
}
const scheduler = () => createScheduler({ db, dataDir: dir, now: () => new Date(nowMs), fetchImpl: (u, i) => tg.fetch(u, i), sleep: async (ms) => { sleeps.push(ms); } });
const telegram$ = async (c: Client) => {
  const r = await c.get('/api/notify');
  expect(r.status).toBe(200);
  expect(r.data.channels).toBeTypeOf('object');
  return { bot: r.data.telegramBot, channel: r.data.channels.telegram } as { bot: { username: string } | null; channel: any };
};
const remindersOf = async (c: Client) => {
  const r = await c.get('/api/reminders');
  expect(r.status).toBe(200);
  return r.data.items as { kind: string; title: string }[];
};
let nextUpdate = 1;
function startUpdate(text: string, o: { chatId?: number; fromId?: number; username?: string; chatType?: string } = {}) {
  const from = { id: o.fromId ?? 9001, is_bot: false, first_name: 'Alice', ...(o.username === undefined ? { username: 'alice_tg' } : o.username ? { username: o.username } : {}) };
  tg.updates.push({ update_id: nextUpdate++, message: { message_id: nextUpdate, date: 1, chat: { id: o.chatId ?? 5001, type: o.chatType ?? 'private' }, from, text } });
}
async function configureBot(admin: Client, token = TOKEN_A) {
  const r = await admin.put('/api/admin/telegram', { token });
  expect(r.status).toBe(200);
  return r;
}
async function bindCode(c: Client) {
  const r = await c.post('/api/notify/telegram/bind-code');
  expect(r.status).toBe(200);
  const m = /^https:\/\/t\.me\/(\w+)\?start=([A-Za-z0-9_-]+)$/.exec(r.data.link);
  expect(m).not.toBeNull();
  return { link: r.data.link as string, bot: m![1], code: m![2], expiresAt: r.data.expiresAt as string };
}
/** 绑定一个用户：生成码、私聊 /start、轮询一次 */
async function bind(c: Client, o: Parameters<typeof startUpdate>[1] = {}) {
  const { code } = await bindCode(c);
  startUpdate(`/start ${code}`, o);
  await scheduler().pollTelegram();
}
const repliesTo = (chatId: number) => tg.sent.filter((s) => s.chat_id === chatId).map((s) => s.text);

describe('管理区：Telegram 机器人', () => {
  it('未配置时显示未配置；保存时用 getMe 校验，接口只回 bot 用户名、不回 token；成员不能改', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    const empty = await admin.get('/api/admin/telegram');
    expect(empty.status).toBe(200);
    expect(empty.data).toMatchObject({ configured: false });
    expect((await u.get('/api/admin/telegram')).status).toBe(403);
    expect((await u.put('/api/admin/telegram', { token: TOKEN_A })).status).toBe(403);

    const bad = await admin.put('/api/admin/telegram', { token: 'not a token/../x' });
    expect(bad.status).toBe(422);
    expect(bad.data.error.field).toBe('token');
    const unknown = await admin.put('/api/admin/telegram', { token: '555:CCUnknownTokenUnknownTokenUnknown' });
    expect(unknown.status).toBe(422);
    expect(unknown.data.error).toMatchObject({ field: 'token' });
    expect(unknown.data.error.message).toContain('401');
    expect(unknown.raw).not.toContain('CCUnknownToken');
    expect((await admin.get('/api/admin/telegram')).data).toMatchObject({ configured: false });

    const saved = await configureBot(admin);
    expect(saved.raw).not.toContain(TOKEN_A);
    const got = await admin.get('/api/admin/telegram');
    expect(got.data).toMatchObject({ configured: true, username: 'billing_a_bot' });
    expect(got.raw).not.toContain(TOKEN_A);
    // 出站请求只发往 Telegram API
    expect(tg.calls.length).toBeGreaterThan(0);
    expect(tg.calls.every((c) => c.url.startsWith(API))).toBe(true);
  });
  it('测试连接：成功显示 bot 用户名，失败显示原因；未配置时不能测', async () => {
    const admin = await setupAdmin();
    expect((await admin.post('/api/admin/telegram/test')).status).toBe(422);
    await configureBot(admin);
    const ok = await admin.post('/api/admin/telegram/test');
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ username: 'billing_a_bot' });
    expect(ok.data.message).toContain('@billing_a_bot');
    delete tg.bots[TOKEN_A];
    const failed = await admin.post('/api/admin/telegram/test');
    expect(failed.status).toBe(502);
    expect(failed.data.error.message).toContain('401');
    expect(failed.raw).not.toContain(TOKEN_A);
  });
});

describe('用户绑定 Telegram', () => {
  it('管理员未配置 bot 时用户看到未配置，不能生成绑定码', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    expect(await telegram$(u)).toMatchObject({ bot: null, channel: null });
    expect((await u.post('/api/notify/telegram/bind-code')).status).toBe(422);
  });
  it('绑定链接为 t.me/<bot>?start=<码>，10 分钟有效；私聊 /start 绑定成功并回复，设置页显示账号名', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    expect(await telegram$(u)).toMatchObject({ bot: { username: 'billing_a_bot' }, channel: null });
    const { bot, code, expiresAt } = await bindCode(u);
    expect(bot).toBe('billing_a_bot');
    expect(code.length).toBeLessThanOrEqual(64);
    expect(Date.parse(expiresAt) - nowMs).toBe(10 * 60e3);
    startUpdate(`/start ${code}`);
    await scheduler().pollTelegram();
    expect(repliesTo(5001).some((x) => x.includes('绑定成功'))).toBe(true);
    expect((await telegram$(u)).channel).toMatchObject({ bound: true, account: '@alice_tg', status: 'enabled' });
  });
  it('绑定码只能用一次；过期的码回复「绑定码无效或已过期」', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    await configureBot(admin);
    const { code } = await bindCode(a);
    startUpdate(`/start ${code}`);
    // 同一个码被另一个人再用一次：不绑定，回复无效
    startUpdate(`/start ${code}`, { chatId: 6001, fromId: 9002, username: 'mallory' });
    await scheduler().pollTelegram();
    expect(repliesTo(6001)).toEqual([expect.stringContaining('绑定码无效或已过期')]);
    expect((await telegram$(a)).channel).toMatchObject({ bound: true, account: '@alice_tg' });

    const late = await bindCode(b);
    nowMs += 10 * 60e3 + 1000;
    startUpdate(`/start ${late.code}`, { chatId: 7001, fromId: 9003, username: 'bob_tg' });
    await scheduler().pollTelegram();
    expect(repliesTo(7001)).toEqual([expect.stringContaining('绑定码无效或已过期')]);
    expect((await telegram$(b)).channel).toBeNull();
  });
  it('群聊中的 /start 不绑定，码仍可在私聊里用', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    const { code } = await bindCode(u);
    startUpdate(`/start ${code}`, { chatId: -100123, chatType: 'group' });
    await scheduler().pollTelegram();
    expect((await telegram$(u)).channel).toBeNull();
    startUpdate(`/start ${code}`);
    await scheduler().pollTelegram();
    expect((await telegram$(u)).channel).toMatchObject({ bound: true });
  });
  it('解绑后不再收到推送；没有 Telegram 用户名时显示名字', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u, { username: '' });
    expect((await telegram$(u)).channel).toMatchObject({ bound: true, account: 'Alice' });
    const r = await u.del('/api/notify/telegram/binding');
    expect(r.status).toBe(200);
    // 自己解绑：不是「需要重新绑定」
    expect((await telegram$(u)).channel).toMatchObject({ bound: false, rebind: false });
    tg.sent = [];
    addReminder(u.id, 'trial', '试用要转正了');
    await scheduler().tick();
    expect(tg.sent).toHaveLength(0);
    // 未绑定时不能启用
    expect((await u.put('/api/notify/telegram/status', { enabled: true })).status).toBe(422);
  });
});

describe('长轮询', () => {
  it('没配 token 时不轮询；offset 持久化，重启后不重复处理已处理的更新', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await scheduler().pollTelegram();
    expect(tg.methods('getUpdates')).toHaveLength(0);
    await configureBot(admin);
    const { code } = await bindCode(u);
    startUpdate(`/start ${code}`);
    startUpdate('你好');
    await scheduler().pollTelegram();
    const replies = tg.sent.length;
    expect(replies).toBeGreaterThan(0);
    // 「重启」：新的调度器实例，从库里读 offset
    await scheduler().pollTelegram();
    const last = tg.methods('getUpdates').at(-1)!;
    expect(last.body.offset).toBe(nextUpdate);
    expect(tg.sent).toHaveLength(replies);
  });
});

describe('清空与更换 bot', () => {
  it('清空 token：所有用户的 Telegram 渠道停用，轮询停止，用户看到管理员未配置', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u);
    const r = await admin.put('/api/admin/telegram', { token: '' });
    expect(r.status).toBe(200);
    expect((await admin.get('/api/admin/telegram')).data).toMatchObject({ configured: false });
    const t = await telegram$(u);
    expect(t.bot).toBeNull();
    expect(t.channel).toMatchObject({ status: 'disabled' });
    tg.calls = [];
    await scheduler().pollTelegram();
    addReminder(u.id, 'trial', '试用要转正了');
    await scheduler().tick();
    expect(tg.calls).toHaveLength(0);
  });
  it('重填同一个 bot 不影响绑定', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u);
    await admin.put('/api/admin/telegram', { token: '' });
    await configureBot(admin, TOKEN_A);
    expect((await telegram$(u)).channel).toMatchObject({ bound: true, account: '@alice_tg' });
    expect((await remindersOf(u)).some((x) => x.kind === 'telegram-rebind')).toBe(false);
  });
  it('换成另一个 bot：所有绑定作废，曾绑定的用户各收到一条只进提醒中心的「需重新绑定」，旧绑定码作废', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    const c = await userVia(admin, 'carol');
    await configureBot(admin);
    await bind(a);
    await bind(b, { chatId: 7001, fromId: 9003, username: 'bob_tg' });
    const pending = await bindCode(c);
    await configureBot(admin, TOKEN_B);
    for (const x of [a, b]) {
      expect((await telegram$(x)).channel).toMatchObject({ bound: false, rebind: true });
      expect((await remindersOf(x)).filter((r) => r.kind === 'telegram-rebind')).toHaveLength(1);
    }
    expect((await remindersOf(c)).some((r) => r.kind === 'telegram-rebind')).toBe(false);
    tg.sent = [];
    await scheduler().tick();
    expect(tg.sent).toHaveLength(0);
    startUpdate(`/start ${pending.code}`, { chatId: 8001, fromId: 9004, username: 'carol_tg' });
    await scheduler().pollTelegram();
    expect(repliesTo(8001)).toEqual([expect.stringContaining('绑定码无效或已过期')]);
    expect(tg.sent.every((s) => s.token === TOKEN_B)).toBe(true);
    // 新 bot 下可以重新绑定
    expect((await bindCode(a)).bot).toBe('billing_b_bot');
  });
});

describe('Telegram 推送', () => {
  it('新提醒按类型推送一次：HTML 模式，用户内容转义，单条不超过 4096 字符', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    // 先跑一轮每日核对，免得它当天生成的提醒（余额校准）混进来
    await scheduler().tick();
    await bind(u);
    tg.sent = [];
    addReminder(u.id, 'trial', '<b>A&B</b> 试用');
    addReminder(u.id, 'price-change', 'x'.repeat(5000));
    await scheduler().tick();
    await scheduler().tick();
    expect(tg.sent).toHaveLength(2);
    expect(tg.sent.every((s) => s.parse_mode === 'HTML' && s.chat_id === 5001)).toBe(true);
    expect(tg.sent[0].text).toContain('&lt;b&gt;A&amp;B&lt;/b&gt; 试用');
    expect(tg.sent[0].text).not.toContain('<b>A&B</b>');
    expect(tg.sent[1].text.replace(/<[^>]+>/g, '').length).toBeLessThanOrEqual(4096);
    // 关掉的类型不推
    await u.put('/api/notify/telegram/types', { types: { trial: false } });
    tg.sent = [];
    addReminder(u.id, 'trial', '再一条');
    await scheduler().tick();
    expect(tg.sent).toHaveLength(0);
  });
  it('遇 429 按 retry_after 等待后重试，只推一次', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    // 先跑一轮每日核对，免得它当天生成的提醒（余额校准）混进来
    await scheduler().tick();
    await bind(u);
    tg.sent = [];
    tg.rateLimitOnce = 7;
    addReminder(u.id, 'trial', '试用要转正了');
    await scheduler().tick();
    expect(sleeps).toContain(7000);
    expect(tg.sent).toHaveLength(1);
    expect((await telegram$(u)).channel).toMatchObject({ failCount: 0 });
  });
  it('测试消息：成功当场返回；失败返回可读原因且不计入连续失败', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u);
    tg.sent = [];
    const ok = await u.post('/api/notify/telegram/test');
    expect(ok.status).toBe(200);
    expect(tg.sent).toHaveLength(1);
    tg.sendMode = 'blocked';
    const bad = await u.post('/api/notify/telegram/test');
    expect(bad.status).toBe(502);
    expect(bad.data.error.message).toContain('403');
    expect(bad.raw).not.toContain(TOKEN_A);
    expect((await telegram$(u)).channel).toMatchObject({ failCount: 0, status: 'enabled' });
  });
  it('连续失败 5 次自动停用并写提醒；绑定着时可重新启用', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u);
    tg.sendMode = 'blocked';
    for (let i = 0; i < 5; i++) {
      addReminder(u.id, 'trial', `第 ${i} 条`);
      await scheduler().tick();
    }
    expect((await telegram$(u)).channel).toMatchObject({ status: 'auto-disabled' });
    const rs = await remindersOf(u);
    expect(rs.filter((r) => r.kind === 'push-failed')).toHaveLength(5);
    expect(rs.filter((r) => r.kind === 'channel-auto-disabled')).toHaveLength(1);
    expect(rs.find((r) => r.kind === 'channel-auto-disabled')!.title).toContain('Telegram');
    expect((await u.put('/api/notify/telegram/status', { enabled: true })).status).toBe(200);
    expect((await telegram$(u)).channel).toMatchObject({ status: 'enabled', failCount: 0 });
  });
  it('日志里没有 bot token', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => { lines.push(a.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...a) => { lines.push(a.join(' ')); });
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(u);
    tg.sendMode = 'network';
    addReminder(u.id, 'trial', '失败');
    await scheduler().tick();
    await u.post('/api/notify/telegram/test');
    const orig = tg.fetch;
    tg.fetch = async (url, init) => { if (url.includes('getUpdates')) throw new TypeError(`fetch failed: ${url}`); return orig(url, init); };
    await scheduler().pollTelegram();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(TOKEN_A);
    expect(lines.join('\n')).not.toContain(TOKEN_A.split(':')[1]);
  });
});

describe('导出与恢复', () => {
  it('全量导出不含 bot token 与绑定关系；恢复后 Telegram 未绑定，结果提示', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(a);
    await a.put('/api/notify/telegram/types', { types: { calibrate: false } });
    const dump = await a.get('/api/export/json');
    expect(dump.status).toBe(200);
    expect(dump.raw).not.toContain(TOKEN_A);
    expect(dump.raw).not.toContain('5001');
    expect(dump.raw).not.toContain('9001');
    expect(dump.raw).not.toContain('alice_tg');
    expect(dump.data.notify).toEqual([{ type: 'telegram', types: expect.objectContaining({ calibrate: false, trial: true }) }]);

    const b = await userVia(admin, 'bob');
    const r = await b.post('/api/export/restore', dump.data);
    expect(r.status).toBe(200);
    expect(r.data.message).toContain('Telegram');
    expect(r.data.message).toContain('重新绑定');
    const ch = (await telegram$(b)).channel;
    expect(ch).toMatchObject({ bound: false, rebind: true, status: 'disabled' });
    expect(ch.types).toMatchObject({ calibrate: false, trial: true });
    expect((await b.put('/api/notify/telegram/status', { enabled: true })).status).toBe(422);
  });
  it('恢复到已绑定 Telegram 的用户：保留绑定，只合并类型开关', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(a);
    await a.put('/api/notify/telegram/types', { types: { calibrate: false } });
    const dump = (await a.get('/api/export/json')).data;
    const b = await userVia(admin, 'bob');
    await bind(b, { chatId: 7001, fromId: 9003, username: 'bob_tg' });
    const r = await b.post('/api/export/restore', dump);
    expect(r.status).toBe(200);
    expect(r.data.message).not.toContain('重新绑定');
    expect((await telegram$(b)).channel).toMatchObject({ bound: true, account: '@bob_tg', status: 'enabled', types: expect.objectContaining({ calibrate: false }) });
  });
});

describe('审查修复：限流、中途换 bot 与回复文案', () => {
  it('getUpdates 遇 429 按 retry_after 等待后重试；绑定成功的回复遇 429 也按 retry_after 重试', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await configureBot(admin);
    const { code } = await bindCode(u);
    startUpdate(`/start ${code}`);
    tg.pollRateLimitOnce = 4;
    tg.rateLimitOnce = 5;
    await scheduler().pollTelegram();
    expect(sleeps).toEqual([4000, 5000]);
    expect((await telegram$(u)).channel).toMatchObject({ bound: true });
    expect(repliesTo(5001).some((x) => x.includes('绑定成功'))).toBe(true);
  });
  it('retry_after 超过 60 秒不等待：推送这次按失败处理，轮询这次按出错返回', async () => {
    const admin = await setupAdmin();
    const u = await userVia(admin, 'alice');
    await scheduler().tick();
    await configureBot(admin);
    await bind(u);
    tg.sent = [];
    sleeps = [];
    tg.rateLimitOnce = 3600;
    addReminder(u.id, 'trial', '试用要转正了');
    await scheduler().tick();
    expect(sleeps.every((ms) => ms <= 60_000)).toBe(true);
    expect(tg.sent).toHaveLength(0);
    expect((await remindersOf(u)).filter((r) => r.kind === 'push-failed')).toHaveLength(1);
    tg.pollRateLimitOnce = 3600;
    sleeps = [];
    expect(await scheduler().pollTelegram()).toBe('error');
    expect(sleeps).toEqual([]);
  });
  it('处理一批更新的中途管理员换了 bot：这批余下的不再处理，新 bot 的 offset 不被旧 update_id 覆盖', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    const b = await userVia(admin, 'bob');
    await configureBot(admin);
    const ca = await bindCode(a);
    const cb = await bindCode(b);
    startUpdate(`/start ${ca.code}`);
    startUpdate(`/start ${cb.code}`, { chatId: 7001, fromId: 9003, username: 'bob_tg' });
    tg.onSend = async () => {
      tg.onSend = null;
      await configureBot(admin, TOKEN_B);
    };
    await scheduler().pollTelegram();
    expect((await telegram$(b)).channel).toBeNull();
    expect(repliesTo(7001)).toEqual([]);
    await scheduler().pollTelegram();
    const last = tg.methods('getUpdates').at(-1)!;
    expect(last.url).toContain(TOKEN_B);
    expect(last.body.offset).toBe(0);
  });
  it('私聊 /start 不带码时提示到网页生成绑定链接；带无效码仍回复「绑定码无效或已过期」', async () => {
    const admin = await setupAdmin();
    await configureBot(admin);
    startUpdate('/start');
    startUpdate('/start nosuchcode', { chatId: 6001, fromId: 9002 });
    await scheduler().pollTelegram();
    expect(repliesTo(5001)).toEqual([expect.stringContaining('请在网页设置页生成绑定链接')]);
    expect(repliesTo(5001)[0]).not.toContain('无效');
    expect(repliesTo(6001)).toEqual([expect.stringContaining('绑定码无效或已过期')]);
  });
});
