import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { reimbursements } from '../server/db/schema.ts';
import { getSettings, updateSettings } from '../server/services/accounts-admin.ts';
import { RuleError } from '../server/services/errors.ts';
import { ReimbursementService } from '../server/services/reimbursements.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

let source: TestEnv;
let target: TestEnv;
let service: ReimbursementService;
const now = () => new Date('2026-12-15T02:00:00Z');
const expense = { title: '出差报销', purpose: 'travel', amount: 12345, submittedOn: '2026-12-01', note: '酒店和高铁' };

beforeEach(() => {
  source = createTestEnv();
  target = createTestEnv('2026-12-05', { db: source.db, username: 'target' });
  updateSettings(source.db, source.user.id, { reimbursementsEnabled: true });
  service = new ReimbursementService(source.db, source.user.id, now);
  const first = service.create(expense).data;
  if (!first) throw new Error('缺少测试报销单');
  service.markPaid(first.id, { version: 1 });
  service.create({ ...expense, title: '服务器续费', purpose: 'server', amount: 50000 });
});
afterEach(() => source.db.$client.close());
const targetRows = () => target.db.select().from(reimbursements).where(eq(reimbursements.userId, target.user.id)).all();

describe('公司报销个人 JSON 备份', () => {
  it('导出去掉归属，恢复时全部换新 id、继承当前用户，内容和设置往返不变', () => {
    const dump = source.ledger.exportAll();
    expect(dump.settings).toMatchObject({ reimbursementsEnabled: true });
    expect(dump.data.reimbursements).toHaveLength(2);
    for (const row of dump.data.reimbursements) {
      expect(row).not.toHaveProperty('userId');
      expect(row).not.toHaveProperty('ledgerId');
      expect(row).not.toHaveProperty('transactionId');
    }
    expect(target.ledger.restoreAll(dump).ok).toBe(true);
    expect(target.ledger.normalizeExport(target.ledger.exportAll())).toEqual(source.ledger.normalizeExport(dump));
    const originalIds = dump.data.reimbursements.map(row => row.id);
    expect(targetRows()).toHaveLength(2);
    for (const row of targetRows()) {
      expect(row.userId).toBe(target.user.id);
      expect(originalIds).not.toContain(row.id);
    }
    expect(new ReimbursementService(target.db, target.user.id, now).list().summary).toEqual({ paidAmount: 12345, pendingAmount: 50000, paidCount: 1, pendingCount: 1 });
    expect(service.list().items).toHaveLength(2);
    expect(source.ledger.listTransactions({})).toEqual([]);
    expect(target.ledger.listTransactions({})).toEqual([]);
  });

  it('关闭也完整导出保留的数据；恢复后保持关闭，再开启即可看到原状态', () => {
    updateSettings(source.db, source.user.id, { reimbursementsEnabled: false });
    const dump = source.ledger.exportAll();
    expect(dump.data.reimbursements).toHaveLength(2);
    expect(dump.settings).toMatchObject({ reimbursementsEnabled: false });
    target.ledger.restoreAll(dump);
    const restored = new ReimbursementService(target.db, target.user.id, now);
    expect(() => restored.list()).toThrow(RuleError);
    updateSettings(target.db, target.user.id, { reimbursementsEnabled: true });
    expect(restored.list()).toMatchObject({ items: expect.any(Array), summary: { pendingAmount: 50000, paidAmount: 12345, pendingCount: 1, paidCount: 1 } });
    expect(restored.list().items.find(row => row.title === '出差报销')?.paidOn).toBe('2026-12-15');
  });

  it('旧备份缺少新字段时恢复为空记录、默认关闭，即使目标此前开过开关', () => {
    const dump = source.ledger.exportAll();
    const data = { ...dump.data };
    delete data.reimbursements;
    updateSettings(target.db, target.user.id, { reimbursementsEnabled: true });
    expect(target.ledger.restoreAll({ ...dump, data, settings: { timezone: 'Asia/Tokyo', theme: 'dark', reduceMotion: true } }).ok).toBe(true);
    expect(getSettings(target.db, target.user.id)).toMatchObject({ timezone: 'Asia/Tokyo', theme: 'dark', reduceMotion: true, reimbursementsEnabled: false });
    expect(targetRows()).toEqual([]);
  });

  it('旧备份连设置都没有时，新开关仍使用默认关闭', () => {
    const dump = source.ledger.exportAll();
    const data = { ...dump.data };
    delete data.reimbursements;
    updateSettings(target.db, target.user.id, { reimbursementsEnabled: true });
    target.ledger.restoreAll({ ...dump, data, settings: undefined });
    expect(getSettings(target.db, target.user.id).reimbursementsEnabled).toBe(false);
    expect(targetRows()).toEqual([]);
  });

  it('目标账号仅有关闭的报销数据也属于非空，恢复拒绝且保留全部数据和设置', () => {
    updateSettings(target.db, target.user.id, { reimbursementsEnabled: true });
    new ReimbursementService(target.db, target.user.id, now).create(expense);
    updateSettings(target.db, target.user.id, { reimbursementsEnabled: false });
    const before = target.ledger.exportAll();
    expect(() => target.ledger.restoreAll(source.ledger.exportAll())).toThrow('没有报销单');
    expect(target.ledger.normalizeExport(target.ledger.exportAll())).toEqual(target.ledger.normalizeExport(before));
  });

  it('其他用户已有报销单不会阻止空账号恢复，当前用户已有个人来源仍按原规则拒绝', () => {
    expect(target.ledger.restoreAll(source.ledger.exportAll()).ok).toBe(true);
    const third = createTestEnv('2026-12-05', { db: source.db, username: 'third' });
    third.ledger.addAccount({ name: '现金', type: 'cash', currency: 'CNY' });
    expect(() => third.ledger.restoreAll(source.ledger.exportAll())).toThrow('没有来源、交易和订阅');
    expect(third.db.select().from(reimbursements).where(eq(reimbursements.userId, third.user.id)).all()).toEqual([]);
  });

  it.each([
    ['amount', Number.MAX_SAFE_INTEGER + 1], ['amount', 1.5], ['amount', 0], ['amount', -1], ['amount', '100'],
    ['purpose', 'shopping'], ['submittedOn', '2026-02-29'], ['paidOn', '2026-13-01'], ['paidOn', ''],
    ['version', 0], ['version', Number.MAX_SAFE_INTEGER + 1], ['title', ' '], ['note', null],
    ['createdAt', 'not-a-timestamp'], ['updatedAt', '2026-12-01'], ['userId', 'victim'], ['ledgerId', 'victim'], ['transactionId', 'victim'],
  ])('拒绝畸形报销备份字段 %s=%s，既有恢复数据也不落库', (field, value) => {
    const dump = source.ledger.exportAll();
    const before = target.ledger.exportAll();
    const rows = dump.data.reimbursements.map((row, index) => index === 0 ? { ...row, [field]: value } : row);
    const bad = { ...dump, data: { ...dump.data, reimbursements: rows } };
    expect(() => target.ledger.restoreAll(bad)).toThrow(RuleError);
    expect(target.ledger.normalizeExport(target.ledger.exportAll())).toEqual(target.ledger.normalizeExport(before));
  });

  it.each([null, {}, 'not-an-array', [null], [[]], [{}]])('新表字段不是合法的完整记录数组时拒绝：%j', value => {
    const dump = source.ledger.exportAll();
    expect(() => target.ledger.restoreAll({ ...dump, data: { ...dump.data, reimbursements: value } })).toThrow(RuleError);
    expect(targetRows()).toEqual([]);
  });

  it('重复 id 和缺少字段的记录拒绝，不能借数据库默认值补齐畸形备份', () => {
    const dump = source.ledger.exportAll();
    const first = dump.data.reimbursements[0];
    expect(() => target.ledger.restoreAll({ ...dump, data: { ...dump.data, reimbursements: [first, first] } })).toThrow(RuleError);
    for (const key of ['id', 'title', 'purpose', 'amount', 'submittedOn', 'note', 'paidOn', 'version', 'createdAt', 'updatedAt']) {
      const row = { ...first };
      delete row[key];
      expect(() => target.ledger.restoreAll({ ...dump, data: { ...dump.data, reimbursements: [row] } })).toThrow(RuleError);
    }
    expect(targetRows()).toEqual([]);
  });

  it.each(['true', 1, null, {}])('备份开关必须是真布尔值：%j', value => {
    const dump = source.ledger.exportAll();
    expect(() => target.ledger.restoreAll({ ...dump, settings: { ...dump.settings, reimbursementsEnabled: value } })).toThrow(RuleError);
    expect(targetRows()).toEqual([]);
    expect(getSettings(target.db, target.user.id).reimbursementsEnabled).toBe(false);
  });

  it('后续设置或通知校验失败时，报销、个人来源、分类与设置一同回滚', () => {
    source.ledger.addAccount({ name: '个人现金', type: 'cash', currency: 'CNY' });
    const dump = source.ledger.exportAll();
    updateSettings(target.db, target.user.id, { theme: 'dark', timezone: 'America/Los_Angeles' });
    const before = target.ledger.exportAll();
    for (const bad of [
      { ...dump, settings: { ...dump.settings, timezone: 'Mars/Base' } },
      { ...dump, notify: [{ type: 'unknown-channel' }] },
    ]) {
      expect(() => target.ledger.restoreAll(bad)).toThrow(RuleError);
      expect(targetRows()).toEqual([]);
      expect(target.ledger.normalizeExport(target.ledger.exportAll())).toEqual(target.ledger.normalizeExport(before));
    }
  });

  it.each([null, undefined, false, 123, 'not-an-object', []])('恢复入口拒绝非对象备份：%j', dump => {
    expect(() => target.ledger.restoreAll(dump)).toThrow(RuleError);
    expect(targetRows()).toEqual([]);
  });

  it.each([null, false, 123, 'not-an-object', []])('恢复入口拒绝非法 data 与显式 settings：%j', value => {
    const dump = source.ledger.exportAll();
    const before = target.ledger.exportAll();
    expect(() => target.ledger.restoreAll({ ...dump, data: value })).toThrow(RuleError);
    expect(() => target.ledger.restoreAll({ ...dump, settings: value })).toThrow(RuleError);
    expect(target.ledger.normalizeExport(target.ledger.exportAll())).toEqual(target.ledger.normalizeExport(before));
  });

  it('仍拒绝原有个人数据的非法引用、金额和日期，不因新表接入而放宽', () => {
    source.ledger.addAccount({ name: '个人现金', type: 'cash', currency: 'CNY' });
    const dump = source.ledger.exportAll();
    const rows = [{ id: 'tx', kind: 'expense', amount: 100, currency: 'CNY', date: '2026-12-01', accountId: 'outside-backup', source: 'manual' }];
    expect(() => target.ledger.restoreAll({ ...dump, data: { ...dump.data, transactions: rows } })).toThrow(RuleError);
    for (const changes of [{ amount: Number.MAX_SAFE_INTEGER + 1 }, { date: '2026-02-29' }]) {
      expect(() => target.ledger.restoreAll({ ...dump, data: { ...dump.data, transactions: [{ ...rows[0], accountId: dump.data.accounts[0].id, ...changes }] } })).toThrow(RuleError);
    }
    expect(targetRows()).toEqual([]);
    expect(target.ledger.listAccounts()).toEqual([]);
  });
});
