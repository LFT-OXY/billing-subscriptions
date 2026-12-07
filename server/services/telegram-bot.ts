// Telegram 机器人：管理员配置部署级 bot、用户一次性绑定码与解绑、getUpdates 长轮询处理 /start <码>。
// 只接受私聊绑定；同一个 Telegram 账号只绑一个站内用户（后绑的接走）。草稿汇总的内容与按钮回调的处理在 telegram-digest.ts，
// 这里负责把它们接到轮询与出站调用（带 429 重试）上。
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { MAX_RETRIES } from '../../shared/notify.ts';
import type { DB } from '../db/index.ts';
import { notifyChannels, telegramBindCodes, users } from '../db/schema.ts';
import { logger } from '../logger.ts';
import { getAppSetting, setAppSetting } from './accounts-admin.ts';
import { rule, RuleError } from './errors.ts';
import { msg } from './messages.ts';
import { allOn, channelOf, latestReminder, MAX_RETRY_AFTER_MS, remindUser } from './notify.ts';
import { BOT_KEY, botSetting, getMe, OFFSET_KEY, tgCall, type BotSetting, type TgResult } from './notify-telegram.ts';
import { dropDigests, handleCallback, sendDigests, type CallbackQuery, type TgCall } from './telegram-digest.ts';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type User = typeof users.$inferSelect;
const m = msg.notify;
const TOKEN_RE = /^\d{1,20}:[A-Za-z0-9_-]{20,100}$/;
export const BIND_CODE_TTL_MS = 10 * 60e3;
const hash = (code: string) => createHash('sha256').update(code).digest('hex');

/** 管理区：只回是否已配置与 bot 用户名，不回 token */
export function telegramAdminView(db: DB) {
  const bot = botSetting(db);
  return { configured: !!bot.token, username: bot.token ? bot.username : null };
}

/**
 * 保存 bot token（先用 getMe 校验）。空值 = 清空：所有用户的 Telegram 渠道停用、轮询随之停止。
 * 换成另一个 bot（getMe 的 id 不同）：所有绑定作废、未用的绑定码删除、offset 归零，曾绑定的用户各收到一条只进提醒中心的提醒。
 */
export async function saveTelegramBot(db: DB, input: Record<string, unknown>, deps: { fetchImpl?: Fetch; now: Date }) {
  const raw = input.token;
  if (raw != null && typeof raw !== 'string') rule(m.tgTokenInvalid, 'token');
  const token = typeof raw === 'string' ? raw.trim() : '';
  const prev = botSetting(db);
  if (!token) {
    db.transaction(() => {
      setAppSetting(db, BOT_KEY, { ...prev, token: null } satisfies BotSetting);
      db.update(notifyChannels).set({ status: 'disabled', updatedAt: deps.now.toISOString() }).where(eq(notifyChannels.type, 'telegram')).run();
    });
    return { ok: true, message: m.tgBotCleared, bot: telegramAdminView(db) };
  }
  if (!TOKEN_RE.test(token)) rule(m.tgTokenInvalid, 'token');
  const me = await getMe(deps.fetchImpl ?? fetch, token);
  if (!me.ok) return rule(m.tgTokenRejected(me.error), 'token');
  const { id, username } = me.result;
  const switched = prev.id != null && prev.id !== id;
  db.transaction(() => {
    if (switched) voidBindings(db, deps.now);
    if (switched || prev.id == null) setAppSetting(db, OFFSET_KEY, 0);
    setAppSetting(db, BOT_KEY, { token, id, username } satisfies BotSetting);
  });
  return { ok: true, message: switched ? m.tgBotSwitched(username) : m.tgBotSaved(username), bot: telegramAdminView(db) };
}

function voidBindings(db: DB, now: Date) {
  const at = now.toISOString();
  for (const ch of db.select().from(notifyChannels).where(eq(notifyChannels.type, 'telegram')).all()) {
    if (!ch.config.chatId) continue;
    // 被作废的标记 rebind，界面说明是换了机器人；用户自己解绑时 config 为空对象
    db.update(notifyChannels).set({ config: { rebind: 'bot-switched' }, status: 'disabled', updatedAt: at }).where(eq(notifyChannels.id, ch.id)).run();
    remindUser(db, ch.userId, 'telegram-rebind', `telegram-rebind:${ch.id}:${at}`, t.reminder.telegramRebind);
  }
  db.delete(telegramBindCodes).run();
  dropDigests(db);
}

