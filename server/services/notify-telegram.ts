// Telegram Bot API 客户端与推送适配：只向 https://api.telegram.org 发请求（经可注入的 fetchImpl），不跟随跳转。
// bot token 是部署级秘密，存 app_settings（明文，与数据库文件同等保护）；会出现在请求 URL 里，所以错误与日志只用自己拼的摘要，不带 URL。
import type { DB } from '../db/index.ts';
import { getAppSetting } from './accounts-admin.ts';
import { msg } from './messages.ts';
import type { ChannelAdapter, PushMessage, SendContext, SendResult } from './notify.ts';

export const TELEGRAM_API = 'https://api.telegram.org';
const TIMEOUT_MS = 10_000;
/** sendMessage 的文本解析实体后最多 4096 字符 */
export const MESSAGE_MAX = 4096;
const m = msg.notify;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** 部署级 bot：token 清空后 id 与用户名仍保留，用来判断重填的是不是同一个 bot */
export interface BotSetting { token: string | null; id: number | null; username: string | null }
export const BOT_KEY = 'telegram-bot';
/** getUpdates 的 offset（最后处理的 update_id + 1），持久化后重启不重复处理 */
export const OFFSET_KEY = 'telegram-offset';
export const botSetting = (db: DB) => getAppSetting<BotSetting>(db, BOT_KEY, { token: null, id: null, username: null });

export type TgResult<T> = { ok: true; result: T } | { ok: false; error: string; retryAfterMs?: number };

/** 调用一个 Bot API 方法；把 ok/description/parameters.retry_after 统一成结果，不抛网络错误 */
export async function tgCall<T>(fetchImpl: Fetch, token: string, method: string, body: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<TgResult<T>> {
  let res: Response;
  try {
    res = await fetchImpl(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // 异常信息可能带请求 URL（含 token），只返回固定文案
    return { ok: false, error: e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? m.timeout : m.tgUnreachable };
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    return { ok: false, error: m.tgHttpError(res.status, '') };
  }
  const text = await res.text();
  type Reply = { ok?: unknown; result?: unknown; description?: unknown; parameters?: { retry_after?: unknown } };
  let reply: Reply | null = null;
  try {
    reply = JSON.parse(text) as Reply;
  } catch (e) {
    // 只吞 JSON 解析失败：返回内容不是 JSON 时 reply 留空，下面按 HTTP 状态或格式不对报错
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (res.ok && reply?.ok === true) return { ok: true, result: reply.result as T };
  const detail = typeof reply?.description === 'string' ? reply.description.split(token).join('***').slice(0, 120) : '';
  const retry = reply?.parameters?.retry_after;
  if (res.ok) return { ok: false, error: m.tgBadResponse };
  return { ok: false, error: m.tgHttpError(res.status, detail), ...(typeof retry === 'number' && retry >= 0 ? { retryAfterMs: retry * 1000 } : {}) };
}

export async function getMe(fetchImpl: Fetch, token: string): Promise<TgResult<{ id: number; username: string }>> {
  const r = await tgCall<{ id?: unknown; username?: unknown }>(fetchImpl, token, 'getMe', {});
  if (!r.ok) return r;
  if (typeof r.result?.id !== 'number' || typeof r.result.username !== 'string') return { ok: false, error: m.tgBadResponse };
  return { ok: true, result: { id: r.result.id, username: r.result.username } };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** 按码点截到不超过 max 个 UTF-16 单位（不切断代理对） */
function clip(s: string, max: number) {
  if (s.length <= max) return s;
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return `${out}…`;
}

/** HTML 模式：标题加粗、正文与链接；用户内容转义 <、>、&；解析后的可见文字不超过 4096 字符 */
export function formatTelegram(message: PushMessage) {
  const title = clip(message.title, 200);
  const linkText = m.tgOpen;
  const fixed = title.length + 1 + (message.url ? 1 + linkText.length : 0);
  const body = clip(message.body, MESSAGE_MAX - fixed);
  const link = message.url ? `\n<a href="${esc(message.url).replace(/"/g, '&quot;')}">${esc(linkText)}</a>` : '';
  return `<b>${esc(title)}</b>\n${esc(body)}${link}`;
}

/** config：chatId、tgUserId、account（显示用的账号名）；解绑后为空对象 */
export const telegramAdapter: ChannelAdapter = {
  async send(config, message: PushMessage, ctx: SendContext): Promise<SendResult> {
    if (!ctx.telegramToken) return { ok: false, error: m.tgBotMissing };
    if (!config.chatId) return { ok: false, error: m.tgNotBound };
    const r = await tgCall(ctx.fetchImpl, ctx.telegramToken, 'sendMessage', {
      chat_id: Number(config.chatId), text: formatTelegram(message), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    });
    return r.ok ? { ok: true } : r;
  },
};
