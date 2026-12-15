// 账号、邀请与个人设置。管理员只能看到账号信息，看不到任何账本内容。
import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, gt, isNull } from 'drizzle-orm';
import { isValidTimeZone } from '../../shared/dates.ts';
import { isGlassTint, type GlassTint } from '../../shared/settings.ts';
import type { DB } from '../db/index.ts';
import { appSettings, invites, isTheme, ledgers, userSettings, users, type Theme } from '../db/schema.ts';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { destroyUserSessions, hashToken, newToken } from '../auth/sessions.ts';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../auth/totp.ts';
import { msg } from './messages.ts';
import { removeUnder } from './files.ts';
import path from 'node:path';
import { rule, RuleError } from './errors.ts';
import { createUserWithLedger } from './users.ts';
import { reimbursementMessages } from './reimbursement-messages.ts';

const accountFields = { id: users.id, username: users.username, role: users.role, status: users.status, createdAt: users.createdAt, lastLoginAt: users.lastLoginAt, totpEnabled: users.totpEnabled };

function validateCredentials(username: unknown, password: unknown) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_.\-一-龥]{2,32}$/.test(username.trim())) rule(msg.auth.usernameInvalid, 'username');
  if (typeof password !== 'string' || password.length < 10) rule(msg.auth.passwordTooShort, 'password');
  return { username: (username as string).trim(), password: password as string };
}
export function needsSetup(db: DB) {
  return db.select({ n: count() }).from(users).get()!.n === 0;
}
export function createAccount(db: DB, input: { username: unknown; password: unknown; role?: 'admin' | 'user' }) {
  const { username, password } = validateCredentials(input.username, input.password);
  if (db.select().from(users).where(eq(users.username, username)).get()) rule(msg.auth.usernameTaken, 'username');
  return createUserWithLedger(db, { username, password, role: input.role ?? 'user' });
}
export function listAccounts(db: DB) {
  return db.select(accountFields).from(users).orderBy(asc(users.createdAt)).all();
}
export function setAccountStatus(db: DB, actorId: string, id: string, status: 'active' | 'disabled') {
  if (id === actorId) rule(msg.auth.cannotChangeSelf);
  if (status !== 'active' && status !== 'disabled') rule(msg.auth.invalidStatus, 'status');
  const res = db.update(users).set({ status }).where(eq(users.id, id)).run();
  if (!res.changes) throw new RuleError(msg.auth.userNotFound, undefined, 404);
  if (status === 'disabled') destroyUserSessions(db, id);
}
export function deleteAccount(db: DB, actorId: string, id: string, dataDir?: string) {
  if (id === actorId) rule(msg.auth.cannotChangeSelf);
  const ownLedgers = db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.ownerUserId, id)).all();
  const res = db.delete(users).where(eq(users.id, id)).run();
  if (!res.changes) throw new RuleError(msg.auth.userNotFound, undefined, 404);
  // 账本随账号级联删除；原始账单文件也一并删除
  if (dataDir) for (const l of ownLedgers) removeUnder(dataDir, path.join('imports', l.id));
}
export function ledgerOf(db: DB, userId: string) {
  return db.select().from(ledgers).where(eq(ledgers.ownerUserId, userId)).orderBy(asc(ledgers.createdAt)).get()!;
}

export function createInvite(db: DB, actorId: string, hours: number, now: Date) {
  if (!(Number.isFinite(hours) && hours >= 1 && hours <= 24 * 30)) rule(msg.auth.inviteHours, 'hours');
  const token = newToken();
  const row = db.insert(invites).values({ id: randomUUID(), tokenHash: hashToken(token), createdBy: actorId, expiresAt: new Date(now.getTime() + hours * 3600e3).toISOString() }).returning().get();
  return { id: row.id, token, expiresAt: row.expiresAt };
}
export function listInvites(db: DB, now: Date) {
  return db.select({ id: invites.id, expiresAt: invites.expiresAt, createdAt: invites.createdAt }).from(invites).where(and(isNull(invites.usedAt), gt(invites.expiresAt, now.toISOString()))).all();
}
export function revokeInvite(db: DB, id: string) {
  db.delete(invites).where(eq(invites.id, id)).run();
}
function validInvite(db: DB, token: string, now: Date) {
  const row = db.select().from(invites).where(eq(invites.tokenHash, hashToken(token))).get();
  return row && !row.usedAt && row.expiresAt > now.toISOString() ? row : null;
}
export const inviteValid = (db: DB, token: string, now: Date) => !!validInvite(db, token, now);
export function acceptInvite(db: DB, token: string, input: { username: unknown; password: unknown }, now: Date) {
  return db.transaction(() => {
    const inv = validInvite(db, token, now);
    if (!inv) throw new RuleError(msg.auth.inviteInvalid, undefined, 410);
    const { user } = createAccount(db, { ...input, role: 'user' });
    db.update(invites).set({ usedAt: now.toISOString(), usedBy: user.id }).where(eq(invites.id, inv.id)).run();
    return user;
  });
}

