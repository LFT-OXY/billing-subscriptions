// MCP 访问令牌：明文只在创建时返回一次，库里只存 SHA-256；吊销即失效。管理员接口不读这张表。
import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { DB } from '../db/index.ts';
import { apiTokens, users } from '../db/schema.ts';
import { hashToken, newToken } from '../auth/sessions.ts';
import { msg } from './messages.ts';
import { notFound, rule } from './errors.ts';

export const TOKEN_SCOPES = ['read', 'submit', 'confirm'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export const TOKEN_LIMIT = 20;
const NAME_MAX = 40;
/** 明文前缀，便于用户和密钥扫描工具认出这是本服务的令牌 */
const PREFIX = 'bmcp_';

const listFields = { id: apiTokens.id, name: apiTokens.name, scope: apiTokens.scope, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt };
const active = (userId: string) => and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt));

export function listApiTokens(db: DB, userId: string) {
  return db.select(listFields).from(apiTokens).where(active(userId)).orderBy(desc(apiTokens.createdAt)).all();
}

export function createApiToken(db: DB, scope: { userId: string; ledgerId: string }, input: { name?: unknown; scope?: unknown }, now: Date) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) rule(msg.mcp.tokenNameRequired, 'name');
  if ([...name].length > NAME_MAX) rule(msg.mcp.tokenNameTooLong(NAME_MAX), 'name');
  if (!TOKEN_SCOPES.includes(input.scope as TokenScope)) rule(msg.mcp.tokenScopeInvalid, 'scope');
  return db.transaction(() => {
    if (db.select({ n: count() }).from(apiTokens).where(active(scope.userId)).get()!.n >= TOKEN_LIMIT) rule(msg.mcp.tokenLimit(TOKEN_LIMIT));
    const token = PREFIX + newToken();
    const row = db.insert(apiTokens).values({
      id: randomUUID(), userId: scope.userId, ledgerId: scope.ledgerId, name, scope: input.scope as TokenScope, tokenHash: hashToken(token), createdAt: now.toISOString(),
    }).returning(listFields).get();
    return { ...row, token };
  });
}

export function revokeApiToken(db: DB, userId: string, id: string, now: Date) {
  const row = db.select(listFields).from(apiTokens).where(and(eq(apiTokens.id, id), active(userId))).get() ?? notFound(msg.mcp.tokenNotFound);
  db.update(apiTokens).set({ revokedAt: now.toISOString() }).where(eq(apiTokens.id, row.id)).run();
  return { ok: true, message: msg.mcp.tokenRevoked(row.name) };
}

/** 从导出恢复后令牌全部失效（导出文件不含令牌，恢复出来的账本不应沿用旧授权） */
export function revokeAllApiTokens(db: DB, userId: string, now: Date) {
  return db.update(apiTokens).set({ revokedAt: now.toISOString() }).where(active(userId)).run().changes;
}

/** 查明文令牌：未吊销、账号正常才算有效；只读不写，限流通过后再用 touchApiToken 记最后使用时间 */
export function findApiToken(db: DB, token: string) {
  const row = db.select({ id: apiTokens.id, userId: apiTokens.userId, ledgerId: apiTokens.ledgerId, name: apiTokens.name, scope: apiTokens.scope, status: users.status })
    .from(apiTokens).innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt))).get();
  if (!row || row.status !== 'active') return null;
  const { status: _s, ...info } = row;
  return info;
}
export type ApiTokenInfo = NonNullable<ReturnType<typeof findApiToken>>;
export function touchApiToken(db: DB, id: string, now: Date) {
  db.update(apiTokens).set({ lastUsedAt: now.toISOString() }).where(eq(apiTokens.id, id)).run();
}
