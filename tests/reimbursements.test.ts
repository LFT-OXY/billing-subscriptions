import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { reimbursementListSchema, reimbursementSchema, type Reimbursement, type ReimbursementInput } from '../shared/reimbursements.ts';
import { reimbursements } from '../server/db/schema.ts';
import { getSettings, updateSettings } from '../server/services/accounts-admin.ts';
import { RuleError, type Result } from '../server/services/errors.ts';
import { ReimbursementService } from '../server/services/reimbursements.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

let env: TestEnv;
let service: ReimbursementService;
let now: Date;
const input = (changes: Partial<ReimbursementInput> = {}): ReimbursementInput => ({
  title: '上海出差', purpose: 'travel', amount: 12345, submittedOn: '2026-12-01', note: '高铁和住宿', ...changes,
});
const record = (result: Result<Reimbursement>): Reimbursement => {
  expect(result.ok).toBe(true);
  return reimbursementSchema.parse(result.data);
};
function rejected(fn: () => unknown, status: number, field?: string) {
  try { fn(); } catch (error) {
    expect(error).toBeInstanceOf(RuleError);
    expect(error).toMatchObject({ status, ...(field ? { field } : {}) });
    return;
  }
  throw new Error('预期业务规则拒绝，但操作成功');
}
beforeEach(() => {
  env = createTestEnv();
  now = new Date('2026-12-15T00:30:00Z');
  service = new ReimbursementService(env.db, env.user.id, () => now);
  updateSettings(env.db, env.user.id, { reimbursementsEnabled: true });
});
afterEach(() => env.db.$client.close());

