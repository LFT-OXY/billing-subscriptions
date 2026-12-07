// Telegram 草稿汇总与按钮回调：每天在用户设定的时间（用户时区）发一条待处理草稿汇总，
// 可按钮处理的草稿（范围同 AI 确认，见 LedgerService.aiDraftProblem）带「确认」「丢弃」，末尾「全部确认」。
// 回调数据不可信：一律以发送者的 Telegram 用户 id 找绑定的站内用户，在其账本里重新检查后再执行，执行走网页同一条确认路径。
// 出站调用由 telegram-bot.ts 传入（带 429 重试）；日志只记用户 id 与脱敏的错误，不记账本内容。
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { addDays, todayIn } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { DB } from '../db/index.ts';
import { notifyChannels, telegramDigests, users, type DigestItem } from '../db/schema.ts';
import { logger } from '../logger.ts';
import { getSettings, ledgerOf } from './accounts-admin.ts';
import { rule, RuleError } from './errors.ts';
import { LedgerService } from './ledger.ts';
import { msg } from './messages.ts';
import { channelOf } from './notify.ts';
import type { TgResult } from './notify-telegram.ts';

type User = typeof users.$inferSelect;
type Digest = typeof telegramDigests.$inferSelect;
export type TgCall = <T>(method: string, body: Record<string, unknown>) => Promise<TgResult<T>>;
const m = msg.notify;
/** 汇总最多列出的草稿条数 */
export const DIGEST_MAX = 10;
/** 汇总记录（含商户与金额）保留的天数：更早的由调度器删掉，那些消息上的按钮仍按草稿归属处理，只是不再就地改写 */
export const DIGEST_KEEP_DAYS = 7;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** 回调数据：动作 + 草稿 id（确认 c、丢弃 d）或汇总 id（全部确认 a），都是 UUID，最长 38 字节 */
const CALLBACK_RE = /^([cda]):([0-9a-f-]{36})$/;

/** 设置汇总时间（HH:MM，用户时区）与开关；只在 Telegram 已绑定时可设 */
export function saveDigest(db: DB, user: User, input: Record<string, unknown>, now: Date) {
  const ch = channelOf(db, user.id, 'telegram');
  if (!ch?.config.chatId) rule(m.tgNotBound);
  const set: { digestEnabled?: boolean; digestTime?: string } = {};
  if (input.time !== undefined) {
    if (typeof input.time !== 'string' || !TIME_RE.test(input.time)) rule(m.digestTimeInvalid, 'time');
    set.digestTime = input.time as string;
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') rule(m.enabledInvalid, 'enabled');
    set.digestEnabled = input.enabled as boolean;
  }
  if (!Object.keys(set).length) rule(m.digestInvalid);
  db.update(notifyChannels).set({ ...set, updatedAt: now.toISOString() }).where(eq(notifyChannels.id, ch!.id)).run();
  const enabled = set.digestEnabled ?? ch!.digestEnabled;
  return { ok: true, message: enabled ? m.digestOn(set.digestTime ?? ch!.digestTime) : m.digestOff };
}

