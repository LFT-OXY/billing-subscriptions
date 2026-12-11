// 工单 12-11 #02：订阅自定义图标——上传与读取接口（账本隔离、按文件内容判断类型、512 KB 上限），以及订阅 icon 字段的服务端校验
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/index.ts';
import { createApp, type AppDeps } from '../server/http/app.ts';
import { RuleError } from '../server/services/errors.ts';
import { createTestEnv } from './fixtures/env.ts';

const ORIGIN = 'http://localhost';
const ICON_MAX = 512 * 1024;
let dir: string;
let deps: AppDeps;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bs-icon-'));
  deps = { db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 10 * 1024 * 1024 }, now: () => new Date('2026-12-11T02:00:00Z') };
  app = createApp(deps);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

class Client {
  cookie = '';
  async req(method: string, url: string, body?: unknown) {
    const h: Record<string, string> = { origin: ORIGIN };
    if (this.cookie) h.cookie = this.cookie;
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await app.request(url, { method, headers: h, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data: data as any, headers: res.headers };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b?: unknown) => this.req('POST', u, b ?? {});
  put = (u: string, b?: unknown) => this.req('PUT', u, b ?? {});
  /** 以 multipart 上传一张图标；文件名与声明类型可以随便伪造 */
  upload = (bytes: Uint8Array<ArrayBuffer>, name = 'icon.png', type = 'image/png') => {
    const f = new FormData();
    f.append('file', new Blob([bytes], { type }), name);
    return this.req('POST', '/api/subscription-icons', f);
  };
}
async function users() {
  const admin = new Client();
  expect((await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' })).status).toBe(200);
  const login = async (username: string) => {
    await admin.post('/api/admin/users', { username, password: `${username} password 123`, role: 'user' });
    const c = new Client();
    expect((await c.post('/api/auth/login', { username, password: `${username} password 123` })).status).toBe(200);
    return c;
  };
  return { alice: await login('alice'), bob: await login('bob') };
}

const bytes = (head: number[], size = 64): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(size);
  b.set(head);
  for (let i = head.length; i < size; i++) b[i] = i % 251;
  return b;
};
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PNG = (size?: number) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], size);
const JPEG = () => bytes([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = () => bytes([...ascii('RIFF'), 0x38, 0, 0, 0, ...ascii('WEBPVP8 ')]);
const SVG = () => new Uint8Array(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>'));
const EXE = () => bytes([...ascii('MZ'), 0x90, 0]);
const PDF = () => bytes(ascii('%PDF-1.7'));

async function uploadedId(c: Client, b = PNG()) {
  const r = await c.upload(b);
  expect(r.status).toBe(200);
  expect(r.data.data.icon).toMatch(/^upload:[A-Za-z0-9_-]+$/);
  return (r.data.data.icon as string).slice('upload:'.length);
}
async function newSub(c: Client, extra: Record<string, unknown> = {}) {
  const acc = await c.post('/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY' });
  expect(acc.status).toBe(200);
  return c.post('/api/subscriptions', { name: '小众服务', amount: 1200, currency: 'CNY', accountId: acc.data.data.id, cycle: { unit: 'month', every: 1 }, startDate: '2026-12-20', ...extra });
}

describe('上传订阅图标', () => {
  it('PNG、JPEG、WebP 都能上传，返回可写进订阅 icon 的 upload 标识，本人读回原样内容与正确类型', async () => {
    const { alice } = await users();
    for (const [make, type] of [[PNG, 'image/png'], [JPEG, 'image/jpeg'], [WEBP, 'image/webp']] as const) {
      const content = make();
      // 声明类型、文件名都填错：服务端只看文件内容
      const r = await alice.upload(content, 'whatever.bin', 'application/octet-stream');
      expect(r.status).toBe(200);
      expect(r.data.data.icon).toMatch(/^upload:[A-Za-z0-9_-]+$/);
      const got = await alice.get(`/api/subscription-icons/${r.data.data.icon.slice(7)}`);
      expect(got.status).toBe(200);
      expect(got.headers.get('content-type')).toBe(type);
      expect(got.headers.get('x-content-type-options')).toBe('nosniff');
      expect(got.headers.get('cache-control')).toMatch(/^private, max-age=\d+/);
      expect([...got.data]).toEqual([...content]);
    }
  });
  it('正好 512 KB 可以；超过 512 KB 返回 413', async () => {
    const { alice } = await users();
    expect((await alice.upload(PNG(ICON_MAX))).status).toBe(200);
    const big = await alice.upload(PNG(ICON_MAX + 1));
    expect(big.status).toBe(413);
    expect(big.data.error.message).toBe('图标图片太大：最多 512 KB');
  });
  it('SVG、PDF、伪装成 .png 的可执行文件一律拒绝（422，字段 file），橙色提示文字说明原因', async () => {
    const { alice } = await users();
    for (const [b, name] of [[SVG(), 'logo.svg'], [PDF(), 'logo.pdf'], [EXE(), 'logo.png'], [SVG(), 'logo.png']] as const) {
      const r = await alice.upload(b, name, 'image/png');
      expect(r.status).toBe(422);
      expect(r.data.error).toEqual({ message: '图标只支持 PNG、JPEG、WebP 图片（按文件内容判断，不看扩展名）', field: 'file' });
    }
  });
  it('没有选文件时拒绝', async () => {
    const { alice } = await users();
    const r = await alice.post('/api/subscription-icons', new FormData());
    expect(r.status).toBe(422);
    expect(r.data.error.field).toBe('file');
  });
  it('未登录不能上传也不能读取', async () => {
    const { alice } = await users();
    const id = await uploadedId(alice);
    expect((await new Client().upload(PNG())).status).toBe(401);
    expect((await new Client().get(`/api/subscription-icons/${id}`)).status).toBe(401);
  });
  it('别人的图标读不到（404），不存在的 id 也是 404', async () => {
    const { alice, bob } = await users();
    const id = await uploadedId(alice);
    expect((await bob.get(`/api/subscription-icons/${id}`)).status).toBe(404);
    expect((await alice.get('/api/subscription-icons/no-such-id')).status).toBe(404);
    expect((await alice.get(`/api/subscription-icons/${id}`)).status).toBe(200);
  });
});

describe('订阅 icon 字段校验', () => {
  it('新建订阅时放行：空、预设键、本账本上传的图片、https 链接', async () => {
    const { alice } = await users();
    const own = await uploadedId(alice);
    for (const icon of ['', 'openai', 'semantic:home', 'home', `upload:${own}`, 'url:https://cdn.example.com/logo.png']) {
      const r = await newSub(alice, { icon });
      expect(r.status, icon).toBe(200);
      expect(r.data.data.icon).toBe(icon);
    }
  });
  it('新建订阅时拒绝：不安全协议、别的账本或不存在的上传、未知预设、超长链接（422，字段 icon）', async () => {
    const { alice, bob } = await users();
    const bobs = await uploadedId(bob);
    const long = `url:https://example.com/${'a'.repeat(512)}.png`;
    for (const icon of [
      'javascript:alert(1)', 'url:javascript:alert(1)', 'data:image/png;base64,iVBORw0KGgo=', 'url:data:image/png;base64,iVBORw0KGgo=',
      'url:http://example.com/logo.png', 'http://example.com/logo.png', `upload:${bobs}`, 'upload:no-such-id', 'no-such-preset', long, 'url:https://user:pw@example.com/a.png',
    ]) {
      const r = await newSub(alice, { icon });
      expect(r.status, icon).toBe(422);
      expect(r.data.error, icon).toEqual({ message: '图标无效：请选预设图标、上传本账本的图片，或填写 https:// 图片链接（最长 512 个字符）', field: 'icon' });
    }
  });
  it('修改订阅：换成合法图标后读回新值；换成不安全或越权的图标被拒且订阅不变', async () => {
    const { alice, bob } = await users();
    const own = await uploadedId(alice);
    const bobs = await uploadedId(bob);
    const s = (await newSub(alice, { icon: 'openai' })).data.data;
    const bad1 = await alice.put(`/api/subscriptions/${s.id}`, { changes: { icon: 'url:http://example.com/a.png' }, version: s.version });
    expect([bad1.status, bad1.data.error?.field]).toEqual([422, 'icon']);
    const bad2 = await alice.put(`/api/subscriptions/${s.id}`, { changes: { icon: `upload:${bobs}` }, version: s.version });
    expect([bad2.status, bad2.data.error?.field]).toEqual([422, 'icon']);
    const ok = await alice.put(`/api/subscriptions/${s.id}`, { changes: { icon: `upload:${own}` }, version: s.version });
    expect(ok.status).toBe(200);
    const detail = await alice.get(`/api/subscriptions/${s.id}`);
    expect(detail.status).toBe(200);
    expect(detail.data.icon).toBe(`upload:${own}`);
    const back = await alice.put(`/api/subscriptions/${s.id}`, { changes: { icon: '' }, version: ok.data.data.version });
    expect([back.status, back.data.data?.icon]).toEqual([200, '']);
  });
});

describe('草稿路径同样校验 icon', () => {
  const ruleOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError) return { message: e.message, field: e.field };
      throw e;
    }
    return null;
  };
  it('提交订阅草稿时不安全的 icon 被拒；合法的预设与本账本上传可以提交并确认成订阅', () => {
    const env = createTestEnv('2026-12-11');
    const L = env.ledger;
    const card = L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY' }).data!.id;
    const input = { name: 'Claude Pro', amount: 2000, currency: 'CNY' as const, accountId: card, startDate: '2026-12-20', cycle: { unit: 'month' as const, every: 1 } };
    expect(ruleOf(() => L.submitSubscriptionDraft('ai', { ...input, icon: 'javascript:alert(1)' }))?.field).toBe('icon');
    expect(ruleOf(() => L.submitSubscriptionDraft('ai', { ...input, icon: 'url:http://example.com/a.png' }))?.field).toBe('icon');
    const other = createTestEnv('2026-12-11', { db: env.db, username: 'bob' }).ledger;
    const foreign = other.uploadSubscriptionIcon(PNG()).data!.icon;
    expect(ruleOf(() => L.submitSubscriptionDraft('ai', { ...input, icon: foreign }))?.field).toBe('icon');
    const own = L.uploadSubscriptionIcon(PNG()).data!.icon;
    const d = L.submitSubscriptionDraft('ai', { ...input, icon: own }).data!.id;
    const r = L.confirmDraft(d);
    expect(r.ok).toBe(true);
    expect(L.listSubscriptions().find((s) => s.id === r.data!.id)?.icon).toBe(own);
  });
});