/** 测试连接：用已保存的 token 调 getMe，成功返回 bot 用户名（顺带更新显示用的用户名） */
export async function testTelegramBot(db: DB, deps: { fetchImpl?: Fetch }) {
  const bot = botSetting(db);
  if (!bot.token) rule(m.tgBotMissing);
  const me = await getMe(deps.fetchImpl ?? fetch, bot.token!);
  if (!me.ok) {
    logger.warn('telegram test failed');
    throw new RuleError(m.tgTestFailed(me.error), 'test', 502);
  }
  if (me.result.id === bot.id && me.result.username !== bot.username) setAppSetting(db, BOT_KEY, { ...bot, username: me.result.username } satisfies BotSetting);
  return { ok: true, message: m.tgTestOk(me.result.username), username: me.result.username };
}

/** 生成一次性绑定码（32 个 base64url 字符，满足 deep link 参数的字符集与 ≤64 限制）；同一用户之前未用的码作废 */
export function createBindCode(db: DB, user: User, now: Date) {
  const bot = botSetting(db);
  if (!bot.token || !bot.username) rule(m.tgBotMissing);
  const code = randomBytes(24).toString('base64url');
  const expiresAt = new Date(now.getTime() + BIND_CODE_TTL_MS).toISOString();
  db.transaction(() => {
    db.delete(telegramBindCodes).where(and(eq(telegramBindCodes.userId, user.id), isNull(telegramBindCodes.usedAt))).run();
    db.insert(telegramBindCodes).values({ codeHash: hash(code), userId: user.id, expiresAt, createdAt: now.toISOString() }).run();
  });
  return { ok: true, link: `https://t.me/${bot.username}?start=${code}`, expiresAt };
}

export function unbindTelegram(db: DB, user: User, now: Date) {
  const ch = channelOf(db, user.id, 'telegram');
  if (!ch?.config.chatId) rule(m.tgNotBound);
  db.transaction(() => {
    db.update(notifyChannels).set({ config: {}, status: 'disabled', updatedAt: now.toISOString() }).where(eq(notifyChannels.id, ch!.id)).run();
    dropDigests(db, user.id);
  });
  return { ok: true, message: m.tgUnbound };
}

/** 校验并用掉绑定码：存在、未过期、未用过；返回站内用户 id（只有一个请求能把 usedAt 从空改掉） */
function consumeCode(db: DB, code: string, now: Date): string | null {
  const row = db.select().from(telegramBindCodes).where(eq(telegramBindCodes.codeHash, hash(code))).get();
  if (!row || row.usedAt || Date.parse(row.expiresAt) <= now.getTime()) return null;
  const n = db.update(telegramBindCodes).set({ usedAt: now.toISOString() }).where(and(eq(telegramBindCodes.codeHash, row.codeHash), isNull(telegramBindCodes.usedAt))).run().changes;
  return n ? row.userId : null;
}

interface TgMessage { chat?: { id?: unknown; type?: unknown }; from?: { id?: unknown; username?: unknown; first_name?: unknown }; text?: unknown }
const START_RE = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/;

/** 处理一条私聊消息：只认 /start <码>；群聊、其他消息一律忽略。返回要回复的文字（null 表示不回复） */
function handleMessage(db: DB, message: TgMessage, now: Date): string | null {
  if (message.chat?.type !== 'private' || typeof message.text !== 'string') return null;
  const match = START_RE.exec(message.text.trim());
  if (!match) return null;
  const chatId = message.chat.id;
  const fromId = message.from?.id;
  if (typeof chatId !== 'number' || typeof fromId !== 'number') return null;
  if (!match[1]) return m.tgReplyNoCode;
  const userId = consumeCode(db, match[1], now);
  const user = userId ? db.select().from(users).where(eq(users.id, userId)).get() : undefined;
  if (!user || user.status !== 'active') return m.tgReplyInvalid;
  const { username, first_name: firstName } = message.from ?? {};
  const account = typeof username === 'string' && username ? `@${username}` : typeof firstName === 'string' ? firstName.slice(0, 64) : String(fromId);
  const config = { chatId: String(chatId), tgUserId: String(fromId), account };
  const at = now.toISOString();
  db.transaction(() => {
    // 同一个 Telegram 账号只绑一个站内用户：之前绑在别人身上的解绑
    for (const other of db.select().from(notifyChannels).where(eq(notifyChannels.type, 'telegram')).all()) {
      if (other.userId !== user.id && other.config.tgUserId === config.tgUserId) {
        db.update(notifyChannels).set({ config: {}, status: 'disabled', updatedAt: at }).where(eq(notifyChannels.id, other.id)).run();
        dropDigests(db, other.userId);
      }
    }
    const existing = channelOf(db, user.id, 'telegram');
    // 绑定即启用；绑定之前已有的提醒不补推
    if (existing) {
      db.update(notifyChannels).set({ config, status: 'enabled', failCount: 0, sinceReminder: latestReminder(db), updatedAt: at }).where(eq(notifyChannels.id, existing.id)).run();
    } else {
      db.insert(notifyChannels).values({ id: randomUUID(), userId: user.id, type: 'telegram', status: 'enabled', config, types: allOn(), sinceReminder: latestReminder(db), createdAt: at, updatedAt: at }).run();
    }
  });
  return m.tgReplyBound(user.username);
}

