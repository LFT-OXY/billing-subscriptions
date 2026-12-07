// 推送通知：渠道配置、提醒类型开关与投递。投递核心与渠道无关，各渠道只实现 ChannelAdapter.send（Bark 见 notify-bark.ts）。
// 秘密（device key 等）存在 config 里：接口只回 keySet、导出不含、日志不记。
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { DB } from '../db/index.ts';
import { CHANNEL_TYPES, notifyChannels, notifyDeliveries, reminders, users, type ChannelType } from '../db/schema.ts';
import { logger } from '../logger.ts';
import { msg } from './messages.ts';
import { rule, RuleError } from './errors.ts';
import { barkAdapter, checkDeviceKey, normalizeBarkServer } from './notify-bark.ts';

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

export const MAX_RETRIES = 3;
export const AUTO_DISABLE_AFTER = 5;
const RETRY_DELAYS = [1000, 3000, 10_000];

export interface PushMessage { title: string; body: string; group: string; url?: string }
export type SendResult = { ok: true } | { ok: false; error: string; retryAfterMs?: number };
export interface ChannelAdapter { send(config: Record<string, string>, message: PushMessage, fetchImpl: Fetch): Promise<SendResult> }
const ADAPTERS: Record<ChannelType, ChannelAdapter> = { bark: barkAdapter };

export interface DeliverDeps { now: () => Date; fetchImpl?: Fetch; publicOrigin?: string; sleep?: (ms: number) => Promise<void> }
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const channelType = (v: string): ChannelType => (CHANNEL_TYPES.includes(v as ChannelType) ? (v as ChannelType) : rule(m.unknownChannel, 'type'));
const channelOf = (db: DB, userId: string, type: ChannelType) => db.select().from(notifyChannels).where(and(eq(notifyChannels.userId, userId), eq(notifyChannels.type, type))).get();
/** 当前提醒表的最大 rowid：启用渠道时记下，之后只推比它新的 */
const latestReminder = (db: DB) => db.select({ n: sql<number>`coalesce(max(rowid), 0)` }).from(reminders).get()!.n;
const allOn = () => Object.fromEntries(NOTIFY_TYPES.map((x) => [x, true])) as Record<string, boolean>;

function view(ch: Channel, user: Pick<User, 'role'>) {
  const types = Object.fromEntries(typesFor(user).map((x) => [x, ch.types[x] !== false]));
  const base = { status: ch.status, failCount: ch.failCount, types, keySet: !!ch.config.deviceKey };
  return ch.type === 'bark' ? { ...base, server: ch.config.server } : base;
}

export function notifySettings(db: DB, user: User) {
  const bark = channelOf(db, user.id, 'bark');
  return { types: typesFor(user), channels: { bark: bark ? view(bark, user) : null } };
}

/** 新建或修改 Bark：首次必须填 key；之后 key 留空表示不改 */
export function saveBark(db: DB, user: User, input: Record<string, unknown>, now: Date) {
  const server = normalizeBarkServer(input.server);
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
  if (!ch.config.deviceKey) rule(m.deviceKeyRequired, 'deviceKey');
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
  const ch = channelOf(db, user.id, type);
  if (!ch?.config.deviceKey) rule(m.notConfigured);
  const r = await ADAPTERS[type].send(ch!.config, { title: m.testTitle, body: m.testBody, group: m.group, url: link(deps.publicOrigin, '/settings') }, deps.fetchImpl ?? fetch);
  if (!r.ok) {
    logger.warn('notify test failed', { user: user.id, channel: type });
    throw new RuleError(m.testFailed(r.error), 'test', 502);
  }
  return { ok: true, message: m.testOk };
}

/** 失败重试 MAX_RETRIES 次；渠道给了 retryAfterMs（如 Telegram 429）时按它等 */
async function sendWithRetry(adapter: ChannelAdapter, ch: Channel, message: PushMessage, f: Fetch, sleep: (ms: number) => Promise<void>) {
  let attempts = 0;
  for (;;) {
    attempts++;
    const r = await adapter.send(ch.config, message, f);
    if (r.ok || attempts > MAX_RETRIES) return { r, attempts };
    await sleep(r.retryAfterMs ?? RETRY_DELAYS[attempts - 1]);
  }
}

function remindUser(db: DB, userId: string, kind: string, refKey: string, title: string) {
  db.insert(reminders).values({ id: randomUUID(), userId, ledgerId: null, kind, refKey, title, link: '/settings', tone: 'warning' }).onConflictDoNothing().run();
}