describe('导出与恢复带上上传的图标', () => {
  it('恢复到另一个账号后，订阅指向新账本里同样内容的图标，可以读取', async () => {
    const { alice, bob } = await users();
    const content = WEBP();
    const id = await uploadedId(alice, content);
    expect((await newSub(alice, { icon: `upload:${id}` })).status).toBe(200);
    const dump = await alice.get('/api/export/json');
    expect(dump.status).toBe(200);
    const restored = await bob.post('/api/export/restore', dump.data);
    expect(restored.status).toBe(200);
    const subs = (await bob.get('/api/subscriptions')).data.items as { icon: string }[];
    expect(subs).toHaveLength(1);
    expect(subs[0].icon).toMatch(/^upload:[A-Za-z0-9_-]+$/);
    expect(subs[0].icon).not.toBe(`upload:${id}`);
    const got = await bob.get(`/api/subscription-icons/${subs[0].icon.slice(7)}`);
    expect(got.status).toBe(200);
    expect([...got.data]).toEqual([...content]);
  });
  it('恢复时图标内容要真是声明的图片类型，否则整份拒绝；订阅里不合法的 icon 值恢复为自动匹配', async () => {
    const { alice, bob } = await users();
    const id = await uploadedId(alice);
    expect((await newSub(alice, { icon: `upload:${id}` })).status).toBe(200);
    const dump = (await alice.get('/api/export/json')).data;
    const forged = structuredClone(dump);
    forged.data.subscriptionIcons[0].content = Buffer.from(PDF()).toString('base64');
    const bad = await bob.post('/api/export/restore', forged);
    expect([bad.status, bad.data.error?.message]).toEqual([422, '文件不是本应用导出的数据，或已损坏']);
    // 手改备份文件塞进不安全的值：恢复后按自动匹配处理
    const unsafe = structuredClone(dump);
    unsafe.data.subscriptions[0].icon = 'url:javascript:alert(1)';
    expect((await bob.post('/api/export/restore', unsafe)).status).toBe(200);
    const subs = (await bob.get('/api/subscriptions')).data.items as { icon: string }[];
    expect(subs.map((x) => x.icon)).toEqual(['']);
  });
});
