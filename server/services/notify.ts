// 推送通知：渠道配置、提醒类型开关与投递。投递核心与渠道无关，各渠道只实现 ChannelAdapter.send
// （Bark 见 notify-bark.ts，Telegram 见 notify-telegram.ts；bot 配置、绑定与轮询见 telegram-bot.ts）。
// 秘密（device key 等）与 Telegram 绑定存在 config 里：接口只回 keySet / 账号名、导出不含、日志不记。
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { AUTO_DISABLE_AFTER, MAX_RETRIES } from '../../shared/notify.ts';
import type { DB } from '../db/index.ts';
import { CHANNEL_TYPES, notifyChannels, notifyDeliveries, reminders, users, type ChannelType } from '../db/schema.ts';
import { logger } from '../logger.ts';
import { msg } from './messages.ts';
import { rule, RuleError } from './errors.ts';
import { getAppSetting, setAppSetting } from './accounts-admin.ts';
import { assertServerAllowed, barkAdapter, checkDeviceKey, defaultResolveHost, normalizeBarkServer, pinnedFetch, type BarkFetch, type ResolveHost } from './notify-bark.ts';
import { botSetting, telegramAdapter } from './notify-telegram.ts';

type User = typeof users.$inferSelect;
type Channel = typeof notifyChannels.$inferSelect;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const m = msg.notify;

/** 提醒中心的 9 类提醒（推送开关的粒度）；「备份失败」只对管理员 */
export const NOTIFY_TYPES = ['due', 'trial', 'price-change', 'grace', 'auto-posted', 'repayment', 'calibrate', 'fx-failed', 'backup-failed'] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number];
const ADMIN_ONLY: NotifyType[] = ['backup-failed'];
/** 提醒 kind → 推送类型。不在表里的（推送失败、渠道已自动停用等通知系统自己写的提醒）只进提醒中心、不推送 */
const KIND_TYPE: Record<string, NotifyType> = {
  'due-tomorrow': 'due', trial: 'trial', 'price-change': 'price-change', grace: 'grace', missed: 'grace', 'auto-posted': 'auto-posted',
  repayment: 'repayment', calibrate: 'calibrate', 'fx-failed': 'fx-failed', 'backup-failed': 'backup-failed',
};
const typesFor = (user: Pick<User, 'role'>) => NOTIFY_TYPES.filter((x) => user.role === 'admin' || !ADMIN_ONLY.includes(x));

/** 渠道要求的等待（Telegram 429 的 retry_after）最多等这么久；更长就不等，这次按失败处理，免得拖住整轮调度 */
export const MAX_RETRY_AFTER_MS = 60_000;
const RETRY_DELAYS = [1000, 3000, 10_000];

export interface PushMessage { title: string; body: string; group: string; url?: string }
export type SendResult = { ok: true } | { ok: false; error: string; retryAfterMs?: number };
/** 发送时的环境：出站请求、主机名解析（测试里换成假的）、管理员的「允许内网 Bark 服务器」开关与当前 bot token（没配为 undefined）。
 * Bark 的出站请求单独走 barkFetch（第三个参数是已检查的地址），默认锁定地址的 pinnedFetch，不从通用 fetchImpl 回退 */
export interface SendContext { fetchImpl: Fetch; barkFetch: BarkFetch; resolveHost: ResolveHost; allowPrivateBark: boolean; telegramToken?: string }
export interface ChannelAdapter { send(config: Record<string, string>, message: PushMessage, ctx: SendContext): Promise<SendResult> }
const ADAPTERS: Record<ChannelType, ChannelAdapter> = { bark: barkAdapter, telegram: telegramAdapter };

export interface DeliverDeps { now: () => Date; fetchImpl?: Fetch; barkFetch?: BarkFetch; publicOrigin?: string; sleep?: (ms: number) => Promise<void>; resolveHost?: ResolveHost }