/** 某时区此刻的 HH:MM（24 小时制） */
function clockIn(timeZone: string, now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (k: string) => parts.find((p) => p.type === k)!.value;
  return `${get('hour')}:${get('minute')}`;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** 按码点截断，免得切开代理对 */
const clip = (s: string, max: number) => {
  const cps = [...s];
  return cps.length <= max ? s : `${cps.slice(0, max - 1).join('')}…`;
};
const ledgerFor = (db: DB, userId: string, today: string) => new LedgerService(db, { ledgerId: ledgerOf(db, userId).id, userId, today: () => today });

/** 消息正文：header、各行（序号 + 摘要 + 处理结果）、footer；header / footer 存的是已转义的 HTML */
function render(d: Pick<Digest, 'header' | 'footer' | 'items'>) {
  const lines = d.items.map((x, i) => {
    const state = x.state === 'pending' ? '' : x.state === 'web' ? ` · ${esc(clip(m.digestWeb(x.note ?? ''), 120))}` : ` · <b>${m.digestState[x.state]}</b>`;
    return `${i + 1}. ${esc(x.line)}${state}`;
  });
  return [d.header, ...(lines.length ? ['', m.digestListLead, ...lines] : []), ...(d.footer ? ['', d.footer] : [])].join('\n');
}
/** 还待处理的行各一排「确认 / 丢弃」，末尾「全部确认这 N 条」；都处理完返回 undefined（编辑时不带键盘即移除） */
function keyboard(d: Pick<Digest, 'id' | 'items'>) {
  const rows = d.items.flatMap((x, i) => (x.state === 'pending'
    ? [[{ text: m.digestConfirm(i + 1), callback_data: `c:${x.draftId}` }, { text: m.digestDiscard(i + 1), callback_data: `d:${x.draftId}` }]] : []));
  if (!rows.length) return undefined;
  return { inline_keyboard: [...rows, [{ text: m.digestConfirmAll(rows.length), callback_data: `a:${d.id}` }]] };
}
const messageBody = (d: Digest) => ({ text: render(d), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(keyboard(d) ? { reply_markup: keyboard(d) } : {}) });

/**
 * 调度器每轮调用：已绑定、渠道启用、汇总开启的用户，用户时区到了设定时间且今天还没处理过，就处理一次——
 * 先把 digestDay 记成今天（宁漏不重），有待处理草稿才发。发送失败只记日志，当天不再重发
 */
export async function sendDigests(db: DB, deps: { now: Date; publicOrigin?: string; call: TgCall; redact: (text: string) => string }) {
  pruneDigests(db, deps.now);
  const rows = db.select({ ch: notifyChannels, user: users }).from(notifyChannels).innerJoin(users, eq(users.id, notifyChannels.userId))
    .where(and(eq(notifyChannels.type, 'telegram'), eq(notifyChannels.status, 'enabled'), eq(notifyChannels.digestEnabled, true), eq(users.status, 'active'))).all();
  for (const { ch, user } of rows) {
    if (!ch.config.chatId) continue;
    const tz = getSettings(db, user.id).timezone;
    const today = todayIn(tz, deps.now);
    if (ch.digestDay === today || clockIn(tz, deps.now) < ch.digestTime) continue;
    try {
      await sendDigest(db, user.id, ch.id, ch.config.chatId, today, deps);
    } catch (e) {
      // 异常信息可能带出站请求的 URL（含 bot token），脱敏后再记
      logger.error('telegram digest error', { user: user.id, error: deps.redact(e instanceof Error ? e.message : String(e)) });
    }
  }
}

/** 删掉超过 DIGEST_KEEP_DAYS 天的汇总记录（按各用户时区的日期） */
function pruneDigests(db: DB, now: Date) {
  const owners = new Set(db.select({ userId: telegramDigests.userId }).from(telegramDigests).all().map((x) => x.userId));
  for (const userId of owners) {
    const cutoff = addDays(todayIn(getSettings(db, userId).timezone, now), -DIGEST_KEEP_DAYS);
    db.delete(telegramDigests).where(and(eq(telegramDigests.userId, userId), lt(telegramDigests.day, cutoff))).run();
  }
}

/** 绑定失效（解绑、换 bot、Telegram 账号被别人接走）时删掉这个用户的汇总记录；不给 userId 时删全部 */
export function dropDigests(db: DB, userId?: string) {
  db.delete(telegramDigests).where(userId ? eq(telegramDigests.userId, userId) : undefined).run();
}

async function sendDigest(db: DB, userId: string, channelId: string, chatId: string, today: string, deps: { publicOrigin?: string; call: TgCall }) {
  const claimed = db.update(notifyChannels).set({ digestDay: today })
    .where(and(eq(notifyChannels.id, channelId), or(isNull(notifyChannels.digestDay), ne(notifyChannels.digestDay, today)))).run().changes;
  if (!claimed) return;
  const ledger = ledgerFor(db, userId, today);
  const data = ledger.draftDigest(DIGEST_MAX);
  if (!data.total) return;
  const header = [`<b>${esc(m.digestTitle(t.date.md(today)))}</b>`, esc(m.digestCounts(data.total, data.imported, data.ai, data.manual))].join('\n');
  const link = deps.publicOrigin ? `${deps.publicOrigin.replace(/\/$/, '')}/drafts` : null;
  const footer = !data.others ? ''
    : !data.items.length ? (link ? `<a href="${esc(link).replace(/"/g, '&quot;')}">${esc(m.digestOthersLink)}</a>` : esc(m.digestAllNoLink))
      : link ? `${esc(m.digestOthers(data.others))}<a href="${esc(link).replace(/"/g, '&quot;')}">${esc(m.digestOthersLink)}</a>` : esc(m.digestOthersNoLink(data.others));
  const items: DigestItem[] = data.items.map((x) => ({ draftId: x.id, line: `${x.date.slice(5)} ${clip(x.name, 40)} ${x.money}`, state: 'pending' }));
  const digest = db.insert(telegramDigests).values({ id: randomUUID(), userId, ledgerId: ledger.ledgerId, day: today, chatId, header, footer, items }).onConflictDoNothing().returning().get();
  if (!digest) return;
  const r = await deps.call<{ message_id?: unknown }>('sendMessage', { chat_id: Number(chatId), ...messageBody(digest) });
  if (!r.ok) {
    logger.warn('telegram digest failed', { user: userId, error: r.error });
    return;
  }
  if (typeof r.result?.message_id === 'number') db.update(telegramDigests).set({ messageId: r.result.message_id }).where(eq(telegramDigests.id, digest.id)).run();
}

export interface CallbackQuery { id?: unknown; from?: { id?: unknown }; data?: unknown; message?: { message_id?: unknown; chat?: { id?: unknown } } }

/** 以回调发送者的 Telegram 用户 id 找绑定的站内用户（渠道里存的 tgUserId）；未绑定或账号停用返回 undefined */
function boundUser(db: DB, fromId: unknown) {
  if (typeof fromId !== 'number') return undefined;
  const ch = db.select().from(notifyChannels).where(eq(notifyChannels.type, 'telegram')).all().find((x) => !!x.config.chatId && x.config.tgUserId === String(fromId));
  const user = ch ? db.select().from(users).where(eq(users.id, ch.userId)).get() : undefined;
  return user?.status === 'active' ? user : undefined;
}

/**
 * 处理一条按钮回调。执行前重新检查：已处理 → 「已处理」不重复入账；新出现阻碍项、导入或提议 → 回答原因并提示去网页。
 * 确认走 confirmAiDrafts（即网页单条确认的 confirmDraft），丢弃走 discardDraft。之后 answerCallbackQuery，再按汇总的最新状态重绘原消息
 */
export async function handleCallback(db: DB, cq: CallbackQuery, deps: { now: Date; call: TgCall }) {
  if (typeof cq.id !== 'string') return;
  const reply = async (text: string) => {
    const r = await deps.call('answerCallbackQuery', { callback_query_id: cq.id, text: clip(text, 200) });
    if (!r.ok) logger.warn('telegram answer failed', { error: r.error });
  };
  const match = typeof cq.data === 'string' ? CALLBACK_RE.exec(cq.data) : null;
  const user = boundUser(db, cq.from?.id);
  if (!user) return reply(m.cbNotBound);
  if (!match) return reply(m.cbInvalid);
  const [, action, id] = match;
  const today = todayIn(getSettings(db, user.id).timezone, deps.now);
  const ledger = ledgerFor(db, user.id, today);
  const mine = (d: Digest | undefined) => (d && d.userId === user.id ? d : undefined);

  let digest: Digest | undefined;
  let answer: string;
  if (action === 'a') {
    digest = mine(db.select().from(telegramDigests).where(eq(telegramDigests.id, id)).get());
    if (!digest) return reply(m.cbInvalid);
    answer = confirmAll(ledger, digest.items);
  } else {
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    if (typeof chatId === 'number' && typeof messageId === 'number') {
      digest = mine(db.select().from(telegramDigests).where(and(eq(telegramDigests.chatId, String(chatId)), eq(telegramDigests.messageId, messageId))).get());
    }
    const item = digest?.items.find((x) => x.draftId === id);
    const r = actOne(ledger, action as 'c' | 'd', id);
    if (!r) return reply(m.cbNotFound);
    if (item) Object.assign(item, r.state);
    answer = r.answer;
  }
  if (digest) db.update(telegramDigests).set({ items: digest.items }).where(eq(telegramDigests.id, digest.id)).run();
  await reply(answer);
  if (digest?.messageId != null) {
    const r = await deps.call('editMessageText', { chat_id: Number(digest.chatId), message_id: digest.messageId, ...messageBody(digest) });
    if (!r.ok) logger.warn('telegram digest edit failed', { user: user.id, error: r.error });
  }
}

type ItemState = Pick<DigestItem, 'state' | 'note'>;
/** 单条确认或丢弃；草稿不在这个用户的账本里返回 null（不改任何东西） */
function actOne(ledger: LedgerService, action: 'c' | 'd', id: string): { state: ItemState; answer: string } | null {
  const problem = ledger.aiDraftProblem(id);
  if (problem?.code === 'missing') return null;
  if (problem?.code === 'handled') return { state: { state: 'handled' }, answer: m.cbHandled };
  if (problem) {
    const reason = problem.reasons?.join('；') ?? problem.message;
    return { state: { state: 'web', note: reason }, answer: problem.reasons ? m.cbToWeb(reason) : problem.message };
  }
  if (action === 'd') {
    try {
      ledger.discardDraft(id);
    } catch (e) {
      // 检查之后不会再变（同一线程里同步执行）；保险起见只按「已处理」回答规则拒绝
      if (!(e instanceof RuleError)) throw e;
      return { state: { state: 'handled' }, answer: m.cbHandled };
    }
    return { state: { state: 'discarded' }, answer: m.cbDiscarded };
  }
  const r = ledger.confirmAiDrafts([id]).data!.items[0];
  return r.status === 'confirmed' ? { state: { state: 'confirmed' }, answer: r.message } : { state: { state: 'web', note: r.reason }, answer: m.cbToWeb(r.reason) };
}

/** 「全部确认」：汇总里还待处理的行逐条重新检查，能确认的一起交给 confirmAiDrafts（每条各自事务），逐行记下结果 */
function confirmAll(ledger: LedgerService, items: DigestItem[]) {
  const pending = items.filter((x) => x.state === 'pending');
  if (!pending.length) return m.cbAllHandled;
  const ready: DigestItem[] = [];
  for (const x of pending) {
    const problem = ledger.aiDraftProblem(x.draftId);
    if (!problem) ready.push(x);
    else if (problem.code === 'handled') x.state = 'handled';
    else Object.assign(x, { state: 'web', note: problem.reasons?.join('；') ?? problem.message });
  }
  let ok = 0;
  if (ready.length) {
    const res = ledger.confirmAiDrafts(ready.map((x) => x.draftId)).data!.items;
    ready.forEach((x, i) => {
      const r = res[i];
      if (r.status === 'confirmed') {
        x.state = 'confirmed';
        ok++;
      } else Object.assign(x, { state: 'web', note: r.reason });
    });
  }
  return m.cbAll(ok, pending.length - ok);
}
