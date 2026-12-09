// 工单 01：期的「标记已支付」与撤销（账本服务 + 可推进的时钟）
import { describe, expect, it } from 'vitest';
import { RuleError } from '../server/services/errors.ts';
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
function accounts(env: TestEnv) {
  const L = env.ledger;
  return {
    card: L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123' }).data!.id,
    usd: L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD' }).data!.id,
  };
}
/** 关掉自动记账、提前 3 天提醒的月付订阅 */
function setup(today: string, sub: Partial<Parameters<TestEnv['ledger']['addSubscription']>[0]> = {}) {
  const env = createTestEnv(today);
  const a = accounts(env);
  const L = env.ledger;
  const cat = L.categoryIdByKey('digital-cloud')!;
  const s = L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-10', cycle: { unit: 'month', every: 1 }, autoPost: false, remindDays: 3, categoryId: cat, ...sub }).data!;
  const period = (due: string) => L.subscriptionPeriodViews(s.id).find((p) => p.due === due)!;
  const subTx = () => L.listTransactions({}).filter((x) => x.source === 'subscription-paid');
  return { env, L, a, s, cat, period, subTx };
}

describe('可以标记已支付的期', () => {
  it('进入提醒范围的待扣期与已到期的期可以，更远的期不可以', () => {
    const { env, L, period } = setup('2026-12-05');
    L.runDaily();
    expect(period('2026-12-10').canMarkPaid).toBe(false); // 还有 5 天，提醒范围 3 天
    env.clock.set('2026-12-07');
    L.runDaily();
    expect(period('2026-12-10').canMarkPaid).toBe(true); // 3 天后扣费，进入提醒范围
    expect(period('2027-01-10').canMarkPaid).toBe(false);
    env.clock.set('2026-12-20');
    L.runDaily();
    expect(period('2026-12-10')).toMatchObject({ status: 'expired', canMarkPaid: true });
  });
  it('已跳过的期不可以', () => {
    const { L, period } = setup('2026-12-12');
    L.runDaily();
    L.skipPeriod(period('2026-12-10').id);
    expect(period('2026-12-10')).toMatchObject({ status: 'skipped', canMarkPaid: false });
  });
  it('免费试用的期不可以', () => {
    const { L, period } = setup('2026-12-09', { trialEnd: '2026-12-20', trialAmount: 0 });
    L.runDaily();
    expect(period('2026-12-10')).toMatchObject({ status: 'trial', canMarkPaid: false });
    expect(ruleOf(() => L.markPeriodPaid(period('2026-12-10').id)).message).toBe('这一期现在不能标记已支付：只有已到期、或进入提醒范围还没记账的一期可以');
  });
  it('订阅列表的下次扣费也带上可不可以标记', () => {
    const { L, s } = setup('2026-12-08');
    L.runDaily();
    expect(L.listSubscriptions().find((x) => x.id === s.id)!.next).toMatchObject({ due: '2026-12-10', canMarkPaid: true });
  });
});

describe('标记已支付', () => {
  it('扣费日前标记：记今天一笔支出（来源、分类、名称取订阅），这一期变为已记账、不能再标记，算进订阅支出', () => {
    const { L, a, s, cat, period, subTx } = setup('2026-12-08');
    L.runDaily();
    const r = L.markPeriodPaid(period('2026-12-10').id);
    expect(r).toMatchObject({ ok: true, message: '已标记 iCloud 12月10日 这一期已支付' });
    const [tx] = subTx();
    expect(subTx()).toHaveLength(1);
    expect(tx).toMatchObject({ kind: 'expense', date: '2026-12-08', amount: 2100, currency: 'CNY', accountId: a.card, categoryId: cat, merchantName: 'iCloud', note: '订阅标记已支付', sourceLabel: '订阅已支付', subscriptionId: s.id });
    expect(period('2026-12-10')).toMatchObject({ status: 'paid', label: '已记账', matchedTxId: tx.id, canMarkPaid: false, canUndoPaid: true });
    expect(L.monthSummary('2026-12').subscription).toBe(2100);
  });
  it('已到期才标记：记在扣费日', () => {
    const { L, period, subTx } = setup('2026-12-15');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    expect(subTx().map((x) => x.date)).toEqual(['2026-12-10']);
  });
  it('外币订阅按记账那天的汇率换成扣费来源的币种，保留原币金额', () => {
    const { env, L, a, period, subTx } = setup('2026-12-15', { currency: 'USD', amount: 2000 });
    env.setRate('USD', '2026-12-10', 7.2);
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    expect(subTx()[0]).toMatchObject({ date: '2026-12-10', amount: 14400, currency: 'CNY', accountId: a.card, originalAmount: 2000, originalCurrency: 'USD' });
  });
  it('外币订阅扣费日前标记：按今天（记账那天）的汇率，不用扣费日的', () => {
    const { env, L, period, subTx } = setup('2026-12-08', { currency: 'USD', amount: 2000 });
    env.setRate('USD', '2026-12-08', 7.0);
    env.setRate('USD', '2026-12-10', 7.2);
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    expect(subTx()[0]).toMatchObject({ date: '2026-12-08', amount: 14000, originalAmount: 2000, originalCurrency: 'USD' });
  });
  it('缺当天汇率：拒绝并说明缺哪种币的汇率，这一期不变、不记账', () => {
    const { L, period, subTx } = setup('2026-12-15', { currency: 'USD', amount: 2000 });
    L.runDaily();
    expect(ruleOf(() => L.markPeriodPaid(period('2026-12-10').id)).message).toBe('还没有美元汇率，没法记这一期：先在设置里手动填一个美元汇率，或等汇率拉取成功后再标记已支付');
    expect(period('2026-12-10')).toMatchObject({ status: 'expired', canMarkPaid: true });
    expect(subTx()).toEqual([]);
  });
  it('扣费来源已归档：拒绝，这一期不变', () => {
    const { L, a, period, subTx } = setup('2026-12-15');
    L.runDaily();
    expect(L.archiveAccount(a.card).ok).toBe(true);
    expect(ruleOf(() => L.markPeriodPaid(period('2026-12-10').id)).message).toBe('扣费来源「招行信用卡」已归档，没法记这一期：先在订阅里换一个扣费来源');
    expect(period('2026-12-10').status).toBe('expired');
    expect(subTx()).toEqual([]);
  });
  it('不在可标记范围的期：拒绝，不记账', () => {
    const { L, period, subTx } = setup('2026-12-05');
    L.runDaily();
    expect(ruleOf(() => L.markPeriodPaid(period('2026-12-10').id)).message).toBe('这一期现在不能标记已支付：只有已到期、或进入提醒范围还没记账的一期可以');
    expect(subTx()).toEqual([]);
  });
});

