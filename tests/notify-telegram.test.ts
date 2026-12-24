// Telegram 机器人、绑定与推送：配置、绑定码、导出经 createApp 的 /api 测；长轮询与投递由调度器驱动，
// Telegram 换成假服务器（注入 fetchImpl），按剧本返回 getUpdates（含 /start <码>、429）。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDatabase, type DB } from '../server/db/index.ts';
import { drafts, reminders, telegramDigests } from '../server/db/schema.ts';
import { createApp } from '../server/http/app.ts';
import { createScheduler } from '../server/jobs/scheduler.ts';
import { ledgerOf } from '../server/services/accounts-admin.ts';
import { LedgerService } from '../server/services/ledger.ts';

const ORIGIN = 'http://localhost';
const TOKEN_A = '123456789:AAFakeTokenAlphaAlphaAlphaAlphaAlpha';
const TOKEN_B = '987654321:BBFakeTokenBravoBravoBravoBravoBravo';
const API = 'https://api.telegram.org/bot';

interface Sent { token: string; chat_id: unknown; text: string; parse_mode?: string; message_id: number; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } }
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
  /** 按钮回调后的 editMessageText 与 answerCallbackQuery */
  edits: { chat_id: unknown; message_id: unknown; text: string; parse_mode?: string; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } }[] = [];
  answers: { callback_query_id: unknown; text?: string }[] = [];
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
      const messageId = 100 + this.sent.length;
      this.sent.push({ token, chat_id: body.chat_id, text: String(body.text), parse_mode: body.parse_mode as string | undefined, message_id: messageId, reply_markup: body.reply_markup as Sent['reply_markup'] });
      return json(200, { ok: true, result: { message_id: messageId, chat: { id: body.chat_id, type: 'private' }, date: 1, text: body.text } });
    }
    if (method === 'editMessageText') {
      this.edits.push(body as (typeof this.edits)[number]);
      return json(200, { ok: true, result: true });
    }
    if (method === 'answerCallbackQuery') {
      this.answers.push(body as (typeof this.answers)[number]);
      return json(200, { ok: true, result: true });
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
    // 先跑一轮每日处理，免得它当天生成的提醒混进来
    await scheduler().tick();
    await bind(u);
    tg.sent = [];
    addReminder(u.id, 'trial', '<b>A&B</b> 试用');
    addReminder(u.id, 'due-tomorrow', 'x'.repeat(5000));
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
    // 先跑一轮每日处理，免得它当天生成的提醒混进来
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
    // 用 16 位数字：UUID 每段最多 12 位，导出里的随机 ID 不可能碰巧包含它们
    const chatId = 4000000000005001;
    const fromId = 4000000000009001;
    await bind(a, { chatId, fromId });
    await a.put('/api/notify/telegram/types', { types: { 'auto-posted': false } });
    const dump = await a.get('/api/export/json');
    expect(dump.status).toBe(200);
    expect(dump.raw).not.toContain(TOKEN_A);
    expect(dump.raw).not.toContain(String(chatId));
    expect(dump.raw).not.toContain(String(fromId));
    expect(dump.raw).not.toContain('alice_tg');
    expect(dump.data.notify).toEqual([{ type: 'telegram', types: expect.objectContaining({ 'auto-posted': false, trial: true }) }]);

    const b = await userVia(admin, 'bob');
    const r = await b.post('/api/export/restore', dump.data);
    expect(r.status).toBe(200);
    expect(r.data.message).toContain('Telegram');
    expect(r.data.message).toContain('重新绑定');
    const ch = (await telegram$(b)).channel;
    expect(ch).toMatchObject({ bound: false, rebind: true, status: 'disabled' });
    expect(ch.types).toMatchObject({ 'auto-posted': false, trial: true });
    expect((await b.put('/api/notify/telegram/status', { enabled: true })).status).toBe(422);
  });
  it('恢复到已绑定 Telegram 的用户：保留绑定，只合并类型开关', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(a);
    await a.put('/api/notify/telegram/types', { types: { 'auto-posted': false } });
    const dump = (await a.get('/api/export/json')).data;
    const b = await userVia(admin, 'bob');
    await bind(b, { chatId: 7001, fromId: 9003, username: 'bob_tg' });
    const r = await b.post('/api/export/restore', dump);
    expect(r.status).toBe(200);
    expect(r.data.message).not.toContain('重新绑定');
    expect((await telegram$(b)).channel).toMatchObject({ bound: true, account: '@bob_tg', status: 'enabled', types: expect.objectContaining({ 'auto-posted': false }) });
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

describe('Telegram 草稿汇总', () => {
  const at = (iso: string) => { nowMs = Date.parse(iso); };
  /** 一个用户的账本：人民币卡与一个支出二级分类；tx / sub 提交 AI 或手动草稿，imported 写一条支付宝导入草稿，proposal 写一条修改提议 */
  async function ledger(c: Client) {
    const card = (await c.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' })).data.data as { id: string };
    const cat = ((await c.get('/api/categories')).data.items as { id: string; kind: string; parentId: string | null }[]).find((x) => x.kind === 'expense' && x.parentId)!.id;
    const ledgerId = ledgerOf(db, c.id).id;
    const l = new LedgerService(db, { ledgerId, userId: c.id, today: () => '2026-12-05' });
    const tx = (source: 'ai' | 'manual', x: Record<string, unknown> = {}) =>
      l.submitTransactionDraft(source, { kind: 'expense', amount: 1250, date: '2026-12-04', accountId: card.id, merchantName: '面包房', categoryId: cat, ...x }).data!.id;
    const sub = (source: 'ai' | 'manual') =>
      l.submitSubscriptionDraft(source, { name: 'Spotify', amount: 1500, currency: 'CNY', accountId: card.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-20', categoryId: cat }).data!.id;
    const imported = () => db.insert(drafts).values({ id: randomUUID(), ledgerId, kind: 'transaction', source: 'alipay', status: 'pending', flags: {}, payload: { kind: 'expense', amount: 990, currency: 'CNY', date: '2026-12-03', merchantName: '导入店', accountId: card.id, categoryId: cat } }).run();
    const proposal = () => db.insert(drafts).values({ id: randomUUID(), ledgerId, kind: 'modify', source: 'ai', status: 'pending', flags: {}, payload: { targetId: randomUUID(), changes: { amount: 1 } } }).run();
    return { card, cat, tx, sub, imported, proposal };
  }
  const digests = () => tg.sent.filter((s) => s.text.includes('草稿汇总'));
  /** 先断言发了且只发了一条汇总（给 chatId），再取它 */
  const theDigest = (chatId = 5001) => {
    const list = digests().filter((x) => x.chat_id === chatId);
    expect(list).toHaveLength(1);
    return list[0];
  };
  const buttons = (m: { reply_markup?: Sent['reply_markup'] }) => (m.reply_markup?.inline_keyboard ?? []).flat();
  const button = (m: { reply_markup?: Sent['reply_markup'] }, label: '确认' | '丢弃', draftId: string) => {
    const b = buttons(m).find((x) => x.text.startsWith(label) && x.callback_data.includes(draftId));
    expect(b, `${label} ${draftId}`).toBeDefined();
    return b!.callback_data;
  };
  const allButton = (m: { reply_markup?: Sent['reply_markup'] }) => {
    const b = buttons(m).find((x) => x.text.startsWith('全部确认'));
    expect(b).toBeDefined();
    return b!;
  };
  const lineOf = (text: string, needle: string) => text.split('\n').find((x) => x.includes(needle)) ?? '';
  let cq = 0;
  /** 按剧本放一条按钮回调：默认是 alice（Telegram 用户 9001、私聊 5001）按的 */
  function press(data: string, messageId: number, o: { fromId?: number; chatId?: number } = {}) {
    tg.updates.push({
      update_id: nextUpdate++,
      callback_query: { id: `cq-${++cq}`, from: { id: o.fromId ?? 9001, is_bot: false, first_name: 'Alice' }, chat_instance: 'ci', data, message: { message_id: messageId, date: 1, chat: { id: o.chatId ?? 5001, type: 'private' }, text: '草稿汇总' } },
    });
    return `cq-${cq}`;
  }
  const poll = () => scheduler().pollTelegram();
  const pendingIds = async (c: Client) => ((await c.get('/api/drafts')).data.items as { id: string }[]).map((d) => d.id);
  const txs = async (c: Client) => ((await c.get('/api/transactions')).data.items as any[])
    .map((x) => ({ kind: x.kind, date: x.date, amount: x.amount, currency: x.currency, accountName: x.accountName, merchantName: x.merchantName, categoryLabel: x.categoryLabel, source: x.source }));
  async function boundUser() {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await configureBot(admin);
    await bind(a);
    return { admin, a };
  }

  it('汇总设置：未绑定时不能设；绑定后默认每天 20:00 开启，可改时间、可关闭；时间格式不对报在 time 字段', async () => {
    const admin = await setupAdmin();
    const a = await userVia(admin, 'alice');
    await configureBot(admin);
    expect((await a.put('/api/notify/telegram/digest', { time: '21:30' })).status).toBe(422);
    await bind(a);
    expect((await telegram$(a)).channel.digest).toEqual({ enabled: true, time: '20:00' });
    for (const time of ['25:00', '8:30', '20:00:00', 2000]) {
      const bad = await a.put('/api/notify/telegram/digest', { time });
      expect(bad.status).toBe(422);
      expect(bad.data.error.field).toBe('time');
    }
    expect((await a.put('/api/notify/telegram/digest', { enabled: 'yes' })).status).toBe(422);
    const ok = await a.put('/api/notify/telegram/digest', { time: '08:30' });
    expect(ok.status).toBe(200);
    expect(ok.data.message).toContain('08:30');
    expect((await telegram$(a)).channel.digest).toEqual({ enabled: true, time: '08:30' });
    expect((await a.put('/api/notify/telegram/digest', { enabled: false })).status).toBe(200);
    expect((await telegram$(a)).channel.digest).toEqual({ enabled: false, time: '08:30' });
    await a.del('/api/notify/telegram/binding');
    expect((await a.put('/api/notify/telegram/digest', { enabled: true })).status).toBe(422);
  });

  it('到点且有待处理草稿才发，每天最多一条，按用户时区；关闭或解绑后不发', async () => {
    const { a } = await boundUser();
    const l = await ledger(a);
    at('2026-12-05T11:50:00Z'); // 上海 19:50
    l.tx('ai');
    await scheduler().tick();
    expect(digests()).toHaveLength(0);
    at('2026-12-05T12:00:00Z'); // 上海 20:00
    await scheduler().tick();
    await scheduler().tick();
    expect(digests()).toHaveLength(1);
    // 重启（新的调度器实例）后同一天也不再发
    at('2026-12-05T13:30:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(1);

    // 改到东京（UTC+9）、21:00：东京 20:59 不发，21:00 发
    expect((await a.put('/api/me/settings', { timezone: 'Asia/Tokyo' })).status).toBe(200);
    expect((await a.put('/api/notify/telegram/digest', { time: '21:00' })).status).toBe(200);
    at('2026-12-06T11:59:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(1);
    at('2026-12-06T12:00:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(2);

    // 关闭后不发
    await a.put('/api/notify/telegram/digest', { enabled: false });
    at('2026-12-07T12:30:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(2);
    // 重新开启但解绑了：不发
    await a.put('/api/notify/telegram/digest', { enabled: true });
    await a.del('/api/notify/telegram/binding');
    at('2026-12-08T12:30:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(2);
  });

  it('到点时没有待处理草稿：不发空消息', async () => {
    const { a } = await boundUser();
    await ledger(a);
    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    expect(digests()).toHaveLength(0);
    expect(tg.sent.filter((s) => s.reply_markup)).toHaveLength(0);
  });

  it('内容：各来源条数；AI/手动的交易或订阅、无阻碍项的按创建时间最多列 10 条，每条确认/丢弃；末尾「全部确认这 N 条」；其余只计数并附草稿箱链接', async () => {
    const { admin, a } = await boundUser();
    const l = await ledger(a);
    const listed: string[] = [];
    listed.push(l.tx('manual', { merchantName: '<i>A&B</i>', amount: 100 }));
    for (let i = 1; i < 10; i++) listed.push(l.tx(i % 2 ? 'ai' : 'manual', { merchantName: `店${i}`, amount: 100 + i }));
    l.sub('ai'); // 第 11 条可按钮处理的：超过 10 条只计数
    l.tx('ai', { merchantName: '未知店', categoryId: null }); // 有阻碍项
    l.imported();
    l.imported();
    l.proposal();
    at('2026-12-05T12:00:00Z');
    await createScheduler({ db, dataDir: dir, now: () => new Date(nowMs), fetchImpl: (u, i) => tg.fetch(u, i), sleep: async () => {}, publicOrigin: 'https://bill.example.com' }).tick();
    const m = theDigest();
    expect(m.chat_id).toBe(5001);
    expect(m.parse_mode).toBe('HTML');
    // 导入 2；AI：店1/3/5/7/9、订阅、未知店、修改提议 = 8；手动：A&B、店2/4/6/8 = 5
    expect(m.text).toContain('待处理 15 条');
    expect(m.text).toContain('导入 2');
    expect(m.text).toContain('AI 8');
    expect(m.text).toContain('手动 5');
    expect(lineOf(m.text, 'A&amp;B')).toContain('12-04');
    expect(lineOf(m.text, 'A&amp;B')).toContain('¥1.00');
    expect(m.text).toContain('&lt;i&gt;A&amp;B&lt;/i&gt;');
    expect(m.text).not.toContain('<i>A&B</i>');
    for (let i = 1; i < 10; i++) expect(m.text).toContain(`店${i}`);
    for (const x of ['Spotify', '未知店', '导入店']) expect(m.text).not.toContain(x);
    // 列出的顺序 = 创建顺序
    const order = listed.map((id) => buttons(m).findIndex((b) => b.callback_data.includes(id)));
    expect(order).toEqual([...order].sort((x, y) => x - y));
    for (const id of listed) {
      button(m, '确认', id);
      button(m, '丢弃', id);
    }
    expect(buttons(m)).toHaveLength(21);
    expect(allButton(m).text).toBe('全部确认这 10 条');
    for (const b of buttons(m)) {
      expect(Buffer.byteLength(b.callback_data, 'utf8')).toBeLessThanOrEqual(64);
      // 只有动作 + 一个 id（草稿 id 或汇总 id）
      expect(b.callback_data).toMatch(/^[a-z]+:[0-9a-f-]{36}$/);
    }
    expect(m.text).toContain('其余 5 条');
    expect(m.text).toContain('href="https://bill.example.com/drafts"');

    // 没配 PUBLIC_ORIGIN：只写文字；没有可按钮处理的草稿时不带按钮
    const b = await userVia(admin, 'bob');
    await bind(b, { chatId: 6001, fromId: 9002, username: 'bob_tg' });
    (await ledger(b)).imported();
    await scheduler().tick();
    const bobDigest = theDigest(6001);
    expect(bobDigest.text).toContain('导入 1');
    expect(bobDigest.text).toContain('请到网页草稿箱处理');
    expect(bobDigest.text).not.toContain('<a ');
    expect(buttons(bobDigest)).toHaveLength(0);
  });

  it('汇总列出的草稿与 AI 确认能确认的草稿是同一批：同一组草稿两边结果相同', async () => {
    const { a } = await boundUser();
    const l = await ledger(a);
    const svc = new LedgerService(db, { ledgerId: ledgerOf(db, a.id).id, userId: a.id, today: () => '2026-12-05' });
    l.tx('ai');
    l.tx('manual', { merchantName: '手动店' });
    l.sub('ai');
    l.sub('manual');
    l.tx('ai', { merchantName: '未知店', categoryId: null }); // 有阻碍项
    l.tx('manual', { merchantName: '缺分类', categoryId: null }); // 有阻碍项
    l.imported();
    l.proposal();
    const all = await pendingIds(a);
    expect(all).toHaveLength(8);
    const listed = svc.draftDigest(all.length).items.map((x) => x.id);
    expect(listed).toHaveLength(4);
    const r = svc.confirmAiDrafts(all);
    expect(r.ok).toBe(true);
    const confirmed = r.data!.items.filter((x) => x.status === 'confirmed').map((x) => x.draftId);
    expect([...confirmed].sort()).toEqual([...listed].sort());
  });
  it('点「确认」生成与网页确认相同的交易，该行变「已确认」、按钮消失；「丢弃」同理；每次都 answerCallbackQuery', async () => {
    const { admin, a } = await boundUser();
    const l = await ledger(a);
    const [c1, d1] = [l.tx('ai'), l.tx('manual', { merchantName: '书店', amount: 2000 }), l.tx('ai', { merchantName: '花店', amount: 3000 })];
    // 对照：bob 在网页确认同样的草稿
    const b = await userVia(admin, 'bob');
    const bobDraft = (await ledger(b)).tx('ai');
    expect((await b.post(`/api/drafts/${bobDraft}/confirm`, {})).data.ok).toBe(true);

    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    const m = theDigest();
    const q1 = press(button(m, '确认', c1), m.message_id);
    await poll();
    expect(tg.answers.map((x) => x.callback_query_id)).toEqual([q1]);
    expect(await txs(a)).toEqual(await txs(b));
    expect(await pendingIds(a)).not.toContain(c1);
    let edit = tg.edits.at(-1)!;
    expect(edit).toMatchObject({ chat_id: 5001, message_id: m.message_id, parse_mode: 'HTML' });
    expect(lineOf(edit.text, '面包房')).toContain('已确认');
    expect(buttons(edit).some((x) => x.callback_data.includes(c1))).toBe(false);
    button(edit, '确认', d1);
    expect(allButton(edit).text).toBe('全部确认这 2 条');

    const q2 = press(button(m, '丢弃', d1), m.message_id);
    await poll();
    expect(tg.answers.at(-1)!.callback_query_id).toBe(q2);
    expect(await pendingIds(a)).not.toContain(d1);
    expect(await txs(a)).toHaveLength(1);
    edit = tg.edits.at(-1)!;
    expect(lineOf(edit.text, '书店')).toContain('已丢弃');
    expect(lineOf(edit.text, '面包房')).toContain('已确认');
    expect(buttons(edit).some((x) => x.callback_data.includes(d1))).toBe(false);
    expect(allButton(edit).text).toBe('全部确认这 1 条');
  });

  it('草稿已在网页处理过：回答「已处理」，不重复入账；新出现阻碍项：回答原因并提示去网页，草稿仍待处理', async () => {
    const { a } = await boundUser();
    const l = await ledger(a);
    const x = l.tx('ai');
    const y = l.tx('ai', { merchantName: '新开的店', amount: 800 });
    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    const m = theDigest();
    expect((await a.post(`/api/drafts/${x}/confirm`, {})).data.ok).toBe(true);
    press(button(m, '确认', x), m.message_id);
    await poll();
    expect(tg.answers.at(-1)!.text).toContain('已处理');
    expect(await txs(a)).toHaveLength(1);
    expect(lineOf(tg.edits.at(-1)!.text, '面包房')).toContain('已处理');

    // 网页上清空了分类：未知商户又没有分类 → 阻碍项
    expect((await a.put(`/api/drafts/${y}`, { categoryId: null })).status).toBe(200);
    press(button(m, '确认', y), m.message_id);
    await poll();
    const answer = tg.answers.at(-1)!.text!;
    expect(answer).toContain('未知商户');
    expect(answer).toContain('网页');
    expect(answer.length).toBeLessThanOrEqual(200);
    expect(await pendingIds(a)).toContain(y);
    expect(await txs(a)).toHaveLength(1);
    expect(lineOf(tg.edits.at(-1)!.text, '新开的店')).toContain('网页');
  });

  it('「全部确认」逐条执行、逐行显示结果；再按一次不重复入账', async () => {
    const { a } = await boundUser();
    const l = await ledger(a);
    const p = l.tx('ai', { merchantName: '甲店' });
    const q = l.tx('manual', { merchantName: '乙店' });
    const r = l.tx('ai', { merchantName: '丙店' });
    const s = l.sub('manual');
    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    const m = theDigest();
    expect(allButton(m).text).toBe('全部确认这 4 条');
    await a.post(`/api/drafts/${q}/discard`);
    await a.put(`/api/drafts/${r}`, { categoryId: null });
    press(allButton(m).callback_data, m.message_id);
    await poll();
    expect(tg.answers.at(-1)!.text).toContain('已确认 2 条');
    const edit = tg.edits.at(-1)!;
    expect(lineOf(edit.text, '甲店')).toContain('已确认');
    expect(lineOf(edit.text, '乙店')).toContain('已处理');
    expect(lineOf(edit.text, '丙店')).toContain('网页');
    expect(lineOf(edit.text, 'Spotify')).toContain('已确认');
    expect(buttons(edit)).toHaveLength(0);
    expect(await pendingIds(a)).toEqual([r]);
    expect(await txs(a)).toHaveLength(1);
    expect(((await a.get('/api/subscriptions')).data.items as { name: string }[]).map((x) => x.name)).toEqual(['Spotify']);
    void p; void s;

    press(allButton(m).callback_data, m.message_id);
    await poll();
    expect(tg.answers.at(-1)!.text).toContain('已处理');
    expect(await txs(a)).toHaveLength(1);
  });

  it('未绑定的 Telegram 用户、别人的草稿、别人的汇总：一律拒绝，账本无变化', async () => {
    const { admin, a } = await boundUser();
    const b = await userVia(admin, 'bob');
    await bind(b, { chatId: 6001, fromId: 9002, username: 'bob_tg' });
    const x = (await ledger(a)).tx('ai');
    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    const m = theDigest();
    const edits = tg.edits.length;
    // 陌生人按 alice 的按钮
    press(button(m, '确认', x), m.message_id, { fromId: 4242, chatId: 4242 });
    // bob 拿 alice 的回调数据：确认、丢弃、全部确认
    press(button(m, '确认', x), m.message_id, { fromId: 9002, chatId: 6001 });
    press(button(m, '丢弃', x), m.message_id, { fromId: 9002, chatId: 6001 });
    press(allButton(m).callback_data, m.message_id, { fromId: 9002, chatId: 6001 });
    // 伪造的数据
    press('c:not-a-draft', m.message_id);
    await poll();
    expect(tg.answers).toHaveLength(5);
    expect(tg.answers[0].text).toContain('没有绑定');
    for (const ans of tg.answers.slice(1)) expect(ans.text).toBeTruthy();
    expect(tg.edits).toHaveLength(edits);
    expect(await pendingIds(a)).toEqual([x]);
    expect(await txs(a)).toEqual([]);
    expect(await txs(b)).toEqual([]);

    // alice 解绑后再按自己的按钮：拒绝
    await a.del('/api/notify/telegram/binding');
    press(button(m, '确认', x), m.message_id);
    await poll();
    expect(tg.answers.at(-1)!.text).toContain('没有绑定');
    expect(await pendingIds(a)).toEqual([x]);
  });

  it('汇总发送失败只记日志：不含 bot token 与账本内容，当天不再重发', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...x) => { lines.push(x.join(' ')); });
    vi.spyOn(console, 'error').mockImplementation((...x) => { lines.push(x.join(' ')); });
    const { a } = await boundUser();
    (await ledger(a)).tx('ai', { merchantName: '秘密商户' });
    tg.sendMode = 'blocked';
    at('2026-12-05T12:00:00Z');
    await scheduler().tick();
    expect(lines.some((x) => x.includes('digest'))).toBe(true);
    const all = lines.join('\n');
    expect(all).not.toContain('秘密商户');
    expect(all).not.toContain(TOKEN_A.split(':')[1]);
    tg.sendMode = 'ok';
    await scheduler().tick();
    expect(digests()).toHaveLength(0);

    // 处理时本地出错（异常信息里带了 token）：日志脱敏
    lines.length = 0;
    vi.spyOn(LedgerService.prototype, 'draftDigest').mockImplementation(() => { throw new Error(`boom ${API}${TOKEN_A}/sendMessage`); });
    at('2026-12-06T12:00:00Z');
    await scheduler().tick();
    expect(lines.some((x) => x.includes('digest') && x.includes('boom'))).toBe(true);
    expect(lines.join('\n')).not.toContain(TOKEN_A.split(':')[1]);
  });

  it('汇总记录带账本 id，随绑定走：解绑、换 bot、Telegram 账号被别人接走、删除账号时清掉；超过 7 天的自动清理', async () => {
    const { admin, a } = await boundUser();
    const rows = (c: Client) => db.select().from(telegramDigests).where(eq(telegramDigests.userId, c.id)).all();
    const la = await ledger(a);
    la.tx('ai');
    const day = (n: number) => at(`2026-12-${String(5 + n).padStart(2, '0')}T12:00:00Z`);
    day(0);
    await scheduler().tick();
    expect(rows(a)).toHaveLength(1);
    expect(rows(a)[0].ledgerId).toBe(ledgerOf(db, a.id).id);
    // 自己解绑
    await a.del('/api/notify/telegram/binding');
    expect(rows(a)).toHaveLength(0);
    // 重新绑定，换 bot 作废绑定
    await bind(a);
    day(1);
    await scheduler().tick();
    expect(rows(a)).toHaveLength(1);
    await configureBot(admin, TOKEN_B);
    expect(rows(a)).toHaveLength(0);
    // 绑到新 bot；同一个 Telegram 账号被 bob 接走
    await bind(a);
    day(2);
    await scheduler().tick();
    expect(rows(a)).toHaveLength(1);
    const b = await userVia(admin, 'bob');
    await bind(b);
    expect(rows(a)).toHaveLength(0);
    // bob 的汇总在删除账号时一起删掉
    (await ledger(b)).tx('manual');
    day(3);
    await scheduler().tick();
    expect(rows(b)).toHaveLength(1);
    expect((await admin.del(`/api/admin/users/${b.id}`)).status).toBe(200);
    expect(rows(b)).toHaveLength(0);
    // 过期清理：alice 重新绑定后连发几天，超过 7 天的被清掉
    await bind(a, { fromId: 9010, chatId: 5010, username: 'alice2' });
    day(4);
    await scheduler().tick();
    expect(rows(a).map((r) => r.day)).toEqual(['2026-12-09']);
    day(12);
    await scheduler().tick();
    expect(rows(a).map((r) => r.day)).toEqual(['2026-12-17']);
  });
});