/** 全站设置：允许把 Bark 服务器填成内网地址（默认关，只有管理员能改） */
const ALLOW_PRIVATE_KEY = 'notify-allow-private-bark';
export const notifyAdminSettings = (db: DB) => ({ allowPrivateBark: getAppSetting<boolean>(db, ALLOW_PRIVATE_KEY, false) === true });
export function saveNotifyAdminSettings(db: DB, input: Record<string, unknown>) {
  if (typeof input.allowPrivateBark !== 'boolean') rule(m.allowPrivateInvalid, 'allowPrivateBark');
  setAppSetting(db, ALLOW_PRIVATE_KEY, input.allowPrivateBark);
  return { ok: true, message: input.allowPrivateBark ? m.allowPrivateOn : m.allowPrivateOff, settings: notifyAdminSettings(db) };
}
const sendContext = (db: DB, deps: Pick<DeliverDeps, 'fetchImpl' | 'barkFetch' | 'resolveHost'>): SendContext => ({
  fetchImpl: deps.fetchImpl ?? fetch, barkFetch: deps.barkFetch ?? pinnedFetch, resolveHost: deps.resolveHost ?? defaultResolveHost, allowPrivateBark: notifyAdminSettings(db).allowPrivateBark,
  telegramToken: botSetting(db).token ?? undefined,
});
/** 日志里抹掉渠道配置里的秘密（服务器地址以外的值）与 bot token */
const redactConfig = (text: string, config: Record<string, string>, token?: string) =>
  Object.entries({ ...config, token: token ?? '' }).reduce((acc, [k, v]) => (k === 'server' || k === 'rebind' || !v ? acc : acc.split(v).join('***')), text);
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const channelType = (v: string): ChannelType => (CHANNEL_TYPES.includes(v as ChannelType) ? (v as ChannelType) : rule(m.unknownChannel, 'type'));
export const channelOf = (db: DB, userId: string, type: ChannelType) => db.select().from(notifyChannels).where(and(eq(notifyChannels.userId, userId), eq(notifyChannels.type, type))).get();
/** 当前提醒的最大序号（reminders.seq，不复用）：启用渠道时记下，之后只推比它新的 */
export const latestReminder = (db: DB) => db.select({ n: sql<number>`coalesce(max(${reminders.seq}), 0)` }).from(reminders).get()!.n;
export const allOn = () => Object.fromEntries(NOTIFY_TYPES.map((x) => [x, true])) as Record<string, boolean>;

function view(ch: Channel, user: Pick<User, 'role'>) {
  const types = Object.fromEntries(typesFor(user).map((x) => [x, ch.types[x] !== false]));
  const base = { status: ch.status, failCount: ch.failCount, types };
  return ch.type === 'bark'
    ? { ...base, keySet: !!ch.config.deviceKey, server: ch.config.server }
    : { ...base, bound: !!ch.config.chatId, account: ch.config.chatId ? ch.config.account : null, rebind: !ch.config.chatId && !!ch.config.rebind, digest: { enabled: ch.digestEnabled, time: ch.digestTime } };
}

/** telegramBot：管理员配置了 bot 时给出用户名（生成绑定链接用），没配为 null */
export function notifySettings(db: DB, user: User) {
  const bark = channelOf(db, user.id, 'bark');
  const telegram = channelOf(db, user.id, 'telegram');
  const bot = botSetting(db);
  return {
    types: typesFor(user),
    channels: { bark: bark ? view(bark, user) : null, telegram: telegram ? view(telegram, user) : null },
    telegramBot: bot.token && bot.username ? { username: bot.username } : null,
  };
}

/** 渠道能不能发：Bark 要有 device key；Telegram 要管理员配了 bot、且已绑定。能发返回 null */
function notReady(db: DB, ch: Channel): { message: string; field?: string } | null {
  if (ch.type === 'bark') return ch.config.deviceKey ? null : { message: m.deviceKeyRequired, field: 'deviceKey' };
  if (!botSetting(db).token) return { message: m.tgBotMissing };
  return ch.config.chatId ? null : { message: m.tgNotBound };
}