/**
 * 把各启用渠道「启用之后新增、开启了该类型」的提醒各推送一次。由调度器每轮调用。
 * 先插入投递记录（提醒 + 渠道唯一）再发送：进程中途退出时宁可漏推，不重复推。
 */
export async function deliverNotifications(db: DB, deps: DeliverDeps) {
  const f = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? realSleep;
  const chans = db.select({ ch: notifyChannels, role: users.role }).from(notifyChannels).innerJoin(users, eq(users.id, notifyChannels.userId))
    .where(and(eq(notifyChannels.status, 'enabled'), eq(users.status, 'active'))).all();
  for (const { ch: initial, role } of chans) {
    const allowed = typesFor({ role }) as string[];
    const rows = db.select({ r: reminders, rowid: sql<number>`${reminders}.rowid` }).from(reminders)
      .where(and(eq(reminders.userId, initial.userId), gt(sql`${reminders}.rowid`, initial.sinceReminder))).orderBy(asc(sql`${reminders}.rowid`)).all();
    for (const { r, rowid } of rows) {
      const ch = db.select().from(notifyChannels).where(eq(notifyChannels.id, initial.id)).get();
      if (!ch || ch.status !== 'enabled') break;
      db.update(notifyChannels).set({ sinceReminder: rowid }).where(eq(notifyChannels.id, ch.id)).run();
      const type = KIND_TYPE[r.kind];
      if (!type || !allowed.includes(type) || ch.types[type] === false) continue;
      const deliveryId = randomUUID();
      const claimed = db.insert(notifyDeliveries).values({ id: deliveryId, channelId: ch.id, reminderId: r.id, status: 'pending', createdAt: deps.now().toISOString() }).onConflictDoNothing().run().changes;
      if (!claimed) continue;
      const message = { title: t.notifyType[type], body: r.title, group: m.group, url: link(deps.publicOrigin, r.link) };
      const { r: res, attempts } = await sendWithRetry(ADAPTERS[ch.type], ch, message, f, sleep);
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
        remindUser(db, ch.userId, 'push-failed', `push-failed:${deliveryId}`, t.reminder.pushFailed(name, res.error));
        if (off) remindUser(db, ch.userId, 'channel-auto-disabled', `channel-off:${deliveryId}`, t.reminder.channelAutoDisabled(name, failCount));
      });
    }
  }
}

/** 导出：只带类型开关与服务器地址，不含 device key */
export function exportChannels(db: DB, userId: string) {
  return db.select().from(notifyChannels).where(eq(notifyChannels.userId, userId)).orderBy(asc(notifyChannels.type)).all()
    .map((ch) => ({ type: ch.type, server: ch.config.server, types: { ...allOn(), ...ch.types } }));
}

/** 恢复：逐项校验，不合法整份拒绝（调用方在事务里）；渠道恢复为停用、key 清空待重填。返回是否恢复了 Bark */
export function restoreChannels(db: DB, userId: string, list: unknown) {
  if (!Array.isArray(list)) rule(t.rule.restoreInvalid);
  let bark = false;
  for (const x of list as unknown[]) {
    const item = x as { type?: unknown; server?: unknown; types?: unknown };
    if (!item || typeof item !== 'object' || item.type !== 'bark') rule(t.rule.restoreInvalid);
    let server: string;
    try {
      server = normalizeBarkServer(item.server);
    } catch (e) {
      if (e instanceof RuleError) rule(t.rule.restoreInvalid);
      throw e;
    }
    const types = item.types;
    if (!types || typeof types !== 'object' || Array.isArray(types)) rule(t.rule.restoreInvalid);
    const entries = Object.entries(types as Record<string, unknown>);
    if (entries.some(([k, v]) => !NOTIFY_TYPES.includes(k as NotifyType) || typeof v !== 'boolean')) rule(t.rule.restoreInvalid);
    const values = { status: 'disabled' as const, config: { server: server!, deviceKey: '' }, types: { ...allOn(), ...Object.fromEntries(entries) } as Record<string, boolean>, failCount: 0 };
    const existing = channelOf(db, userId, 'bark');
    if (existing) db.update(notifyChannels).set(values).where(eq(notifyChannels.id, existing.id)).run();
    else db.insert(notifyChannels).values({ id: randomUUID(), userId, type: 'bark', ...values }).run();
    bark = true;
  }
  return bark;
}
