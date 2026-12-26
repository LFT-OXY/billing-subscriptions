import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { tmpdir } from 'node:os';
import { createApp } from '../server/http/app.ts';
import { createSession, SESSION_COOKIE } from '../server/auth/sessions.ts';
import { reimbursementListSchema, reimbursementSchema } from '../shared/reimbursements.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

const ORIGIN = 'http://localhost';
const itemInput = { title: '加班打车', purpose: 'taxi', amount: 5680, submittedOn: '2026-12-01', note: '回家' };
const resultSchema = z.object({ ok: z.literal(true), message: z.string(), data: reimbursementSchema });
let env: TestEnv;
let other: TestEnv;
let app: ReturnType<typeof createApp>;
let cookie: string;
let otherCookie: string;

const request = (method: string, route: string, data?: unknown, session = cookie) => app.request(route, {
  method,
  headers: { origin: ORIGIN, cookie: session, 'content-type': 'application/json' },
  body: data === undefined ? undefined : JSON.stringify(data),
});
async function created() {
  const response = await request('POST', '/api/reimbursements', itemInput);
  expect(response.status).toBe(200);
  return resultSchema.parse(await response.json()).data;
}
async function enabled(session = cookie, value = true) {
  const response = await request('PUT', '/api/me/settings', { reimbursementsEnabled: value }, session);
  expect(response.status).toBe(200);
}
beforeEach(() => {
  env = createTestEnv();
  other = createTestEnv('2026-12-05', { db: env.db, username: 'bob' });
  const now = () => new Date('2026-12-15T00:30:00Z');
  app = createApp({ db: env.db, now, config: { dataDir: tmpdir(), trustProxy: false, cookieSecure: false, maxUploadBytes: 1024 * 1024 } });
  cookie = `${SESSION_COOKIE}=${createSession(env.db, env.user.id, now())}`;
  otherCookie = `${SESSION_COOKIE}=${createSession(env.db, other.user.id, now())}`;
});
afterEach(() => env.db.$client.close());