/** 新建或修改 Bark：首次必须填 key；之后 key 留空表示不改 */
export async function saveBark(db: DB, user: User, input: Record<string, unknown>, now: Date, deps: Pick<DeliverDeps, 'resolveHost'> = {}) {
  const server = normalizeBarkServer(input.server);
  await assertServerAllowed(server, sendContext(db, deps));
  const existing = channelOf(db, user.id, 'bark');
  const keyGiven = typeof input.deviceKey === 'string' && input.deviceKey.trim() !== '';
  const deviceKey = keyGiven || !existing?.config.deviceKey ? checkDeviceKey(input.deviceKey) : existing.config.deviceKey;
  const at = now.toISOString();
  if (existing) {
    db.update(notifyChannels).set({ config: { server, deviceKey }, updatedAt: at }).where(eq(notifyChannels.id, existing.id)).run();
  } else {
    db.insert(notifyChannels).values({
      id: randomUUID(), userId: user.id, type: 'bark', status: 'enabled', config: { server, deviceKey }, types: allOn(), sinceReminder: latestReminder(db), createdAt: at, updatedAt: at,
    }).run();
  }
  return { ok: true, message: m.saved(m.channel.bark) };
}

export function setChannelEnabled(db: DB, user: User, typeParam: string, enabled: unknown, now: Date) {
  const type = channelType(typeParam);
  if (typeof enabled !== 'boolean') rule(m.enabledInvalid, 'enabled');
  const ch = channelOf(db, user.id, type) ?? rule(m.notConfigured);
  const at = now.toISOString();
  if (!enabled) {
    db.update(notifyChannels).set({ status: 'disabled', updatedAt: at }).where(eq(notifyChannels.id, ch.id)).run();
    return { ok: true, message: m.disabled(m.channel[type]) };
  }
  const problem = notReady(db, ch);
  if (problem) rule(problem.message, problem.field);
  // 重新启用：清零连续失败；停用期间的提醒不补推
  db.update(notifyChannels).set({ status: 'enabled', failCount: 0, sinceReminder: latestReminder(db), updatedAt: at }).where(eq(notifyChannels.id, ch.id)).run();
  return { ok: true, message: m.enabled(m.channel[type]) };
}

/** 只改传来的那几类；成员不能开关「备份失败」 */
export function setChannelTypes(db: DB, user: User, typeParam: string, input: unknown) {
  const type = channelType(typeParam);
  const ch = channelOf(db, user.id, type) ?? rule(m.notConfigured);
  const allowed = typesFor(user) as string[];
  if (!input || typeof input !== 'object' || Array.isArray(input)) rule(m.typesInvalid, 'types');
  const entries = Object.entries(input as Record<string, unknown>);
  if (!entries.length || entries.some(([k, v]) => !allowed.includes(k) || typeof v !== 'boolean')) rule(m.typesInvalid, 'types');
  db.update(notifyChannels).set({ types: { ...ch.types, ...(Object.fromEntries(entries) as Record<string, boolean>) } }).where(eq(notifyChannels.id, ch.id)).run();
  return { ok: true, message: m.typesSaved };
}

const link = (origin: string | undefined, path: string | null) => (origin && path ? `${origin.replace(/\/$/, '')}${path}` : undefined);

/** 测试消息：当场同步发送一次，不重试，不计入连续失败 */
export async function sendTest(db: DB, user: User, typeParam: string, deps: DeliverDeps) {
  const type = channelType(typeParam);
  const ch = channelOf(db, user.id, type) ?? rule(m.notConfigured);
  const problem = notReady(db, ch);
  if (problem) rule(type === 'bark' ? m.notConfigured : problem.message);
  const ctx = sendContext(db, deps);
  const body = type === 'telegram' ? m.tgTestBody : m.testBody;
  const r = await safeSend(ADAPTERS[type], ch, { title: m.testTitle, body, group: m.group, url: link(deps.publicOrigin, '/settings') }, ctx);
  if (!r.ok) {
    logger.warn('notify test failed', { user: user.id, channel: type });
    throw new RuleError(m.testFailed(r.error), 'test', 502);
  }
  return { ok: true, message: m.testOk };
}

