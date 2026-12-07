// Bark 推送适配：只向用户配置的服务器发 POST <server>/push（JSON）。不跟随跳转、10 秒超时、只读回很少的响应内容。
// 服务器地址默认不许是内网、回环、链路本地地址（管理员可在管理区放行）；保存时和每次发送前都解析主机名按 IP 检查。
// 返回给用户的错误只含状态码和 Bark 的 message 摘要，并抹掉 key。
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { msg } from './messages.ts';
import { rule } from './errors.ts';
import type { ChannelAdapter, PushMessage, SendContext, SendResult } from './notify.ts';

export const BARK_DEFAULT_SERVER = 'https://api.day.app';
const SERVER_MAX = 200;
const KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
const RESPONSE_MAX = 4096;
const TIMEOUT_MS = 10_000;
const m = msg.notify;

export interface BarkConfig { server: string; deviceKey: string }
export type ResolveHost = (host: string) => Promise<string[]>;
export const defaultResolveHost: ResolveHost = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** 不可作为 Bark 服务器的地址段：本机、私有网段、链路本地、运营商 NAT、组播、保留段；IPv4 映射的 IPv6 地址由 BlockList 按 IPv4 规则判断 */
const PRIVATE = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [['::', 128], ['::1', 128], ['::', 96], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) {
  PRIVATE.addSubnet(net, prefix, 'ipv6');
}
export const isPrivateAddress = (ip: string) => {
  const v = isIP(ip);
  return v === 0 || PRIVATE.check(ip, v === 4 ? 'ipv4' : 'ipv6');
};

/** 校验并规范化服务器地址：空串用官方地址；去掉末尾斜杠 */
export function normalizeBarkServer(v: unknown): string {
  const raw = typeof v === 'string' ? v.trim() : v == null ? '' : null;
  if (raw === null) return rule(m.serverInvalid, 'server');
  if (!raw) return BARK_DEFAULT_SERVER;
  let u: URL;
  try {
    u = new URL(raw);
  } catch (e) {
    // 只有地址写错时 URL 构造才抛 TypeError，转成字段错误；其他异常照常抛出
    if (e instanceof TypeError) return rule(m.serverInvalid, 'server');
    throw e;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.search || u.hash || raw.length > SERVER_MAX) rule(m.serverInvalid, 'server');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

/** 主机名解析出的地址里只要有一个是内网就拒绝；返回拒绝原因，没问题返回 null */
export async function serverHostProblem(server: string, ctx: Pick<SendContext, 'resolveHost' | 'allowPrivateBark'>): Promise<string | null> {
  if (ctx.allowPrivateBark) return null;
  const host = new URL(server).hostname.replace(/^\[|\]$/g, '');
  let addrs: string[];
  try {
    addrs = isIP(host) ? [host] : await ctx.resolveHost(host);
  } catch (e) {
    // 解析失败（主机名不存在、DNS 不通）是用户能看懂的配置问题，不当成服务错误
    if (e instanceof Error) return m.serverUnresolvable;
    throw e;
  }
  if (!addrs.length) return m.serverUnresolvable;
  return addrs.some(isPrivateAddress) ? m.serverPrivate : null;
}
export async function assertServerAllowed(server: string, ctx: Pick<SendContext, 'resolveHost' | 'allowPrivateBark'>) {
  const problem = await serverHostProblem(server, ctx);
  if (problem) rule(problem, 'server');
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
  async send(config, message: PushMessage, ctx: SendContext): Promise<SendResult> {
    const { server, deviceKey } = config as unknown as BarkConfig;
    // 发送前再查一次：保存后主机名可能改解析到内网（DNS 重绑定）。fetch 连接时还会再解析一次，这个间隙防不住，见工单 07 报告
    const problem = await serverHostProblem(server, ctx);
    if (problem) return { ok: false, error: problem };
    const redact = (s: string) => (deviceKey ? s.split(deviceKey).join('***') : s);
    const body: Record<string, string> = { device_key: deviceKey, title: message.title, body: message.body, group: message.group };
    if (message.url) body.url = message.url;
    let res: Response;
    try {
      res = await ctx.fetchImpl(`${server}/push`, {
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
    let reply: BarkReply | null = null;
    try {
      reply = JSON.parse(text) as BarkReply;
    } catch (e) {
      // 只吞 JSON 解析失败：返回内容不是 JSON 时 reply 留空，下面按「不是 Bark 的格式」或 HTTP 状态报错
      if (!(e instanceof SyntaxError)) throw e;
    }
    const detail = typeof reply?.message === 'string' ? redact(reply.message).slice(0, 120) : '';
    if (!res.ok) return { ok: false, error: m.httpError(res.status, detail) };
    if (reply?.code !== 200) return { ok: false, error: m.badResponse };
    return { ok: true };
  },
};