describe('公司报销 HTTP 边界', () => {
  it('必须登录且默认关闭；开启只影响当前用户，开关严格校验', async () => {
    expect((await request('GET', '/api/reimbursements', undefined, '')).status).toBe(401);
    expect((await request('GET', '/api/reimbursements')).status).toBe(403);
    expect((await request('POST', '/api/reimbursements', itemInput)).status).toBe(403);
    for (const value of ['true', 1, null]) {
      const invalid = await request('PUT', '/api/me/settings', { reimbursementsEnabled: value });
      expect(invalid.status).toBe(422);
      expect(await invalid.json()).toMatchObject({ error: { field: 'reimbursementsEnabled' } });
    }
    await enabled();
    expect((await request('GET', '/api/reimbursements')).status).toBe(200);
    expect((await request('GET', '/api/reimbursements', undefined, otherCookie)).status).toBe(403);
  });

  it('增改、标记、撤销、查询和删除遵守共享契约及 Result 风格', async () => {
    await enabled();
    const first = await created();
    const update = await request('PUT', `/api/reimbursements/${first.id}`, { ...itemInput, title: '出差打车', amount: 6000, version: first.version });
    const edited = resultSchema.parse(await update.json()).data;
    expect(edited).toMatchObject({ id: first.id, title: '出差打车', amount: 6000, version: 2 });
    const paidResponse = await request('POST', `/api/reimbursements/${first.id}/paid`, { version: edited.version });
    const paid = resultSchema.parse(await paidResponse.json()).data;
    expect(paid).toMatchObject({ paidOn: '2026-12-15', version: 3 });
    const repeated = await request('POST', `/api/reimbursements/${first.id}/paid`, { version: paid.version });
    expect(resultSchema.parse(await repeated.json()).data).toEqual(paid);
    const listResponse = await request('GET', '/api/reimbursements?status=paid&purpose=taxi&keyword=%E5%87%BA%E5%B7%AE&limit=1&offset=0');
    expect(listResponse.headers.get('cache-control')).toBe('no-store');
    expect(reimbursementListSchema.parse(await listResponse.json())).toEqual({ items: [paid], hasMore: false, summary: { pendingAmount: 0, paidAmount: 6000, pendingCount: 0, paidCount: 1 } });
    const pendingResponse = await request('POST', `/api/reimbursements/${first.id}/pending`, { version: paid.version });
    const pending = resultSchema.parse(await pendingResponse.json()).data;
    expect(pending).toMatchObject({ paidOn: null, version: 4 });
    const deleted = await request('DELETE', `/api/reimbursements/${first.id}?version=${pending.version}`);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toMatchObject({ ok: true, message: expect.any(String) });
    expect(reimbursementListSchema.parse(await (await request('GET', '/api/reimbursements')).json()).items).toEqual([]);
  });

  it('旧版本为 409，所有越权变更为 404，不泄露当前版本', async () => {
    await enabled();
    await enabled(otherCookie);
    const first = await created();
    for (const [method, route, data] of [
      ['PUT', `/api/reimbursements/${first.id}`, { ...itemInput, version: 99 }],
      ['POST', `/api/reimbursements/${first.id}/paid`, { version: 99 }],
      ['POST', `/api/reimbursements/${first.id}/pending`, { version: 99 }],
      ['DELETE', `/api/reimbursements/${first.id}?version=99`, undefined],
    ] satisfies [string, string, unknown][]) {
      expect((await request(method, route, data)).status).toBe(409);
      expect((await request(method, route, data, otherCookie)).status).toBe(404);
    }
  });

  it('关闭后所有 API 拒绝，再开不丢失；关闭时导出仍含保留数据', async () => {
    await enabled();
    const first = await created();
    await enabled(cookie, false);
    for (const [method, route, data] of [
      ['GET', '/api/reimbursements', undefined], ['POST', '/api/reimbursements', itemInput],
      ['PUT', `/api/reimbursements/${first.id}`, { ...itemInput, version: 1 }],
      ['POST', `/api/reimbursements/${first.id}/paid`, { version: 1 }],
      ['POST', `/api/reimbursements/${first.id}/pending`, { version: 1 }],
      ['DELETE', `/api/reimbursements/${first.id}?version=1`, undefined],
    ] satisfies [string, string, unknown][]) expect((await request(method, route, data)).status).toBe(403);
    const dumpResponse = await request('GET', '/api/export/json');
    const dump = z.object({ settings: z.object({ reimbursementsEnabled: z.literal(false) }), data: z.object({ reimbursements: z.array(reimbursementSchema) }) }).parse(await dumpResponse.json());
    expect(dump.data.reimbursements).toEqual([first]);
    await enabled();
    expect(reimbursementListSchema.parse(await (await request('GET', '/api/reimbursements')).json()).items).toEqual([first]);
  });

  it('请求体仍在读取时关闭开关，旧请求不能在关闭后写入', async () => {
    await enabled();
    const text = JSON.stringify(itemInput);
    let reading = () => {};
    let release = () => {};
    const started = new Promise<void>((resolve) => { reading = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        reading();
        await held;
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const init = { method: 'POST', headers: { origin: ORIGIN, cookie, 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(text).length) }, body, duplex: 'half' } satisfies RequestInit;
    const pending = app.request(new Request(`${ORIGIN}/api/reimbursements`, init));
    await started;
    try { await enabled(cookie, false); } finally { release(); }
    const response = await pending;
    expect(response.status).toBe(403);
    await enabled();
    expect(reimbursementListSchema.parse(await (await request('GET', '/api/reimbursements')).json()).items).toEqual([]);
  });

  it.each([
    ['POST', '/api/reimbursements', { ...itemInput, amount: 1.25 }, 'amount'],
    ['POST', '/api/reimbursements', { ...itemInput, submittedOn: '2026-02-29' }, 'submittedOn'],
    ['POST', '/api/reimbursements', { ...itemInput, purpose: 'shopping' }, 'purpose'],
    ['POST', '/api/reimbursements/missing/paid', {}, 'version'],
    ['DELETE', '/api/reimbursements/missing', undefined, 'version'],
    ['DELETE', '/api/reimbursements/missing?version=1.5', undefined, 'version'],
    ['GET', '/api/reimbursements?limit=101', undefined, 'limit'],
  ])('字段错误返回 422 与明确字段：%s %s', async (method, route, data, field) => {
    await enabled();
    const response = await request(method, route, data);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { field, message: expect.any(String) } });
  });

  it.each([[null, 400], [[], 422], [1, 422], [false, 422], ['bad', 422]])('非对象新增参数不会变成 500：%j 返回 %i', async (data, status) => {
    await enabled();
    const response = await request('POST', '/api/reimbursements', data);
    expect(response.status).toBe(status);
  });

  it('恢复 API 往返报销，并在畸形备份失败后保持账号为空', async () => {
    await enabled();
    await created();
    const dump = z.object({ data: z.record(z.string(), z.unknown()) }).passthrough().parse(await (await request('GET', '/api/export/json')).json());
    expect((await request('POST', '/api/export/restore', null, otherCookie)).status).toBe(400);
    for (const invalid of [false, [], { ...dump, data: null }, { ...dump, data: { ...dump.data, reimbursements: null } }]) {
      expect((await request('POST', '/api/export/restore', invalid, otherCookie)).status).toBe(422);
    }
    expect((await request('POST', '/api/export/restore', dump, otherCookie)).status).toBe(200);
    const restored = reimbursementListSchema.parse(await (await request('GET', '/api/reimbursements', undefined, otherCookie)).json());
    expect(restored.items).toHaveLength(1);
    expect(restored.items[0]).toMatchObject(itemInput);
  });
});