/** 适配器抛出的意外异常（如读响应时连接中断）按一次发送失败处理，记 error 日志（抹掉秘密） */
async function safeSend(adapter: ChannelAdapter, ch: Channel, message: PushMessage, ctx: SendContext): Promise<SendResult> {
  try {
    return await adapter.send(ch.config, message, ctx);
  } catch (e) {
    logger.error('notify send error', { user: ch.userId, channel: ch.type, error: redactConfig(e instanceof Error ? e.message : String(e), ch.config, ctx.telegramToken) });
    return { ok: false, error: m.unreachable };
  }
}

/** 失败重试 MAX_RETRIES 次；渠道给了 retryAfterMs（如 Telegram 429）时按它等 */
async function sendWithRetry(adapter: ChannelAdapter, ch: Channel, message: PushMessage, ctx: SendContext, sleep: (ms: number) => Promise<void>) {
  let attempts = 0;
  for (;;) {
    attempts++;
    const r = await safeSend(adapter, ch, message, ctx);
    if (r.ok || attempts > MAX_RETRIES || (r.retryAfterMs ?? 0) > MAX_RETRY_AFTER_MS) return { r, attempts };
    await sleep(r.retryAfterMs ?? RETRY_DELAYS[attempts - 1]);
  }
}

export function remindUser(db: DB, userId: string, kind: string, refKey: string, title: string) {
  db.insert(reminders).values({ id: randomUUID(), userId, ledgerId: null, kind, refKey, title, link: '/settings', tone: 'warning' }).onConflictDoNothing().run();
}

/**
 * 把各启用渠道「启用之后新增、开启了该类型」的提醒各推送一次。由调度器每轮调用。
 * 先插入投递记录（提醒 + 渠道唯一）再发送：进程中途退出时宁可漏推，不重复推。
 */
export async function deliverNotifications(db: DB, deps: DeliverDeps) {
  const ctx = sendContext(db, deps);
  const sleep = deps.sleep ?? realSleep;
  const chans = db.select({ ch: notifyChannels, role: users.role }).from(notifyChannels).innerJoin(users, eq(users.id, notifyChannels.userId))
    .where(and(eq(notifyChannels.status, 'enabled'), eq(users.status, 'active'))).all();
  for (const { ch: initial, role } of chans) {
    // 管理员清空 bot 时 Telegram 渠道已全部停用；这里再挡一下，免得没有 bot 时空记失败
    if (initial.type === 'telegram' && !ctx.telegramToken) continue;
    // 一个渠道出意外不影响其他渠道和调度器后面的任务
    try {
      await deliverChannel(db, initial, role, ctx, sleep, deps);
    } catch (e) {
      logger.error('notify channel failed', { user: initial.userId, channel: initial.type, error: redactConfig(e instanceof Error ? e.message : String(e), initial.config, ctx.telegramToken) });
    }
  }
}

async function deliverChannel(db: DB, initial: Channel, role: User['role'], ctx: SendContext, sleep: (ms: number) => Promise<void>, deps: DeliverDeps) {
    const allowed = typesFor({ role }) as string[];
    const rows = db.select().from(reminders)
      .where(and(eq(reminders.userId, initial.userId), gt(reminders.seq, initial.sinceReminder))).orderBy(asc(reminders.seq)).all();
    for (const r of rows) {
      const ch = db.select().from(notifyChannels).where(eq(notifyChannels.id, initial.id)).get();
      if (!ch || ch.status !== 'enabled') break;
      db.update(notifyChannels).set({ sinceReminder: r.seq! }).where(eq(notifyChannels.id, ch.id)).run();
      const type = KIND_TYPE[r.kind];
      if (!type || !allowed.includes(type) || ch.types[type] === false) continue;
      const deliveryId = randomUUID();
      const claimed = db.insert(notifyDeliveries).values({ id: deliveryId, channelId: ch.id, reminderId: r.id, status: 'pending', createdAt: deps.now().toISOString() }).onConflictDoNothing().run().changes;
      if (!claimed) continue;
      const message = { title: t.notifyType[type], body: r.title, group: m.group, url: link(deps.publicOrigin, r.link) };
      const { r: res, attempts } = await sendWithRetry(ADAPTERS[ch.type], ch, message, ctx, sleep);
      const at = deps.now().toISOString();
      if (res.ok) {
        db.transaction(() => {
          db.update(notifyDeliveries).set({ status: 'sent', attempts, sentAt: at }).where(eq(notifyDeliveries.id, deliveryId)).run();
          db.update(notifyChannels).set({ failCount: 0 }).where(eq(notifyChannels.id, ch.id)).run();
        });
        continue;
      }
      const failCount = ch.failCount + 1;
      const name = m.channel[ch.type];
      logger.warn('notify delivery failed', { user: ch.userId, channel: ch.type, attempts, failCount });
      db.transaction(() => {
        db.update(notifyDeliveries).set({ status: 'failed', attempts, error: res.error }).where(eq(notifyDeliveries.id, deliveryId)).run();
        const off = failCount >= AUTO_DISABLE_AFTER;
        db.update(notifyChannels).set({ failCount, ...(off ? { status: 'auto-disabled' as const, updatedAt: at } : {}) }).where(eq(notifyChannels.id, ch.id)).run();
        remindUser(db, ch.userId, 'push-failed', `push-failed:${deliveryId}`, t.reminder.pushFailed(name, MAX_RETRIES, res.error));
        if (off) remindUser(db, ch.userId, 'channel-auto-disabled', `channel-off:${deliveryId}`, t.reminder.channelAutoDisabled(name, failCount));
      });
    }
}