export function changePassword(db: DB, userId: string, current: unknown, next: unknown, keepToken?: string) {
  const u = db.select().from(users).where(eq(users.id, userId)).get()!;
  if (typeof current !== 'string' || !verifyPassword(current, u.passwordHash)) rule(msg.auth.wrongPassword, 'current');
  const { password } = validateCredentials(u.username, next);
  db.update(users).set({ passwordHash: hashPassword(password) }).where(eq(users.id, userId)).run();
  destroyUserSessions(db, userId, keepToken);
}
export function startTotpSetup(db: DB, userId: string) {
  const u = db.select().from(users).where(eq(users.id, userId)).get()!;
  if (u.totpEnabled) rule(msg.auth.totpAlready);
  const secret = generateTotpSecret();
  db.update(users).set({ totpSecret: secret }).where(eq(users.id, userId)).run();
  return { secret, uri: otpauthUri(secret, u.username) };
}
export function enableTotp(db: DB, userId: string, code: unknown, now: Date) {
  const u = db.select().from(users).where(eq(users.id, userId)).get()!;
  if (!u.totpSecret) rule(msg.auth.totpNotStarted);
  const step = verifyTotp(u.totpSecret!, String(code ?? ''), now.getTime(), null);
  if (step == null) rule(msg.auth.totpWrong, 'code');
  db.update(users).set({ totpEnabled: true, totpLastStep: step }).where(eq(users.id, userId)).run();
}
/** 关闭两步验证：要当前密码和验证码；成功后注销该账号除当前会话外的所有会话 */
export function disableTotp(db: DB, userId: string, input: { password: unknown; code: unknown }, now: Date, keepToken?: string) {
  const u = db.select().from(users).where(eq(users.id, userId)).get()!;
  // 先校验密码再看是否已开启：未开启时也不能被拿来无限次试密码
  if (typeof input.password !== 'string' || !verifyPassword(input.password, u.passwordHash)) rule(msg.auth.wrongPassword, 'password');
  if (!u.totpEnabled || !u.totpSecret) return;
  if (verifyTotp(u.totpSecret, String(input.code ?? ''), now.getTime(), null) == null) rule(msg.auth.totpWrong, 'code');
  db.update(users).set({ totpEnabled: false, totpSecret: null, totpLastStep: null }).where(eq(users.id, userId)).run();
  destroyUserSessions(db, userId, keepToken);
}

export function getSettings(db: DB, userId: string) {
  return db.select().from(userSettings).where(eq(userSettings.userId, userId)).get()!;
}
export function updateSettings(db: DB, userId: string, x: { timezone?: unknown; theme?: unknown; reduceMotion?: unknown; glassTint?: unknown; reimbursementsEnabled?: unknown }) {
  const set: Partial<typeof userSettings.$inferInsert> = {};
  if (x.timezone !== undefined) {
    if (typeof x.timezone !== 'string' || !isValidTimeZone(x.timezone)) rule(msg.settings.timezoneInvalid, 'timezone');
    set.timezone = x.timezone as string;
  }
  if (x.theme !== undefined) {
    if (!isTheme(x.theme)) rule(msg.settings.themeInvalid, 'theme');
    set.theme = x.theme as Theme;
  }
  if (x.reduceMotion !== undefined) set.reduceMotion = !!x.reduceMotion;
  if (x.glassTint !== undefined) {
    if (!isGlassTint(x.glassTint)) rule(msg.settings.glassTintInvalid, 'glassTint');
    set.glassTint = x.glassTint as GlassTint;
  }
  if (x.reimbursementsEnabled !== undefined) {
    if (typeof x.reimbursementsEnabled !== 'boolean') return rule(reimbursementMessages.enabledInvalid, 'reimbursementsEnabled');
    set.reimbursementsEnabled = x.reimbursementsEnabled;
  }
  if (Object.keys(set).length) db.update(userSettings).set(set).where(eq(userSettings.userId, userId)).run();
  return getSettings(db, userId);
}

export function getAppSetting<T>(db: DB, key: string, fallback: T): T {
  const row = db.select().from(appSettings).where(eq(appSettings.key, key)).get();
  return row ? (JSON.parse(row.value) as T) : fallback;
}
export function setAppSetting(db: DB, key: string, value: unknown) {
  db.insert(appSettings).values({ key, value: JSON.stringify(value) }).onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify(value) } }).run();
}