describe('独立公司报销', () => {
  it('新增、完整编辑、删除，金额保持整数分，响应与共享契约一致', () => {
    const added = record(service.create({ ...input(), title: '  上海出差  ', note: undefined }));
    expect(added).toMatchObject({ title: '上海出差', purpose: 'travel', amount: 12345, note: '', paidOn: null, version: 1, createdAt: now.toISOString(), updatedAt: now.toISOString() });
    expect(added).not.toHaveProperty('userId');
    now = new Date('2026-12-16T01:00:00Z');
    const edited = record(service.update(added.id, { ...input({ title: '服务器续费', purpose: 'server', amount: 39999, submittedOn: '2024-02-29' }), version: added.version }));
    expect(edited).toMatchObject({ id: added.id, title: '服务器续费', purpose: 'server', amount: 39999, submittedOn: '2024-02-29', version: 2, createdAt: added.createdAt, updatedAt: now.toISOString() });
    expect(reimbursementListSchema.parse(service.list()).items).toEqual([edited]);
    expect(service.delete(edited.id, String(edited.version))).toMatchObject({ ok: true });
    expect(service.list()).toEqual({ items: [], hasMore: false, summary: { pendingAmount: 0, paidAmount: 0, pendingCount: 0, paidCount: 0 } });
    rejected(() => service.delete(edited.id, String(edited.version)), 404);
  });

  it('标记日期取用户时区当天；重复操作幂等且不刷新标记日期，撤销后可重新标记', () => {
    updateSettings(env.db, env.user.id, { timezone: 'America/Los_Angeles' });
    const added = record(service.create(input()));
    const paid = record(service.markPaid(added.id, { version: added.version }));
    expect(paid).toMatchObject({ paidOn: '2026-12-14', version: 2 });
    now = new Date('2026-12-18T12:00:00Z');
    expect(record(service.markPaid(added.id, { version: paid.version }))).toEqual(paid);
    const edited = record(service.update(added.id, { ...input({ amount: 999 }), version: paid.version }));
    expect(edited.paidOn).toBe('2026-12-14');
    const pending = record(service.markPending(added.id, { version: edited.version }));
    expect(pending).toMatchObject({ paidOn: null, version: 4 });
    expect(record(service.markPending(added.id, { version: pending.version }))).toEqual(pending);
    expect(record(service.markPaid(added.id, { version: pending.version }))).toMatchObject({ paidOn: '2026-12-18', version: 5 });
  });

  it('所有变更都拒绝旧版本，重复状态请求不豁免旧版本', () => {
    const added = record(service.create(input()));
    const paid = record(service.markPaid(added.id, { version: 1 }));
    rejected(() => service.update(added.id, { ...input(), version: 1 }), 409, 'version');
    rejected(() => service.markPaid(added.id, { version: 1 }), 409, 'version');
    rejected(() => service.markPending(added.id, { version: 1 }), 409, 'version');
    rejected(() => service.delete(added.id, '1'), 409, 'version');
    expect(service.list().items).toEqual([paid]);
  });

  it('按状态、用途、标题或备注筛选；汇总始终包含该用户全部记录', () => {
    const first = record(service.create(input({ amount: 100, submittedOn: '2026-12-01' })));
    const taxi = record(service.create(input({ title: '加班回家', purpose: 'taxi', amount: 200, submittedOn: '2026-12-02', note: 'DiDi 订单' })));
    const server = record(service.create(input({ title: 'Cloud Server', purpose: 'server', amount: 300, submittedOn: '2026-12-03', note: '' })));
    service.markPaid(taxi.id, { version: 1 });
    const summary = { pendingAmount: 400, paidAmount: 200, pendingCount: 2, paidCount: 1 };
    expect(service.list({ status: 'pending' }).items.map(row => row.id)).toEqual([server.id, first.id]);
    expect(service.list({ status: 'paid' }).items.map(row => row.id)).toEqual([taxi.id]);
    expect(service.list({ purpose: 'server', status: 'pending' }).items.map(row => row.id)).toEqual([server.id]);
    expect(service.list({ keyword: 'didi' }).items.map(row => row.id)).toEqual([taxi.id]);
    expect(service.list({ keyword: 'server' }).items.map(row => row.id)).toEqual([server.id]);
    for (const query of [{}, { status: 'paid' }, { purpose: 'other' }, { keyword: '没有匹配' }, { offset: '999' }]) expect(service.list(query).summary).toEqual(summary);
  });

  it('分页排序稳定（提交日期、创建时间、id 倒序），hasMore 正确，搜索中的通配符按原文匹配', () => {
    const first = record(service.create(input({ title: '100% 服务', submittedOn: '2026-12-02' })));
    record(service.create(input({ title: '普通服务', submittedOn: '2026-12-02' })));
    record(service.create(input({ title: '含_下划线', submittedOn: '2026-12-01' })));
    const all = service.list().items;
    expect(all.slice(0, 2).map(row => row.id)).toEqual(all.slice(0, 2).map(row => row.id).sort().reverse());
    const pages = [0, 1, 2].map(offset => service.list({ limit: '1', offset: String(offset) }));
    expect(pages.flatMap(page => page.items)).toEqual(all);
    expect(pages.map(page => page.hasMore)).toEqual([true, true, false]);
    expect(service.list({ keyword: '%' }).items.map(row => row.id)).toEqual([first.id]);
    expect(service.list({ keyword: '_' }).items).toHaveLength(1);
    expect(service.list({ offset: '3' })).toMatchObject({ items: [], hasMore: false });
  });

  it('两个用户互不可见：查改删与状态操作越权均为 404，不泄露版本', () => {
    const added = record(service.create(input()));
    const other = createTestEnv('2026-12-05', { db: env.db, username: 'bob' });
    updateSettings(env.db, other.user.id, { reimbursementsEnabled: true });
    const theirs = new ReimbursementService(env.db, other.user.id, () => now);
    expect(theirs.list()).toMatchObject({ items: [], summary: { pendingAmount: 0, paidCount: 0 } });
    rejected(() => theirs.update(added.id, { ...input(), version: 999 }), 404);
    rejected(() => theirs.markPaid(added.id, { version: 999 }), 404);
    rejected(() => theirs.markPending(added.id, { version: 999 }), 404);
    rejected(() => theirs.delete(added.id, '999'), 404);
    expect(service.list().items).toEqual([added]);
  });

  it('关闭后同一个服务实例也不能读写；重新开启恢复原记录，不清除状态或日期', () => {
    const added = record(service.create(input()));
    const paid = record(service.markPaid(added.id, { version: 1 }));
    updateSettings(env.db, env.user.id, { reimbursementsEnabled: false });
    for (const call of [() => service.list(), () => service.create(input()), () => service.update(added.id, { ...input(), version: 2 }), () => service.markPaid(added.id, { version: 2 }), () => service.markPending(added.id, { version: 2 }), () => service.delete(added.id, '2')]) rejected(call, 403);
    expect(env.db.select().from(reimbursements).where(eq(reimbursements.userId, env.user.id)).all()).toHaveLength(1);
    updateSettings(env.db, env.user.id, { reimbursementsEnabled: true });
    expect(service.list().items).toEqual([paid]);
  });

  it('只改当前用户开关，其他设置和其他用户开关保持不变，开关不接受伪布尔值', () => {
    const other = createTestEnv('2026-12-05', { db: env.db, username: 'bob' });
    expect(getSettings(env.db, other.user.id).reimbursementsEnabled).toBe(false);
    for (const value of ['true', 1, 0, null, {}, []]) rejected(() => updateSettings(env.db, other.user.id, { reimbursementsEnabled: value }), 422, 'reimbursementsEnabled');
    expect(getSettings(env.db, env.user.id).reimbursementsEnabled).toBe(true);
    expect(getSettings(env.db, other.user.id).reimbursementsEnabled).toBe(false);
  });

  it('报销的新增、到账、纠正、编辑和删除不会更改个人交易、账户、分类、订阅或统计', () => {
    const L = env.ledger;
    const account = L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' }).data;
    if (!account) throw new Error('缺少测试来源');
    L.addTransaction({ kind: 'expense', date: '2026-12-01', amount: 1234, accountId: account.id, merchantName: '个人消费' });
    const before = L.exportAll().data;
    const summary = L.monthSummary('2026-12');
    const assertPersonalUnchanged = () => {
      expect({ ...L.exportAll().data, reimbursements: [] }).toEqual(before);
      expect(L.monthSummary('2026-12')).toEqual(summary);
    };
    const a = record(service.create(input()));
    assertPersonalUnchanged();
    const b = record(service.markPaid(a.id, { version: 1 }));
    assertPersonalUnchanged();
    const c = record(service.markPending(a.id, { version: b.version }));
    assertPersonalUnchanged();
    const d = record(service.update(a.id, { ...input({ amount: 999 }), version: c.version }));
    assertPersonalUnchanged();
    service.delete(a.id, String(d.version));
    expect(L.exportAll().data).toEqual(before);
    expect(L.monthSummary('2026-12')).toEqual(summary);
    expect(L.listTransactions({})).toHaveLength(1);
  });

  it('允许单笔最大安全整数分；汇总溢出时明确拒绝，不返回舍入金额', () => {
    record(service.create(input({ amount: Number.MAX_SAFE_INTEGER })));
    expect(service.list().summary.pendingAmount).toBe(Number.MAX_SAFE_INTEGER);
    record(service.create(input({ amount: 1 })));
    rejected(() => service.list(), 422);
  });

  it.each([
    ['title', ''], ['title', '   '], ['title', '长'.repeat(121)], ['purpose', 'shopping'], ['purpose', null],
    ['amount', 0], ['amount', -1], ['amount', 1.5], ['amount', Number.MAX_SAFE_INTEGER + 1], ['amount', '100'], ['amount', Infinity], ['amount', NaN],
    ['submittedOn', '2026-02-29'], ['submittedOn', '2026-04-31'], ['submittedOn', '2026-1-01'], ['submittedOn', '2026-12-01T00:00:00Z'],
    ['note', null], ['note', '长'.repeat(2001)],
  ])('非法字段 %s=%s 在边界被拒绝且没有写入', (field, value) => {
    rejected(() => service.create({ ...input(), [field]: value }), 422, field);
    expect(service.list().items).toEqual([]);
  });

  it.each([undefined, 0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1])('变更必须提供合法版本 %s', version => {
    const added = record(service.create(input()));
    rejected(() => service.update(added.id, { ...input(), version }), 422, 'version');
    rejected(() => service.markPaid(added.id, { version }), 422, 'version');
  });

  it.each([{ status: 'all' }, { purpose: 'shopping' }, { limit: '0' }, { limit: '101' }, { limit: '1.2' }, { offset: '-1' }, { offset: '9007199254740992' }])('查询参数必须通过契约校验：%j', query => rejected(() => service.list(query), 422));

  it('完整编辑不能缺少必填字段，归属和到账日期不能通过输入注入', () => {
    const added = record(service.create(input()));
    rejected(() => service.update(added.id, { title: '只改标题', version: 1 }), 422, 'purpose');
    rejected(() => service.create({ ...input(), userId: 'another-user' }), 422, 'userId');
    rejected(() => service.update(added.id, { ...input(), version: 1, paidOn: '2026-12-15' }), 422, 'paidOn');
    expect(service.list().items).toEqual([added]);
  });
});
