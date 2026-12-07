// Bark 推送适配：只向用户配置的服务器发 POST <server>/push（JSON）。不跟随跳转、10 秒超时、只读回很少的响应内容。
// 地址允许内网（自建 bark-server 常在内网），只限制协议、不许带账号密码与参数；返回给用户的错误只含状态码和 Bark 的 message 摘要，并抹掉 key。
import { msg } from './messages.ts';
import { rule } from './errors.ts';
import type { ChannelAdapter, PushMessage, SendResult } from './notify.ts';

export const BARK_DEFAULT_SERVER = 'https://api.day.app';
const SERVER_MAX = 200;
const KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
const RESPONSE_MAX = 4096;
const TIMEOUT_MS = 10_000;
const m = msg.notify;

export interface BarkConfig { server: string; deviceKey: string }

/** 校验并规范化服务器地址：空串用官方地址；去掉末尾斜杠 */
export function normalizeBarkServer(v: unknown): string {
  const raw = typeof v === 'string' ? v.trim() : v == null ? '' : null;
  if (raw === null) return rule(m.serverInvalid, 'server');
  if (!raw) return BARK_DEFAULT_SERVER;
  let u: URL;
  try {
    u = new URL(raw);
  } catch (e) {
    if (e instanceof TypeError) return rule(m.serverInvalid, 'server');
    throw e;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.search || u.hash || raw.length > SERVER_MAX) rule(m.serverInvalid, 'server');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}
export function checkDeviceKey(v: unknown): string {
  const key = typeof v === 'string' ? v.trim() : '';
  if (!key) rule(m.deviceKeyRequired, 'deviceKey');
  if (!KEY_RE.test(key)) rule(m.deviceKeyInvalid, 'deviceKey');
  return key;
}

/** 只读前 4 KB：防止服务器回很大的内容拖住进程 */
async function readLimited(res: Response) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < RESPONSE_MAX) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel();
  return Buffer.concat(chunks).toString('utf8').slice(0, RESPONSE_MAX);
}

export const barkAdapter: ChannelAdapter = {
  async send(config, message: PushMessage, fetchImpl): Promise<SendResult> {
    const { server, deviceKey } = config as unknown as BarkConfig;
    const redact = (s: string) => (deviceKey ? s.split(deviceKey).join('***') : s);
    const body: Record<string, string> = { device_key: deviceKey, title: message.title, body: message.body, group: message.group };
    if (message.url) body.url = message.url;
    let res: Response;
    try {
      res = await fetchImpl(`${server}/push`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8', accept: 'application/json' },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? m.timeout : m.unreachable };
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      return { ok: false, error: m.redirected(res.status) };
    }
    const text = await readLimited(res);
    type BarkReply = { code?: unknown; message?: unknown };
    let parsed: BarkReply | null = null;
    try {
      parsed = JSON.parse(text) as BarkReply;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    const reply = parsed as BarkReply | null;
    const detail = typeof reply?.message === 'string' ? redact(reply.message).slice(0, 120) : '';
    if (!res.ok) return { ok: false, error: m.httpError(res.status, detail) };
    if (reply?.code !== 200) return { ok: false, error: m.badResponse };
    return { ok: true };
  },
};
