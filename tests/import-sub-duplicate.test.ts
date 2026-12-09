// 工单 04：导入时识别与订阅记账的疑似重复，以及「用导入的这条替换」（账本服务 + 可推进的时钟）
import { describe, expect, it } from 'vitest';
import { RuleError } from '../server/services/errors.ts';
import type { StandardRow } from '../server/domain/types.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

function ruleOf(fn: () => unknown): { message: string; field?: string } {
  try {
    fn();
  } catch (e) {
    if (e instanceof RuleError) return { message: e.message, field: e.field };
    throw e;
  }
  throw new Error('expected a RuleError');
}
let seq = 0;
function row(o: Partial<StandardRow> & { amount: number; time: string }): StandardRow {
  seq += 1;
  return { line: seq, direction: '支出', counterparty: '苹果', goods: '', payMethod: '花呗', status: '交易成功', platformTxId: `SUB${seq}`, merchantOrderId: `MO${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, ...o };
}
/** 招行信用卡上的月付订阅，扣费日 12 月 10 日；支付宝「花呗」对应招行信用卡、「余额」对应支付宝余额；商户「苹果」已归到数码分类 */
function setup(sub: Partial<Parameters<TestEnv['ledger']['addSubscription']>[0]> = {}, today = '2026-12-10') {
  const env = createTestEnv(today);
  const L = env.ledger;
  const card = L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123' }).data!.id;
  const alipay = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY' }).data!.id;
  L.mapPayMethod('alipay', '花呗', card);
  L.mapPayMethod('alipay', '余额', alipay);
  const cat = L.categoryIdByKey('digital-cloud')!;
  L.addMerchant({ name: '苹果', categoryId: cat });
  const s = L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: card, startDate: '2026-12-10', cycle: { unit: 'month', every: 1 }, remindDays: 3, categoryId: cat, ...sub }).data!;
  const period = (due = '2026-12-10') => L.subscriptionPeriodViews(s.id).find((p) => p.due === due)!;
  const subTxs = () => L.listTransactions({}).filter((x) => x.source === 'subscription-auto' || x.source === 'subscription-paid');
  const importRows = (...rows: StandardRow[]) => L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
  const drafts = () => L.listDrafts('all').filter((d) => d.kind === 'transaction');
  const draftOn = (date: string, amount?: number) => drafts().find((d) => d.payload.date === date && (amount == null || d.payload.amount === amount));
  return { env, L, card, alipay, cat, s, period, subTxs, importRows, drafts, draftOn };
}

describe('导入时认出订阅记的那笔', () => {
  it('自动记账的那笔：同一来源、日期相差 3 天以内、金额相等，标疑似重复并指向那笔订阅交易', () => {
    const { L, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    const [auto] = subTxs();
    expect(auto).toMatchObject({ source: 'subscription-auto', date: '2026-12-10', amount: 2100 });
    importRows(row({ amount: 2100, time: '2026-12-13 08:00:00' }), row({ amount: 2100, time: '2026-12-07 08:00:00' }));
    for (const date of ['2026-12-13', '2026-12-07']) {
      const d = draftOn(date);
      expect(d).toBeDefined();
      expect(d!.flags.suspectedDuplicateOf).toBe(auto.id);
      expect(d!.duplicateOf).toMatchObject({ id: auto.id, sourceLabel: '订阅自动记账', canReplace: true });
      expect(d!.blockers.find((b) => b.code === 'suspectedDuplicate')?.message).toBe('疑似重复：先选「用导入的这条替换」「两条都保留」或「丢弃这条」');
    }
  });
  it('日期相差 4 天不算', () => {
    const { L, importRows, draftOn } = setup();
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-14 08:00:00' }), row({ amount: 2100, time: '2026-12-06 08:00:00' }));
    expect(draftOn('2026-12-14')).toBeDefined();
    expect(draftOn('2026-12-14')!.flags.suspectedDuplicateOf).toBeUndefined();
    expect(draftOn('2026-12-06')!.flags.suspectedDuplicateOf).toBeUndefined();
  });
  it('人民币订阅金额差一分也不算', () => {
    const { L, importRows, draftOn } = setup();
    L.runDaily();
    importRows(row({ amount: 2101, time: '2026-12-10 08:00:00' }));
    expect(draftOn('2026-12-10')).toBeDefined();
    expect(draftOn('2026-12-10')!.flags.suspectedDuplicateOf).toBeUndefined();
  });
  it('不同扣费来源不算', () => {
    const { L, importRows, draftOn } = setup();
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-10 08:00:00', payMethod: '余额' }));
    expect(draftOn('2026-12-10')).toBeDefined();
    expect(draftOn('2026-12-10')!.flags.suspectedDuplicateOf).toBeUndefined();
  });
  it('标记已支付记的那笔同样认得', () => {
    const { L, period, subTxs, importRows, draftOn } = setup({ autoPost: false });
    L.runDaily();
    L.markPeriodPaid(period().id);
    const [paid] = subTxs();
    expect(paid.source).toBe('subscription-paid');
    importRows(row({ amount: 2100, time: '2026-12-11 08:00:00' }));
    expect(draftOn('2026-12-11')!.flags.suspectedDuplicateOf).toBe(paid.id);
    expect(draftOn('2026-12-11')!.duplicateOf).toMatchObject({ sourceLabel: '订阅已支付', canReplace: true });
  });
  it('导入时付款方式还没对应，之后对应到同一来源：重新认出疑似重复', () => {
    const { L, card, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-11 08:00:00', payMethod: '招行信用卡(0123)' }));
    expect(draftOn('2026-12-11')!.flags.suspectedDuplicateOf).toBeUndefined();
    L.mapPayMethod('alipay', '招行信用卡(0123)', card);
    expect(draftOn('2026-12-11')!.flags.suspectedDuplicateOf).toBe(subTxs()[0].id);
    expect(draftOn('2026-12-11')!.duplicateOf).toMatchObject({ canReplace: true });
  });
  it('订阅那笔在导入后被撤销：不再提供替换，提示也不再提「用导入的这条替换」', () => {
    const { L, period, importRows, draftOn } = setup({ autoPost: false });
    L.runDaily();
    L.markPeriodPaid(period().id);
    importRows(row({ amount: 2100, time: '2026-12-10 20:00:00' }));
    L.unmarkPeriodPaid(period().id);
    const d = draftOn('2026-12-10')!;
    expect(d.duplicateOf?.canReplace ?? false).toBe(false);
    expect(d.blockers.find((b) => b.code === 'suspectedDuplicate')?.message).toBe('疑似重复：先选「两条都保留」或「丢弃这条」');
  });
  it('还没记账的期不拿来对：同额同日的导入支出不标疑似重复', () => {
    const { L, period, importRows, draftOn } = setup({ autoPost: false });
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-10 08:00:00' }));
    expect(draftOn('2026-12-10')).toBeDefined();
    expect(draftOn('2026-12-10')!.flags.suspectedDuplicateOf).toBeUndefined();
    expect(period()).toMatchObject({ status: 'due', label: '今天扣费' });
  });
  it('外币订阅：金额相差 5% 以内算，超过不算', () => {
    const { env, L, subTxs, importRows, draftOn } = setup({ currency: 'USD', amount: 2000 });
    env.setRate('USD', '2026-12-10', 7.2);
    L.runDaily();
    const [auto] = subTxs();
    expect(auto).toMatchObject({ amount: 14400, currency: 'CNY', originalAmount: 2000, originalCurrency: 'USD' });
    importRows(
      row({ amount: 15120, time: '2026-12-10 08:00:00' }), row({ amount: 15121, time: '2026-12-10 08:00:00' }),
      row({ amount: 13680, time: '2026-12-11 08:00:00' }), row({ amount: 13679, time: '2026-12-11 08:00:00' }),
    );
    expect(draftOn('2026-12-10', 15120)!.flags.suspectedDuplicateOf).toBe(auto.id);
    expect(draftOn('2026-12-11', 13680)!.flags.suspectedDuplicateOf).toBe(auto.id);
    expect(draftOn('2026-12-10', 15121)).toBeDefined();
    expect(draftOn('2026-12-10', 15121)!.flags.suspectedDuplicateOf).toBeUndefined();
    expect(draftOn('2026-12-11', 13679)!.flags.suspectedDuplicateOf).toBeUndefined();
  });
});

describe('用导入的这条替换', () => {
  it('确认导入的这条、删掉订阅记的那笔，这一期仍是已记账并关联新交易', () => {
    const { L, period, subTxs, importRows, draftOn, drafts } = setup();
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-11 08:30:00', platformTxId: 'ALI-1' }));
    const d = draftOn('2026-12-11')!;
    const r = L.resolveDuplicate(d.id, 'replace');
    expect(r).toMatchObject({ ok: true, message: '已用导入的这条替换订阅记的那笔，已入账：苹果 −¥21.00' });
    expect(subTxs()).toEqual([]);
    const txs = L.listTransactions({});
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ date: '2026-12-11', amount: 2100, source: 'alipay', platformTxId: 'ALI-1', merchantName: '苹果' });
    expect(period()).toMatchObject({ status: 'paid', label: '已记账', matchedTxId: txs[0].id });
    expect(drafts()).toEqual([]);
    // 之后的每日处理不会把这一期再记一笔，也不会转为已跳过
    L.runDaily();
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: txs[0].id });
    expect(L.listTransactions({})).toHaveLength(1);
  });
  it('替换掉标记已支付那笔后，这一期不能再撤销已支付', () => {
    const { L, period, importRows, draftOn } = setup({ autoPost: false });
    L.runDaily();
    L.markPeriodPaid(period().id);
    importRows(row({ amount: 2100, time: '2026-12-10 20:00:00' }));
    expect(L.resolveDuplicate(draftOn('2026-12-10')!.id, 'replace').ok).toBe(true);
    expect(period()).toMatchObject({ status: 'paid', label: '已记账', canUndoPaid: false });
  });
  it('疑似重复指向的不是订阅交易：拒绝，草稿留在待处理', () => {
    const { L, card, cat, importRows, draftOn } = setup({ startDate: '2027-01-20' });
    L.addTransaction({ kind: 'expense', amount: 3300, date: '2026-12-10', accountId: card, merchantName: '午饭', categoryId: cat });
    importRows(row({ amount: 3300, time: '2026-12-10 12:00:00', counterparty: '午饭' }));
    const d = draftOn('2026-12-10')!;
    expect(d.flags.suspectedDuplicateOf).toBeDefined();
    expect(d.duplicateOf).toMatchObject({ canReplace: false });
    expect(ruleOf(() => L.resolveDuplicate(d.id, 'replace')).message).toBe('只有与订阅记的那笔疑似重复时，才能用导入的这条替换');
    expect(draftOn('2026-12-10')).toBeDefined();
    expect(L.listTransactions({})).toHaveLength(1);
  });
  it('没有疑似重复的草稿：拒绝', () => {
    const { L, importRows, draftOn } = setup({ startDate: '2027-01-20' });
    importRows(row({ amount: 999, time: '2026-12-10 12:00:00' }));
    expect(ruleOf(() => L.resolveDuplicate(draftOn('2026-12-10')!.id, 'replace')).message).toBe('这条草稿没有疑似重复');
  });
  it('草稿还有别的问题（分类没定）：拒绝并说明，订阅那笔与这一期都不变', () => {
    const { L, period, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    const [auto] = subTxs();
    importRows(row({ amount: 2100, time: '2026-12-10 09:00:00', counterparty: '没见过的商户' }));
    const d = draftOn('2026-12-10')!;
    expect(d.flags.suspectedDuplicateOf).toBe(auto.id);
    expect(ruleOf(() => L.resolveDuplicate(d.id, 'replace')).message).toBe(d.blockers.find((b) => b.code === 'unknownMerchant')!.message);
    expect(subTxs().map((x) => x.id)).toEqual([auto.id]);
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: auto.id });
    expect(draftOn('2026-12-10')!.blockers.map((b) => b.code)).toContain('suspectedDuplicate');
  });
  it('替换时带上行内选的分类：没见过的商户也能替换，新交易用选的分类', () => {
    const { L, cat, period, importRows, draftOn } = setup();
    L.runDaily();
    importRows(row({ amount: 2100, time: '2026-12-10 09:00:00', counterparty: '没见过的商户' }));
    expect(L.resolveDuplicate(draftOn('2026-12-10')!.id, 'replace', { categoryId: cat }).message).toBe('已用导入的这条替换订阅记的那笔，已入账：没见过的商户 −¥21.00，已新建商户「没见过的商户」');
    const [tx] = L.listTransactions({});
    expect(tx).toMatchObject({ merchantName: '没见过的商户', categoryId: cat, source: 'alipay' });
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: tx.id });
  });
});

describe('替换后撤销那次导入：这一期回到未付', () => {
  it('关掉自动记账的：回到今天扣费，可以再标记已支付', () => {
    const { L, period, importRows, draftOn } = setup({ autoPost: false });
    L.runDaily();
    L.markPeriodPaid(period().id);
    const res = importRows(row({ amount: 2100, time: '2026-12-10 20:00:00' }));
    L.resolveDuplicate(draftOn('2026-12-10')!.id, 'replace');
    L.undoBatch(res.data.batchId);
    expect(L.listTransactions({})).toEqual([]);
    expect(period()).toMatchObject({ status: 'due', matchedTxId: null, canMarkPaid: true });
  });
  it('打开自动记账的：按自动记账规则重新记一笔', () => {
    const { L, period, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    const res = importRows(row({ amount: 2100, time: '2026-12-11 08:00:00' }));
    L.resolveDuplicate(draftOn('2026-12-11')!.id, 'replace');
    L.undoBatch(res.data.batchId);
    const [auto] = subTxs();
    expect(auto).toMatchObject({ source: 'subscription-auto', date: '2026-12-10', amount: 2100 });
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: auto.id });
  });
});

describe('与订阅交易的疑似重复：两条都保留、丢弃这条照旧', () => {
  it('两条都保留后可以确认，订阅那笔与这一期不变', () => {
    const { L, period, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    const [auto] = subTxs();
    importRows(row({ amount: 2100, time: '2026-12-10 09:00:00' }));
    const d = draftOn('2026-12-10')!;
    expect(L.resolveDuplicate(d.id, 'keep').message).toBe('已标记两条都保留：苹果 ¥21.00');
    expect(L.confirmDraft(d.id).ok).toBe(true);
    expect(L.listTransactions({})).toHaveLength(2);
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: auto.id });
  });
  it('丢弃这条：草稿丢弃，订阅那笔不变', () => {
    const { L, period, subTxs, importRows, draftOn } = setup();
    L.runDaily();
    const [auto] = subTxs();
    importRows(row({ amount: 2100, time: '2026-12-10 09:00:00' }));
    expect(L.resolveDuplicate(draftOn('2026-12-10')!.id, 'discard').message).toBe('已丢弃重复的一条：苹果 ¥21.00');
    expect(draftOn('2026-12-10')).toBeUndefined();
    expect(subTxs().map((x) => x.id)).toEqual([auto.id]);
    expect(period()).toMatchObject({ status: 'paid', matchedTxId: auto.id });
  });
});