describe('撤销已支付', () => {
  it('关掉自动记账的订阅：删掉那一笔，这一期回到未付（过了扣费日显示已到期），可以再标记', () => {
    const { L, period, subTx } = setup('2026-12-15');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    expect(L.unmarkPeriodPaid(period('2026-12-10').id)).toMatchObject({ ok: true, message: '已撤销 iCloud 12月10日 这一期的已支付' });
    expect(subTx()).toEqual([]);
    expect(period('2026-12-10')).toMatchObject({ status: 'expired', matchedTxId: null, canMarkPaid: true, canUndoPaid: false });
  });
  it('扣费日前撤销：回到待扣', () => {
    const { L, period } = setup('2026-12-08');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    L.unmarkPeriodPaid(period('2026-12-10').id);
    expect(period('2026-12-10')).toMatchObject({ status: 'upcoming', state: 'scheduled' });
  });
  it('打开自动记账的订阅：扣费日前撤销回到待扣，到期照常自动记一笔', () => {
    const { env, L, period } = setup('2026-12-08', { autoPost: true });
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    L.unmarkPeriodPaid(period('2026-12-10').id);
    expect(period('2026-12-10').state).toBe('scheduled');
    env.clock.set('2026-12-10');
    L.runDaily();
    expect(L.listTransactions({}).map((x) => [x.date, x.source])).toEqual([['2026-12-10', 'subscription-auto']]);
  });
  it('打开自动记账的订阅：扣费日已过才撤销，这一期变为已跳过，不会被立刻自动再记', () => {
    const { env, L, period } = setup('2026-12-08', { autoPost: true });
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    env.clock.set('2026-12-12');
    L.runDaily();
    L.unmarkPeriodPaid(period('2026-12-10').id);
    L.runDaily();
    expect(period('2026-12-10')).toMatchObject({ status: 'skipped', matchedTxId: null });
    expect(L.listTransactions({})).toEqual([]);
  });
  it('只能撤销标记已支付记的期：自动记账的期与待扣的期都拒绝', () => {
    const { env, L, period } = setup('2026-12-09', { autoPost: true });
    L.runDaily();
    expect(period('2026-12-10').canUndoPaid).toBe(false);
    expect(ruleOf(() => L.unmarkPeriodPaid(period('2026-12-10').id)).message).toBe('只有标记已支付记的一期可以撤销');
    env.clock.set('2026-12-10');
    L.runDaily();
    expect(period('2026-12-10')).toMatchObject({ status: 'paid', canUndoPaid: false });
    expect(ruleOf(() => L.unmarkPeriodPaid(period('2026-12-10').id)).message).toBe('只有标记已支付记的一期可以撤销');
  });
});

describe('在交易里处理标记已支付记的那一笔', () => {
  it('直接删除那一笔：这一期变为已跳过', () => {
    const { L, period, subTx } = setup('2026-12-15');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    const tx = subTx()[0];
    expect(L.deleteTransaction(tx.id, tx.version).ok).toBe(true);
    expect(period('2026-12-10')).toMatchObject({ status: 'skipped', matchedTxId: null });
  });
  it('「撤销自动记账」不用于这一笔', () => {
    const { L, period, subTx } = setup('2026-12-15');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    expect(ruleOf(() => L.undoAutoPost(subTx()[0].id)).message).toBe('这笔交易不是订阅自动记账');
    expect(period('2026-12-10').status).toBe('paid');
  });
  it('导出后恢复到空账本：那一笔与这一期的已记账都还在', () => {
    const { L, period } = setup('2026-12-15');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    const target = createTestEnv('2026-12-15').ledger;
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    const [tx] = target.listTransactions({});
    expect(tx).toMatchObject({ source: 'subscription-paid', date: '2026-12-10', amount: 2100 });
    const sub = target.listSubscriptions()[0];
    expect(target.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-10')).toMatchObject({ status: 'paid', matchedTxId: tx.id, canUndoPaid: true });
  });
});
