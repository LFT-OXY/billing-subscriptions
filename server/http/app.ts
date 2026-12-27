// HTTP 接口：/api 下全部为 JSON。会话 Cookie（HttpOnly、SameSite=Lax，HTTPS 时 Secure）；写请求校验来源（CSRF）。
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { except } from 'hono/combine';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import { todayIn } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { SUBSCRIPTION_ICON_MAX_BYTES } from '../../shared/subscription-icons.ts';
import type { DB } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { verifyPassword } from '../auth/password.ts';
import { LoginLimiter } from '../auth/ratelimit.ts';
import { createSession, destroySession, lookupSession, SESSION_COOKIE, SESSION_DAYS } from '../auth/sessions.ts';
import { verifyTotp } from '../auth/totp.ts';
import {
  acceptInvite, changePassword, createAccount, createInvite, deleteAccount, disableTotp, enableTotp, getSettings, inviteValid, ledgerOf, listAccounts,
  listInvites, needsSetup, revokeInvite, setAccountStatus, startTotpSetup, updateSettings,
} from '../services/accounts-admin.ts';
import { createApiToken, listApiTokens, revokeApiToken, TOKEN_LIMIT } from '../services/api-tokens.ts';
import { getBackupSettings, listBackups, runBackup, saveBackupSettings } from '../services/backup.ts';
import { RowsRuleError, RuleError } from '../services/errors.ts';
import { importFile, previewFile, readBatchFile, reparseBatch, undoBatchWithFile } from '../services/imports.ts';
import { LedgerService, type DraftFilter, type TxQuery } from '../services/ledger.ts';
import { msg } from '../services/messages.ts';
import { logger } from '../logger.ts';
import { createMcpRoute } from '../mcp/server.ts';
import { notifyAdminSettings, notifySettings, saveBark, saveNotifyAdminSettings, sendTest, setChannelEnabled, setChannelTypes } from '../services/notify.ts';
import type { BarkFetch, ResolveHost } from '../services/notify-bark.ts';
import { createBindCode, saveTelegramBot, telegramAdminView, testTelegramBot, unbindTelegram } from '../services/telegram-bot.ts';
import { saveDigest } from '../services/telegram-digest.ts';
import { ReimbursementService } from '../services/reimbursements.ts';

interface AppConfig {
  dataDir: string;
  trustProxy: boolean;
  cookieSecure: 'auto' | boolean;
  maxUploadBytes: number;
  publicOrigin?: string;
}
export interface AppDeps {
  db: DB;
  config: AppConfig;
  now: () => Date;
  /** 出站请求（Telegram 等）；测试里换成假服务器 */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Bark 的出站请求（第三个参数是已检查的地址）；默认锁定地址连接，测试里换成假服务器 */
  barkFetch?: BarkFetch;
  /** 主机名解析（检查 Bark 服务器是否内网）；测试里换成假的 */
  resolveHost?: ResolveHost;
}
type User = typeof users.$inferSelect;
type Env = { Variables: { user: User; ledger: LedgerService; sessionToken?: string } };

