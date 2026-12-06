// 订阅成本折算（工单 12-06-billing-p2-reports #04）。期望值按 PRD「实现决策」的公式手算。
import { describe, expect, it } from 'vitest';
import { subscriptionCosts, type CostSub } from './sub-cost.ts';

const TODAY = '2026-12-06';
const sub = (o: Partial<CostSub> & Pick<CostSub, 'id' | 'amount'>): CostSub => ({
  name: o.id, icon: '', currency: 'CNY', cycle: { unit: 'month', every: 1 }, startDate: '2026-01-05', status: 'active', trialEnd: null, endsOn: null, ...o,
});
const costOf = (s: CostSub, rates = {}) => subscriptionCosts([s], rates, TODAY).items[0];

describe('订阅成本：各周期折算成月均、年均（整数分）', () => {
  it('按月：月 = 金额 ÷ 间隔；年均 = 月均 × 12', () => {
    expect(costOf(sub({ id: 'rent', amount: 350000 }))).toMatchObject({ monthlyCNY: 350000, yearlyCNY: 4200000 });
    expect(costOf(sub({ id: 'q', amount: 9000, cycle: { unit: 'month', every: 3 } }))).toMatchObject({ monthlyCNY: 3000, yearlyCNY: 36000 });
  });
  it('按年：月 = 金额 ÷（12 × 间隔）', () => {
    expect(costOf(sub({ id: 'b', amount: 14900, cycle: { unit: 'year', every: 1 } }))).toMatchObject({ monthlyCNY: 1242, yearlyCNY: 14900 });
    expect(costOf(sub({ id: 'two', amount: 24000, cycle: { unit: 'year', every: 2 } }))).toMatchObject({ monthlyCNY: 1000, yearlyCNY: 12000 });
  });
  it('按周：月 = 金额 × 52 ÷ 12 ÷ 间隔', () => {
    expect(costOf(sub({ id: 'w', amount: 1000, cycle: { unit: 'week', every: 1 } }))).toMatchObject({ monthlyCNY: 4333, yearlyCNY: 52000 });
    expect(costOf(sub({ id: 'w2', amount: 1200, cycle: { unit: 'week', every: 2 } }))).toMatchObject({ monthlyCNY: 2600, yearlyCNY: 31200 });
  });
  it('按天：月 = 金额 × 365 ÷ 12 ÷ 间隔', () => {
    expect(costOf(sub({ id: 'd', amount: 100, cycle: { unit: 'day', every: 1 } }))).toMatchObject({ monthlyCNY: 3042, yearlyCNY: 36500 });
  });
  it('只在最终结果四舍五入一次：外币折算和年均都不用已取整的中间值', () => {
    // $1.01 × 7.13 = ¥7.2013（720.13 分）；月 720.13 × 52 ÷ 12 = 3120.56 → 3121；年 720.13 × 52 = 37446.76 → 37447
    const c = costOf(sub({ id: 'usd-w', amount: 101, currency: 'USD', cycle: { unit: 'week', every: 1 } }), { USD: { rate: 7.13, rateDate: '2026-12-05' } });
    expect(c).toMatchObject({ monthlyCNY: 3121, yearlyCNY: 37447 });
  });
});

describe('订阅成本：外币与汇率', () => {
  it('外币按最新汇率折算，并给出汇率日期', () => {
    const c = costOf(sub({ id: 'gpt', amount: 2000, currency: 'USD' }), { USD: { rate: 7.2, rateDate: '2026-12-05' } });
    expect(c).toMatchObject({ monthlyCNY: 14400, yearlyCNY: 172800, fxDate: '2026-12-05', missingRate: false });
    const jpy = costOf(sub({ id: 'ns', amount: 2400, currency: 'JPY' }), { JPY: { rate: 0.048, rateDate: '2026-12-04' } });
    expect(jpy).toMatchObject({ monthlyCNY: 11520, fxDate: '2026-12-04' });
  });
  it('人民币订阅没有汇率日期', () => {
    expect(costOf(sub({ id: 'cny', amount: 2100 }))).toMatchObject({ fxDate: null, missingRate: false });
  });
  it('从未取到汇率的订阅标「缺少汇率」，没有金额，不计入合计', () => {
    const r = subscriptionCosts([sub({ id: 'cny', amount: 2100 }), sub({ id: 'gpt', amount: 2000, currency: 'USD' })], { USD: null }, TODAY);
    expect(r.items.find((x) => x.id === 'gpt')).toMatchObject({ monthlyCNY: null, yearlyCNY: null, missingRate: true, fxDate: null });
    expect(r.totals).toEqual({ count: 1, monthlyCNY: 2100, yearlyCNY: 25200 });
  });
});

describe('订阅成本：哪些订阅计入', () => {
  it('试用中按转正价（订阅金额）计，并标试用中；试用已结束不标', () => {
    expect(costOf(sub({ id: 'music', amount: 1500, trialEnd: '2026-12-20' }))).toMatchObject({ monthlyCNY: 1500, trial: true });
    expect(costOf(sub({ id: 'music', amount: 1500, trialEnd: TODAY }))).toMatchObject({ trial: false });
  });
  it('不续费且到期日不早于今天的计入并带到期日；已到期、已退订的不计', () => {
    const r = subscriptionCosts([
      sub({ id: 'today', amount: 1000, status: 'no-renew', endsOn: TODAY }),
      sub({ id: 'later', amount: 2500, status: 'no-renew', endsOn: '2026-12-26' }),
      sub({ id: 'expired', amount: 3000, status: 'no-renew', endsOn: '2026-12-05' }),
      sub({ id: 'cancelled', amount: 4000, status: 'cancelled', endsOn: '2027-01-01' }),
      sub({ id: 'active', amount: 500 }),
    ], {}, TODAY);
    expect(r.items.map((x) => x.id).sort()).toEqual(['active', 'later', 'today']);
    expect(r.items.find((x) => x.id === 'later')?.endsOn).toBe('2026-12-26');
    expect(r.items.find((x) => x.id === 'active')?.endsOn).toBeNull();
    expect(r.totals).toEqual({ count: 3, monthlyCNY: 4000, yearlyCNY: 48000 });
  });
  it('按月均从高到低排，缺少汇率的排在最后', () => {
    const r = subscriptionCosts([
      sub({ id: 'small', amount: 500 }),
      sub({ id: 'usd', amount: 100, currency: 'USD' }),
      sub({ id: 'big', amount: 9000 }),
      sub({ id: 'yearly', amount: 24000, cycle: { unit: 'year', every: 1 } }),
    ], { USD: null }, TODAY);
    expect(r.items.map((x) => x.id)).toEqual(['big', 'yearly', 'small', 'usd']);
  });
  it('没有订阅时合计为 0', () => {
    expect(subscriptionCosts([], {}, TODAY)).toEqual({ items: [], totals: { count: 0, monthlyCNY: 0, yearlyCNY: 0 } });
  });
});