/** 导出：只带类型开关（Bark 另带服务器地址），不含 device key 与 Telegram 绑定 */
export function exportChannels(db: DB, userId: string) {
  return db.select().from(notifyChannels).where(eq(notifyChannels.userId, userId)).orderBy(asc(notifyChannels.type)).all()
    .map((ch) => {
      const types = { ...allOn(), ...ch.types };
      return ch.type === 'bark' ? { type: ch.type, server: ch.config.server, types } : { type: ch.type, types };
    });
}

export type RestoredChannels = Partial<Record<ChannelType, 'created' | 'merged'>>;
/**
 * 恢复：逐项校验，不合法整份拒绝（调用方在事务里）。用户已有同类渠道时只合并类型开关，保留 key / 绑定、地址与状态（'merged'）；
 * 没有时按文件建一个停用的渠道（'created'）：Bark 待重填 key，Telegram 待重新绑定。返回文件里出现的各类渠道的处理结果
 */
export function restoreChannels(db: DB, userId: string, list: unknown): RestoredChannels {
  if (!Array.isArray(list)) rule(t.rule.restoreInvalid);
  const done: RestoredChannels = {};
  for (const x of list as unknown[]) {
    const item = x as { type?: unknown; server?: unknown; types?: unknown };
    if (!item || typeof item !== 'object' || !CHANNEL_TYPES.includes(item.type as ChannelType)) rule(t.rule.restoreInvalid);
    const type = item.type as ChannelType;
    // Telegram 绑定不随导出迁移：新建的渠道标记「需要重新绑定」，界面据此说明原因
    let config: Record<string, string> = { rebind: 'restored' };
    if (type === 'bark') {
      try {
        config = { server: normalizeBarkServer(item.server), deviceKey: '' };
      } catch (e) {
        if (e instanceof RuleError) rule(t.rule.restoreInvalid);
        throw e;
      }
    }
    const types = item.types;
    if (!types || typeof types !== 'object' || Array.isArray(types)) rule(t.rule.restoreInvalid);
    const entries = Object.entries(types as Record<string, unknown>);
    if (entries.some(([k, v]) => !NOTIFY_TYPES.includes(k as NotifyType) || typeof v !== 'boolean')) rule(t.rule.restoreInvalid);
    const fileTypes = Object.fromEntries(entries) as Record<string, boolean>;
    const existing = channelOf(db, userId, type);
    if (existing) {
      db.update(notifyChannels).set({ types: { ...existing.types, ...fileTypes } }).where(eq(notifyChannels.id, existing.id)).run();
      done[type] = 'merged';
    } else {
      db.insert(notifyChannels).values({ id: randomUUID(), userId, type, status: 'disabled', config, types: { ...allOn(), ...fileTypes }, failCount: 0 }).run();
      done[type] = 'created';
    }
  }
  return done;
}
