import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import type { DB } from '../db/index.ts';
import { sessions, users } from '../db/schema.ts';

export const SESSION_COOKIE = 'bs_session';
export const SESSION_DAYS = 30;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const hashToken = sha256;
export const newToken = () => randomBytes(32).toString('base64url');

export function createSession(db: DB, userId: string, now: Date) {
  const token = newToken();
  db.insert(sessions).values({ id: sha256(token), userId, createdAt: now.toISOString(), lastSeenAt: now.toISOString(), expiresAt: new Date(now.getTime() + SESSION_DAYS * 86400e3).toISOString() }).run();
  return token;
}
/** 查会话并续期；会话过期或账号停用返回 null */
export function lookupSession(db: DB, token: string | undefined, now: Date) {
  if (!token) return null;
  const id = sha256(token);
  const row = db.select({ s: sessions, u: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(sessions.id, id)).get();
  if (!row) return null;
  if (row.s.expiresAt <= now.toISOString() || row.u.status !== 'active') {
    db.delete(sessions).where(eq(sessions.id, id)).run();
    return null;
  }
  if (now.getTime() - Date.parse(row.s.lastSeenAt) > 3600e3) {
    db.update(sessions).set({ lastSeenAt: now.toISOString(), expiresAt: new Date(now.getTime() + SESSION_DAYS * 86400e3).toISOString() }).where(eq(sessions.id, id)).run();
  }
  return row.u;
}
export function destroySession(db: DB, token: string | undefined) {
  if (token) db.delete(sessions).where(eq(sessions.id, sha256(token))).run();
}
export function destroyUserSessions(db: DB, userId: string, exceptToken?: string) {
  const all = db.select().from(sessions).where(eq(sessions.userId, userId)).all();
  for (const s of all) if (!exceptToken || s.id !== sha256(exceptToken)) db.delete(sessions).where(eq(sessions.id, s.id)).run();
}
export function pruneSessions(db: DB, now: Date) {
  db.delete(sessions).where(and(lt(sessions.expiresAt, now.toISOString()))).run();
}