export const POLL_TIMEOUT_SEC = 30;
type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms));
/** 遇 429 按 retry_after 等待后重试（最多 MAX_RETRIES 次）；retry_after 超过上限或别的失败直接返回 */
async function withRetryAfter<T>(call: () => Promise<TgResult<T>>, sleep: Sleep): Promise<TgResult<T>> {
  for (let attempt = 0; ; attempt++) {
    const r = await call();
    if (r.ok || r.retryAfterMs === undefined || r.retryAfterMs > MAX_RETRY_AFTER_MS || attempt >= MAX_RETRIES) return r;
    await sleep(r.retryAfterMs);
  }
}
/**
 * 长轮询一次：没配 token 返回 'idle'；请求失败返回 'error'（调用方退避）；否则逐条处理并返回 'ok'。
 * 每条先把 offset 推到 update_id + 1 再处理：进程中途退出时宁可漏处理一条，不重复处理。
 */
export async function pollTelegramOnce(db: DB, deps: { fetchImpl?: Fetch; now: () => Date; timeoutSec?: number; sleep?: Sleep }): Promise<'idle' | 'ok' | 'error'> {
  const token = botSetting(db).token;
  if (!token) return 'idle';
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutSec = deps.timeoutSec ?? 0;
  const offset = getAppSetting<number>(db, OFFSET_KEY, 0);
  const sleep = deps.sleep ?? realSleep;
  const r = await withRetryAfter(() => tgCall<unknown[]>(fetchImpl, token, 'getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query'] }, (timeoutSec + 10) * 1000), sleep);
  if (!r.ok) {
    logger.warn('telegram poll failed', { error: r.error });
    return 'error';
  }
  // 轮询期间管理员换了或清空了 bot：这批更新不再处理
  if (botSetting(db).token !== token || !Array.isArray(r.result)) return 'ok';
  const updates = (r.result as { update_id?: unknown; message?: TgMessage; callback_query?: CallbackQuery }[])
    .filter((u): u is { update_id: number; message?: TgMessage; callback_query?: CallbackQuery } => typeof u?.update_id === 'number')
    .sort((a, b) => a.update_id - b.update_id);
  for (const u of updates) {
    // 每条都再核对一次：处理上一条时（等回复的那段）管理员可能换了或清空了 bot，这时停下，不把旧 bot 的 update_id 写进新 bot 的 offset
    if (botSetting(db).token !== token) break;
    if (u.update_id < getAppSetting<number>(db, OFFSET_KEY, 0)) continue;
    setAppSetting(db, OFFSET_KEY, u.update_id + 1);
    if (u.callback_query) {
      await handleCallback(db, u.callback_query, { now: deps.now(), call: caller(fetchImpl, token, sleep) });
      continue;
    }
    if (!u.message) continue;
    const reply = handleMessage(db, u.message, deps.now());
    if (!reply) continue;
    const sent = await withRetryAfter(() => tgCall(fetchImpl, token, 'sendMessage', { chat_id: u.message!.chat!.id, text: reply }), sleep);
    if (!sent.ok) logger.warn('telegram reply failed', { error: sent.error });
  }
  return 'ok';
}

const caller = (fetchImpl: Fetch, token: string, sleep: Sleep): TgCall => (method, body) => withRetryAfter(() => tgCall(fetchImpl, token, method, body), sleep);

/** 调度器每轮调用：配置了 bot 时发到点的草稿汇总（见 telegram-digest.ts） */
export async function sendTelegramDigests(db: DB, deps: { fetchImpl?: Fetch; now: () => Date; publicOrigin?: string; sleep?: Sleep }) {
  const token = botSetting(db).token;
  if (!token) return;
  await sendDigests(db, { now: deps.now(), publicOrigin: deps.publicOrigin, call: caller(deps.fetchImpl ?? fetch, token, deps.sleep ?? realSleep), redact: (x) => x.split(token).join('***') });
}