export function createApp(deps: AppDeps) {
  const { db, config, now } = deps;
  const limiter = new LoginLimiter();
  const app = new Hono<Env>();

  const forwarded = (c: Context, h: string) => (config.trustProxy ? c.req.header(h)?.split(',')[0].trim() : undefined);
  const isHttps = (c: Context) => (forwarded(c, 'x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '')) === 'https';
  const expectedOrigin = (c: Context) => {
    if (config.publicOrigin) return config.publicOrigin.replace(/\/$/, '');
    const host = forwarded(c, 'x-forwarded-host') ?? c.req.header('host') ?? new URL(c.req.url).host;
    return `${isHttps(c) ? 'https' : 'http'}://${host}`;
  };
  const clientIp = (c: Context) => forwarded(c, 'x-forwarded-for') ?? (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'local';

  app.onError((err, c) => {
    if (err instanceof RuleError) return c.json({ error: { message: err.message, ...(err.field ? { field: err.field } : {}), ...(err instanceof RowsRuleError ? { rows: err.rows } : {}) } }, err.status as 422);
    if (err instanceof SyntaxError) return c.json({ error: { message: msg.badRequest } }, 400);
    logger.error('request failed', { path: redactPath(c.req.path), error: err instanceof Error ? err.message : String(err) });
    return c.json({ error: { message: msg.internal } }, 500);
  });
  app.notFound((c) => c.json({ error: { message: msg.notFound } }, 404));

  app.use('*', async (c, next) => {
    const start = Date.now();
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (isHttps(c)) c.header('Strict-Transport-Security', 'max-age=31536000');
    if (c.req.path.startsWith('/api/') || c.req.path === '/mcp') {
      // 接口默认不缓存；订阅图标这类内容不变的资源由路由自己给缓存头
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
      logger.info('http', { method: c.req.method, path: redactPath(c.req.path), status: c.res.status, ms: Date.now() - start });
    }
  });
  // CSRF：浏览器写请求必须同源
  app.use('/api/*', async (c, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      const site = c.req.header('sec-fetch-site');
      const origin = c.req.header('origin');
      if ((site && site !== 'same-origin' && site !== 'none') || (origin && origin !== expectedOrigin(c))) {
        return c.json({ error: { message: msg.auth.csrf } }, 403);
      }
    }
    await next();
  });

  // JSON 接口在解析前限制请求体大小（未登录接口也一样）；导入、恢复与订阅图标上传走各自的上限
  const JSON_MAX_BYTES = 64 * 1024;
  app.use('/api/*', except(['/api/imports', '/api/imports/preview', '/api/export/restore', '/api/subscription-icons'],
    bodyLimit({ maxSize: JSON_MAX_BYTES, onError: (c) => c.json({ error: { message: msg.bodyTooLarge } }, 413) })));

  const body = async <T = Record<string, unknown>>(c: Context): Promise<T> => {
    const b: unknown = await c.req.json().catch(() => null);
    if (b === null) throw new RuleError(msg.badRequest, undefined, 400);
    return b as T;
  };
  const writeSessionCookie = (c: Context, token: string) =>
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86400,
      secure: config.cookieSecure === 'auto' ? isHttps(c) : config.cookieSecure,
    });
  const startSession = (c: Context, userId: string) => {
    writeSessionCookie(c, createSession(db, userId, now()));
    db.update(users).set({ lastLoginAt: now().toISOString() }).where(eq(users.id, userId)).run();
  };
  /** 账本服务按用户时区算「今天」；网页会话与 MCP 令牌共用 */
  const ledgerFor = (userId: string, ledgerId: string) => {
    const settings = getSettings(db, userId);
    return new LedgerService(db, { ledgerId, userId, today: () => todayIn(settings.timezone, now()) });
  };
  const me = (u: User) => ({ id: u.id, username: u.username, role: u.role, totpEnabled: u.totpEnabled, onboarded: !!u.onboardedAt });

  // ───────── 首次部署与登录（无需会话） ─────────
  app.get('/api/setup', (c) => c.json({ needsSetup: needsSetup(db) }));
  app.post('/api/setup', async (c) => {
    const b = await body<{ username: unknown; password: unknown }>(c);
    // 只在还没有任何账号时可用；事务内再判断一次，避免并发创建两个管理员
    const user = db.transaction(() => {
      if (!needsSetup(db)) throw new RuleError(msg.auth.setupDone, undefined, 403);
      return createAccount(db, { ...b, role: 'admin' }).user;
    });
    startSession(c, user.id);
    return c.json({ ok: true, user: me(user) });
  });
  app.post('/api/auth/login', async (c) => {
    const ts = now().getTime();
    const ipKey = `ip:${clientIp(c)}`;
    // 先按 IP 判断限流再读请求体；用户名维度要等读到请求体后再判断
    if (limiter.blocked([ipKey], ts)) return c.json({ error: { message: msg.auth.tooManyAttempts } }, 429);
    const b = await body<{ username?: string; password?: string; code?: string }>(c);
    const username = String(b.username ?? '').trim();
    const keys = [ipKey, `user:${username.toLowerCase()}`];
    if (limiter.blocked(keys, ts)) return c.json({ error: { message: msg.auth.tooManyAttempts } }, 429);
    const u = db.select().from(users).where(eq(users.username, username)).get();
    if (!u || u.status !== 'active' || !verifyPassword(String(b.password ?? ''), u.passwordHash)) {
      limiter.fail(keys, ts);
      return c.json({ error: { message: msg.auth.wrongCredentials } }, 401);
    }
    if (u.totpEnabled && u.totpSecret) {
      if (!b.code) return c.json({ error: { message: msg.auth.totpRequired }, totpRequired: true }, 401);
      const step = verifyTotp(u.totpSecret, String(b.code), ts, u.totpLastStep);
      if (step == null) {
        limiter.fail(keys, ts);
        return c.json({ error: { message: msg.auth.totpWrong }, totpRequired: true }, 401);
      }
      db.update(users).set({ totpLastStep: step }).where(eq(users.id, u.id)).run();
    }
    limiter.reset(keys);
    startSession(c, u.id);
    return c.json({ ok: true, user: me(u) });
  });
  app.post('/api/auth/logout', (c) => {
    destroySession(db, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });
  app.get('/api/invites/:token', (c) => c.json({ valid: inviteValid(db, c.req.param('token'), now()) }));
  app.post('/api/invites/:token/accept', async (c) => {
    const user = acceptInvite(db, c.req.param('token'), await body(c), now());
    startSession(c, user.id);
    return c.json({ ok: true, user: me(user) });
  });

  // ───────── 需要登录 ─────────
  const authed = new Hono<Env>();
  authed.use('*', async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const found = lookupSession(db, token, now());
    if (!found) return c.json({ error: { message: msg.auth.notLoggedIn } }, 401);
    const { user } = found;
    // 数据库里续了期，浏览器里的 Cookie 有效期也从这次请求重新起算
    if (found.renewed) writeSessionCookie(c, token!);
    c.set('user', user);
    c.set('sessionToken', token);
    c.set('ledger', ledgerFor(user.id, ledgerOf(db, user.id).id));
    await next();
  });
  const L = (c: Context<Env>) => c.get('ledger');
  /** 修改类接口必须带版本号（乐观并发） */
  const versioned = async <T = unknown>(c: Context<Env>) => {
    const b = await body<{ changes?: Record<string, unknown>; version?: unknown } & T>(c);
    if (!Number.isInteger(b.version)) throw new RuleError(msg.versionRequired, 'version');
    return { ...b, changes: b.changes ?? {}, version: b.version as number };
  };

  authed.get('/me', (c) => {
    const u = c.get('user');
    return c.json({ user: me(u), settings: getSettings(db, u.id), insecure: !isHttps(c), today: L(c).today, unreadReminders: L(c).unreadReminders() });
  });
  authed.put('/me/settings', async (c) => c.json({ ok: true, message: t.result.settingsSaved, settings: updateSettings(db, c.get('user').id, await body(c)) }));
  authed.put('/me/password', async (c) => {
    const b = await body<{ current: unknown; next: unknown }>(c);
    changePassword(db, c.get('user').id, b.current, b.next, c.get('sessionToken'));
    return c.json({ ok: true, message: msg.auth.passwordChanged });
  });
  authed.post('/me/totp/setup', (c) => c.json(startTotpSetup(db, c.get('user').id)));
  authed.post('/me/totp/enable', async (c) => {
    enableTotp(db, c.get('user').id, (await body<{ code: unknown }>(c)).code, now());
    return c.json({ ok: true, message: msg.auth.totpEnabled });
  });
  authed.post('/me/totp/disable', async (c) => {
    const u = c.get('user');
    const ts = now().getTime();
    // 按账号计失败次数，与登录共用同一个限流器但键不同
    const keys = [`totp-off:${u.id}`];
    if (limiter.blocked(keys, ts)) return c.json({ error: { message: msg.auth.tooManyTotpAttempts } }, 429);
    const b = await body<{ password: unknown; code: unknown }>(c);
    try {
      disableTotp(db, u.id, b, now(), c.get('sessionToken'));
    } catch (err) {
      if (err instanceof RuleError) limiter.fail(keys, ts);
      throw err;
    }
    limiter.reset(keys);
    return c.json({ ok: true, message: msg.auth.totpDisabled });
  });
  authed.post('/me/onboarded', (c) => {
    db.update(users).set({ onboardedAt: now().toISOString() }).where(eq(users.id, c.get('user').id)).run();
    return c.json({ ok: true });
  });

  const R = (c: Context<Env>) => new ReimbursementService(db, c.get('user').id, now);
  authed.get('/reimbursements', (c) => c.json(R(c).list(c.req.query())));
  authed.post('/reimbursements', async (c) => c.json(R(c).create(await body<unknown>(c))));
  authed.put('/reimbursements/:id', async (c) => c.json(R(c).update(c.req.param('id'), await body<unknown>(c))));
  authed.post('/reimbursements/:id/paid', async (c) => c.json(R(c).markPaid(c.req.param('id'), await body<unknown>(c))));
  authed.post('/reimbursements/:id/pending', async (c) => c.json(R(c).markPending(c.req.param('id'), await body<unknown>(c))));
  authed.delete('/reimbursements/:id', (c) => c.json(R(c).delete(c.req.param('id'), c.req.query('version'))));

  // ───────── MCP 令牌（只作用于自己的令牌；管理员接口不读令牌表） ─────────
  authed.get('/mcp-tokens', (c) => c.json({ items: listApiTokens(db, c.get('user').id), limit: TOKEN_LIMIT, endpoint: `${expectedOrigin(c)}/mcp` }));
  authed.post('/mcp-tokens', async (c) => c.json(createApiToken(db, { userId: c.get('user').id, ledgerId: L(c).ledgerId }, await body(c), now())));
  authed.delete('/mcp-tokens/:id', (c) => c.json(revokeApiToken(db, c.get('user').id, c.req.param('id'), now())));

  // ───────── 通知渠道（只作用于自己的渠道；秘密不回显） ─────────
  authed.get('/notify', (c) => c.json(notifySettings(db, c.get('user'))));
  authed.put('/notify/bark', async (c) => c.json(await saveBark(db, c.get('user'), await body(c), now(), { resolveHost: deps.resolveHost })));
  authed.post('/notify/telegram/bind-code', (c) => c.json(createBindCode(db, c.get('user'), now())));
  authed.delete('/notify/telegram/binding', (c) => c.json(unbindTelegram(db, c.get('user'), now())));
  authed.put('/notify/telegram/digest', async (c) => c.json(saveDigest(db, c.get('user'), await body(c), now())));
  authed.put('/notify/:type/status', async (c) => c.json(setChannelEnabled(db, c.get('user'), c.req.param('type'), (await body<{ enabled: unknown }>(c)).enabled, now())));
  authed.put('/notify/:type/types', async (c) => c.json(setChannelTypes(db, c.get('user'), c.req.param('type'), (await body<{ types: unknown }>(c)).types)));
  authed.post('/notify/:type/test', async (c) => c.json(await sendTest(db, c.get('user'), c.req.param('type'), { now, fetchImpl: deps.fetchImpl, barkFetch: deps.barkFetch, resolveHost: deps.resolveHost, publicOrigin: config.publicOrigin })));

  // ───────── 管理员：只有账号信息与备份，没有任何账本内容 ─────────
  const admin = new Hono<Env>();
  admin.use('*', async (c, next) => {
    if (c.get('user').role !== 'admin') return c.json({ error: { message: msg.auth.forbidden } }, 403);
    await next();
  });
  admin.get('/users', (c) => c.json({ items: listAccounts(db) }));
  admin.post('/users', async (c) => {
    const b = await body<{ username: unknown; password: unknown; role?: 'admin' | 'user' }>(c);
    const { user } = createAccount(db, { username: b.username, password: b.password, role: b.role === 'admin' ? 'admin' : 'user' });
    return c.json({ ok: true, message: msg.auth.userCreated(user.username) });
  });
  admin.put('/users/:id', async (c) => {
    setAccountStatus(db, c.get('user').id, c.req.param('id'), (await body<{ status: 'active' | 'disabled' }>(c)).status);
    return c.json({ ok: true, message: msg.auth.userUpdated });
  });
  admin.delete('/users/:id', (c) => {
    deleteAccount(db, c.get('user').id, c.req.param('id'), config.dataDir);
    return c.json({ ok: true, message: msg.auth.userDeleted });
  });
  admin.get('/invites', (c) => c.json({ items: listInvites(db, now()) }));
  admin.post('/invites', async (c) => c.json(createInvite(db, c.get('user').id, Number((await body<{ hours: unknown }>(c)).hours), now())));
  admin.delete('/invites/:id', (c) => {
    revokeInvite(db, c.req.param('id'));
    return c.json({ ok: true });
  });
  admin.get('/backup', (c) => c.json({ settings: getBackupSettings(db), items: listBackups(db) }));
  admin.put('/backup', async (c) => c.json({ ok: true, message: msg.settings.backupSaved, settings: saveBackupSettings(db, await body(c)) }));
  admin.post('/backup/run', async (c) => {
    const r = await runBackup(db, config.dataDir, now());
    if (!r.ok) throw new RuleError(t.reminder.backupFailed(r.error), undefined, 500);
    return c.json({ ok: true, message: msg.settings.backupDone(r.fileName) });
  });
  admin.get('/telegram', (c) => c.json(telegramAdminView(db)));
  admin.put('/telegram', async (c) => c.json(await saveTelegramBot(db, await body(c), { fetchImpl: deps.fetchImpl, now: now() })));
  admin.post('/telegram/test', async (c) => c.json(await testTelegramBot(db, { fetchImpl: deps.fetchImpl })));
  admin.get('/notify', (c) => c.json(notifyAdminSettings(db)));
  admin.put('/notify', async (c) => c.json(saveNotifyAdminSettings(db, await body(c))));
  authed.route('/admin', admin);

  // ───────── 账本（只作用于当前用户自己的账本） ─────────
  authed.get('/overview', (c) => {
    const l = L(c);
    const upcoming = l.upcoming(30);
    return c.json({
      today: l.today, upcoming, upcomingTotal: upcoming.filter((v) => v.due >= l.today).reduce((n, v) => n + v.expectedCNY, 0), attention: l.attention(), recentChecks: l.recentChecks(40).slice(0, 8),
      drafts: { summary: l.draftSummary(), counts: l.draftCounts() }, month: l.monthSummary(),
      subscriptionCount: l.listSubscriptions().length, costs: l.subscriptionCosts(), unreadReminders: l.unreadReminders(), empty: l.isEmpty(),
    });
  });

  authed.get('/accounts', (c) => c.json({ items: L(c).listAccounts({ includeArchived: c.req.query('archived') === '1' }) }));
  authed.post('/accounts', async (c) => c.json(L(c).addAccount(await body(c))));
  authed.put('/accounts/:id', async (c) => {
    const b = await versioned(c);
    return c.json(L(c).updateAccount(c.req.param('id'), b.changes as never, b.version));
  });
  authed.post('/accounts/:id/archive', (c) => c.json(L(c).archiveAccount(c.req.param('id'))));
  authed.post('/accounts/:id/unarchive', (c) => c.json(L(c).unarchiveAccount(c.req.param('id'))));

  const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));
  /** 多值参数：同名参数重复出现，如 accountId=a&accountId=b；空值忽略 */
  const multi = (c: Context, key: string) => (c.req.queries(key) ?? []).filter(Boolean);
  authed.get('/transactions', (c) => {
    const q = c.req.query();
    const query: TxQuery = {
      keyword: q.keyword || undefined, from: q.from || undefined, to: q.to || undefined, categoryId: q.categoryId || undefined,
      merchantId: q.merchantId || undefined, min: num(q.min), max: num(q.max),
      // 来源、类型可多选
      accountIds: multi(c, 'accountId'), kinds: multi(c, 'kind') as NonNullable<TxQuery['kinds']>, limit: Math.min(num(q.limit) ?? 200, 1000), offset: num(q.offset) ?? 0,
    };
    const items = L(c).listTransactions(query);
    return c.json({ items, hasMore: items.length === query.limit });
  });
  authed.get('/transactions/:id', (c) => {
    const tx = L(c).getTransaction(c.req.param('id'));
    if (!tx) return c.json({ error: { message: t.rule.txNotFound } }, 404);
    return c.json(tx);
  });
  authed.post('/transactions', async (c) => c.json(L(c).addTransaction(await body(c))));
  authed.put('/transactions/:id', async (c) => {
    const b = await versioned(c);
    return c.json(L(c).editTransaction(c.req.param('id'), b.changes as never, b.version));
  });
  authed.delete('/transactions/:id', (c) => {
    const v = num(c.req.query('version'));
    if (!Number.isInteger(v)) throw new RuleError(msg.versionRequired, 'version');
    return c.json(L(c).deleteTransaction(c.req.param('id'), v));
  });
  authed.post('/transactions/:id/undo-auto-post', (c) => c.json(L(c).undoAutoPost(c.req.param('id'))));
  authed.get('/transactions/:id/attachments', (c) => c.json({ items: L(c).transactionAttachments(c.req.param('id')) }));
  // 附件下载：只取当前用户账本里的；图片默认在页面里显示，PDF（或带 download=1）作为下载
  authed.get('/attachments/:id', (c) => {
    const a = L(c).getAttachment(c.req.param('id'));
    if (!a) return c.json({ error: { message: t.rule.attachmentNotFound } }, 404);
    const inline = a.mimeType !== 'application/pdf' && c.req.query('download') !== '1';
    c.header('Content-Type', a.mimeType);
    c.header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`);
    return c.body(new Uint8Array(a.content));
  });

  authed.get('/categories', (c) => c.json({ items: L(c).listCategoriesWithUsage() }));
  authed.post('/categories', async (c) => c.json(L(c).addCategory(await body(c))));
  authed.post('/categories/reorder', async (c) => c.json(L(c).reorderCategories((await body<{ ids: string[] }>(c)).ids)));
  authed.put('/categories/:id', async (c) => c.json(L(c).renameCategory(c.req.param('id'), (await body<{ name: string }>(c)).name)));
  authed.post('/categories/:id/move', async (c) => c.json(L(c).moveCategory(c.req.param('id'), (await body<{ parentId: string | null }>(c)).parentId)));
  authed.delete('/categories/:id', (c) => {
    // 在用而没给迁移目标：409，带交易、订阅、规则数量，界面据此要求选目标
    const r = L(c).deleteCategory(c.req.param('id'), c.req.query('targetId') || null);
    return c.json(r, r.ok ? 200 : 409);
  });
  authed.get('/merchants', (c) => c.json({ items: L(c).listMerchants() }));
  authed.put('/merchants/:id', async (c) => c.json(L(c).renameMerchant(c.req.param('id'), (await body<{ name: string }>(c)).name)));
  authed.delete('/merchants/:id', (c) => c.json(L(c).deleteMerchant(c.req.param('id'))));
  authed.post('/merchants/:id/aliases', async (c) => c.json(L(c).addMerchantAlias(c.req.param('id'), (await body<{ alias: string }>(c)).alias)));
  authed.delete('/merchants/:id/aliases/:aliasId', (c) => c.json(L(c).removeMerchantAlias(c.req.param('id'), c.req.param('aliasId'))));
  type MergeBody = { keepId: unknown; ids: unknown };
  const mergeArgs = (b: MergeBody) => [String(b.keepId ?? ''), Array.isArray(b.ids) ? b.ids.map(String) : []] as const;
  authed.post('/merchants/merge/preview', async (c) => c.json(L(c).mergePreview(...mergeArgs(await body<MergeBody>(c)))));
  authed.post('/merchants/merge', async (c) => c.json(L(c).mergeMerchants(...mergeArgs(await body<MergeBody>(c)))));
  type SplitBody = { aliasId: unknown; name: string; moveTransactions: unknown };
  authed.post('/merchants/:id/split/preview', async (c) => c.json(L(c).splitPreview(c.req.param('id'), String((await body<SplitBody>(c)).aliasId ?? ''))));
  authed.post('/merchants/:id/split', async (c) => {
    const b = await body<SplitBody>(c);
    return c.json(L(c).splitMerchant(c.req.param('id'), { aliasId: String(b.aliasId ?? ''), name: b.name, moveTransactions: b.moveTransactions === true }));
  });
  authed.get('/merchant-merges',(c) => c.json({ items: L(c).listMerges() }));
  authed.post('/merchant-merges/:id/undo', (c) => c.json(L(c).undoMerge(c.req.param('id'))));
  type RuleBody = { merchantId: unknown; categoryId: unknown };
  authed.get('/rules', (c) => c.json({ items: L(c).listRules() }));
  authed.post('/rules', async (c) => {
    const b = await body<RuleBody>(c);
    return c.json(L(c).addRule({ merchantId: String(b.merchantId ?? ''), categoryId: String(b.categoryId ?? '') }));
  });
  authed.put('/rules/:id', async (c) => c.json(L(c).updateRule(c.req.param('id'), String((await body<RuleBody>(c)).categoryId ?? ''))));
  authed.delete('/rules/:id', (c) => c.json(L(c).deleteRule(c.req.param('id'))));

  const uploadLimit = bodyLimit({ maxSize: config.maxUploadBytes, onError: (c) => c.json({ error: { message: t.rule.uploadTooLarge } }, 413) });
  const fileOf = async (c: Context<Env>) => {
    const form = await c.req.parseBody();
    const f = form.file;
    if (!(f instanceof File)) throw new RuleError(t.rule.unsupportedFile, 'file');
    if (f.size > config.maxUploadBytes) throw new RuleError(t.rule.uploadTooLarge, 'file', 413);
    return { name: f.name || 'bill', bytes: new Uint8Array(await f.arrayBuffer()) };
  };
  authed.post('/imports/preview', uploadLimit, async (c) => c.json(previewFile(L(c), (await fileOf(c)).bytes)));
  authed.post('/imports', uploadLimit, async (c) => {
    const f = await fileOf(c);
    return c.json(importFile(L(c), config.dataDir, f.name, f.bytes));
  });
  authed.get('/imports', (c) => c.json({ items: L(c).listBatches().map(({ filePath, ...b }) => ({ ...b, hasFile: !!filePath })) }));
  authed.get('/imports/:id/file', (c) => {
    const { batch, bytes } = readBatchFile(L(c), config.dataDir, c.req.param('id'));
    c.header('Content-Type', 'application/octet-stream');
    c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(batch.fileName)}`);
    return c.body(new Uint8Array(bytes));
  });
  authed.post('/imports/:id/reparse', (c) => c.json(reparseBatch(L(c), config.dataDir, c.req.param('id'))));
  authed.post('/imports/:id/undo', (c) => c.json(undoBatchWithFile(L(c), config.dataDir, c.req.param('id'))));

  authed.get('/drafts', (c) => {
    const filter = (['all', 'problems', 'import', 'ai'].includes(c.req.query('filter') ?? '') ? c.req.query('filter') : 'all') as DraftFilter;
    const l = L(c);
    return c.json({ items: l.listDrafts(filter), counts: l.draftCounts(), summary: l.draftSummary(), unmapped: l.unmappedPayMethods() });
  });
  authed.put('/drafts/:id', async (c) => c.json(L(c).updateDraft(c.req.param('id'), await body(c))));
  authed.post('/drafts/confirm-all', (c) => c.json(L(c).confirmAllClean()));
  authed.post('/drafts/batches/:batchId/confirm', (c) => c.json(L(c).confirmBatch(c.req.param('batchId'))));
  authed.post('/drafts/batches/:batchId/discard', (c) => c.json(L(c).discardBatch(c.req.param('batchId'))));
  authed.post('/drafts/:id/confirm', async (c) => {
    const r = L(c).confirmDraft(c.req.param('id'), ((await body<{ edits?: Record<string, unknown> }>(c)).edits ?? {}) as never);
    return c.json(r, r.ok ? 200 : 409);
  });
  authed.post('/drafts/:id/discard', (c) => c.json(L(c).discardDraft(c.req.param('id'))));
  authed.post('/drafts/:id/duplicate', async (c) => {
    const { decision, edits } = await body<{ decision: 'keep' | 'discard' | 'replace'; edits?: { categoryId?: string | null } }>(c);
    return c.json(L(c).resolveDuplicate(c.req.param('id'), decision === 'discard' || decision === 'replace' ? decision : 'keep', decision === 'replace' && (typeof edits?.categoryId === 'string' || edits?.categoryId === null) ? { categoryId: edits.categoryId } : {}));
  });
  authed.post('/drafts/:id/refresh', (c) => c.json(L(c).refreshProposal(c.req.param('id'))));
  authed.get('/pay-methods', (c) => c.json({ items: L(c).listPayMethodMaps() }));
  authed.post('/pay-methods', async (c) => {
    const b = await body<{ platform: 'alipay' | 'wechat'; raw: string; accountId: string }>(c);
    if (b.platform !== 'alipay' && b.platform !== 'wechat') throw new RuleError(msg.badRequest, 'platform');
    return c.json(L(c).mapPayMethod(b.platform, String(b.raw ?? ''), String(b.accountId ?? '')));
  });

  authed.get('/subscriptions', (c) => c.json({ items: L(c).listSubscriptions({ includeCancelled: c.req.query('cancelled') === '1' }), costs: L(c).subscriptionCosts() }));
  authed.post('/subscriptions', async (c) => c.json(L(c).addSubscription(await body(c))));
  authed.get('/subscriptions/:id', (c) => {
    const d = L(c).subscriptionDetail(c.req.param('id'));
    if (!d) return c.json({ error: { message: t.rule.subscriptionNotFound } }, 404);
    return c.json(d);
  });
  authed.put('/subscriptions/:id', async (c) => {
    const b = await versioned(c);
    return c.json(L(c).updateSubscription(c.req.param('id'), b.changes as never, b.version));
  });
  authed.post('/subscriptions/:id/status', async (c) => {
    const b = await versioned<{ status?: unknown }>(c);
    const s = String(b.status);
    if (!['active', 'no-renew', 'cancelled'].includes(s)) throw new RuleError(msg.badRequest, 'status');
    return c.json(L(c).setSubscriptionStatus(c.req.param('id'), s as 'active', b.version));
  });
  // 订阅图标：上传只收 PNG / JPEG / WebP（按内容判断），≤ 512 KB；读取只限本账本，内容按 id 不变，可私有缓存
  const iconLimit = bodyLimit({ maxSize: SUBSCRIPTION_ICON_MAX_BYTES + 16 * 1024, onError: (c) => c.json({ error: { message: t.rule.iconTooLarge, field: 'file' } }, 413) });
  authed.post('/subscription-icons', iconLimit, async (c) => {
    const f = (await c.req.parseBody()).file;
    if (!(f instanceof File)) throw new RuleError(t.rule.iconType, 'file');
    return c.json(L(c).uploadSubscriptionIcon(new Uint8Array(await f.arrayBuffer())));
  });
  authed.get('/subscription-icons/:id', (c) => {
    const icon = L(c).getSubscriptionIcon(c.req.param('id'));
    if (!icon) return c.json({ error: { message: t.rule.iconNotFound } }, 404);
    c.header('Content-Type', icon.mimeType);
    c.header('Cache-Control', 'private, max-age=604800, immutable');
    return c.body(new Uint8Array(icon.content));
  });
  authed.post('/periods/:id/skip', (c) => c.json(L(c).skipPeriod(c.req.param('id'))));
  authed.post('/periods/:id/unskip', (c) => c.json(L(c).unskipPeriod(c.req.param('id'))));
  authed.post('/periods/:id/mark-paid', (c) => c.json(L(c).markPeriodPaid(c.req.param('id'))));
  authed.post('/periods/:id/unmark-paid', (c) => c.json(L(c).unmarkPeriodPaid(c.req.param('id'))));

  // 月度收支与分类占比可按来源筛选：accountId 可重复出现（与交易查询相同），不传为全部；订阅成本不受来源影响
  authed.get('/stats/trend', (c) => {
    const r = c.req.query('range') || '12m';
    return c.json(L(c).monthlyTrend(r === '12m' ? r : /^\d{4}$/.test(r) ? Number(r) : Number.NaN, multi(c, 'accountId')));
  });
  authed.get('/stats/categories', (c) => {
    const q = c.req.query();
    return c.json(L(c).categoryShare(q.from ?? '', q.to ?? '', q.kind || 'expense', multi(c, 'accountId')));
  });
  authed.get('/stats/subscriptions', (c) => c.json(L(c).subscriptionCostReport()));
  authed.get('/stats/month', (c) => c.json(L(c).monthSummary(c.req.query('ym') || undefined)));
  authed.get('/fx', (c) => {
    const l = L(c);
    const date = c.req.query('date') || l.today;
    return c.json({ date, rates: (['USD', 'JPY'] as const).map((cur) => ({ currency: cur, ...l.convertToCNY(100, cur, date), value: undefined })) });
  });
  authed.put('/fx', async (c) => {
    const b = await body<{ date: string; currency: 'USD' | 'JPY'; rate: number }>(c);
    return c.json(L(c).setManualRate(b.date, b.currency, Number(b.rate)));
  });
  authed.get('/fx/month', (c) => c.json(L(c).fxMonth(c.req.query('currency') as 'USD', c.req.query('month') ?? '')));
  authed.post('/fx/batch', async (c) => {
    const b = await body<{ currency: 'USD'; from?: unknown; to?: unknown; rate?: unknown; items?: unknown }>(c);
    return c.json(L(c).setManualRates(b.currency, { from: b.from, to: b.to, rate: b.rate, items: b.items }));
  });
  authed.post('/fx/batch-delete', async (c) => {
    const b = await body<{ currency: 'USD'; dates?: unknown }>(c);
    return c.json(L(c).deleteManualRates(b.currency, b.dates));
  });

  authed.get('/reminders', (c) => c.json({ items: L(c).listReminders(), unread: L(c).unreadReminders() }));
  authed.post('/reminders/read-all', (c) => {
    L(c).markReminderRead('all');
    return c.json({ ok: true });
  });
  authed.post('/reminders/:id/read', (c) => {
    L(c).markReminderRead(c.req.param('id'));
    return c.json({ ok: true });
  });

  authed.get('/export/json', (c) => {
    c.header('Content-Disposition', `attachment; filename="billing-export-${L(c).today}.json"`);
    return c.json(L(c).exportAll());
  });
  // 恢复文件里附件是 base64（约膨胀 4/3）：在原来 50 MB 的基础上，再容纳 RESTORE_ATTACHMENTS 个上传上限大小的附件
  const restoreMax = 50 * 1024 * 1024 + Math.ceil((config.maxUploadBytes * 4) / 3) * RESTORE_ATTACHMENTS;
  const restoreLimit = bodyLimit({ maxSize: restoreMax, onError: (c) => c.json({ error: { message: t.rule.restoreTooLarge(Math.round(restoreMax / 1024 / 1024)) } }, 413) });
  authed.post('/export/restore', restoreLimit, async (c) => c.json(L(c).restoreAll(await body(c))));
  authed.get('/export/transactions.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="transactions-${L(c).today}.csv"`);
    return c.body(L(c).exportCsv());
  });
  authed.get('/export/subscriptions.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="subscriptions-${L(c).today}.csv"`);
    return c.body(L(c).exportSubscriptionsCsv());
  });

  app.route('/api', authed);

  // ───────── MCP 端点：Bearer 令牌鉴权，不走会话与 /api 的 CSRF、64 KB 上限 ─────────
  const mcp = createMcpRoute({ db, now, ledgerFor, maxUploadBytes: config.maxUploadBytes });
  const publicHost = config.publicOrigin ? new URL(config.publicOrigin).host : undefined;
  app.all('/mcp', (c) => mcp(c.req.raw, {
    expectedOrigin: expectedOrigin(c), expectedHost: publicHost, requestHost: forwarded(c, 'x-forwarded-host') ?? c.req.header('host') ?? new URL(c.req.url).host,
  }));
  return app;
}

/** 恢复接口按「多少个满额附件」放大上限：默认 10 MB 上传上限时约 184 MB，再大 JSON 解析的内存开销就不划算了 */
const RESTORE_ATTACHMENTS = 10;

/** 日志里不记录邀请令牌等敏感路径片段 */
const redactPath = (p: string) => p.replace(/(\/invites\/)[^/]+/, '$1***');
