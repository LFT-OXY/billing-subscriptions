// 工单 03：订阅列表的下次扣费含已到期未付的期并按扣费排序；总览「即将扣费」已到期未付的期排最前（账本服务 + 可推进的时钟）
import { describe, expect, it } from 'vitest';
import { createTestEnv } from './fixtures/env.ts';

/** 今天 12 月 15 日；都关掉自动记账、提前 3 天提醒。创建顺序故意与期望顺序不同 */
function setup() {
  const env = createTestEnv('2026-12-15');
  const L = env.ledger;
  const card = L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY' }).data!.id;
  const add = (name: string, startDate: string, amount: number) =>
    L.addSubscription({ name, amount, currency: 'CNY', accountId: card, startDate, cycle: { unit: 'month', every: 1 }, autoPost: false, remindDays: 3 }).data!;
  const a = add('A 下月扣', '2027-01-05', 100);
  const g = add('G 已退订有遗留', '2026-12-01', 200);
  const c = add('C 20 号先建', '2026-12-20', 300);
  const b = add('B 10 号已到期', '2026-12-10', 400);
  const h = add('H 已退订无期', '2027-01-01', 500);
  const d = add('D 20 号后建', '2026-12-20', 600);
  const e = add('E 8 号已到期', '2026-12-08', 700);
  L.runDaily();
  L.setSubscriptionStatus(g.id, 'cancelled');
  L.setSubscriptionStatus(h.id, 'cancelled');
  return { env, L, a, b, c, d, e, g, h };
}

describe('订阅图标的分类匹配数据', () => {
  it('列表、详情、总览期与统计均提供分类路径，原始空图标仍保留自动模式', () => {
    const { L, b } = setup();
    const categoryId = L.addCategory({ name: '健身', kind: 'expense' }).data!.id;
    L.updateSubscription(b.id, { categoryId }, b.version);
    expect(L.listSubscriptions().find(x => x.id === b.id)).toMatchObject({ categoryName: '健身', icon: '' });
    expect(L.subscriptionDetail(b.id)).toMatchObject({ categoryName: '健身', icon: '' });
    expect(L.upcoming().find(x => x.subscriptionId === b.id)).toMatchObject({ categoryName: '健身', icon: '' });
    expect(L.subscriptionCostReport().items.find(x => x.id === b.id)).toMatchObject({ categoryName: '健身', icon: '' });
  });
});

describe('订阅列表的下次扣费与顺序', () => {
  it('下次扣费是最早一个待扣期，扣费日已过的也算，并带可标记已支付', () => {
    const { L, b } = setup();
    expect(L.listSubscriptions().find((x) => x.id === b.id)!.next).toMatchObject({ due: '2026-12-10', status: 'expired', label: '已到期', canMarkPaid: true });
  });
  it('已到期未付的在前（扣费日升序），其余按下次扣费日升序，同日按创建时间，无下次扣费的在后按创建时间', () => {
    const { L } = setup();
    const list = L.listSubscriptions({ includeCancelled: true });
    expect(list.map((x) => x.name)).toEqual(['E 8 号已到期', 'B 10 号已到期', 'C 20 号先建', 'D 20 号后建', 'A 下月扣', 'G 已退订有遗留', 'H 已退订无期']);
    expect(list.map((x) => x.next?.due ?? null)).toEqual(['2026-12-08', '2026-12-10', '2026-12-20', '2026-12-20', '2027-01-05', null, null]);
  });
  it('标记已支付后，那一期不再是下次扣费，订阅按下一期重新排', () => {
    const { L, e } = setup();
    L.markPeriodPaid(L.listSubscriptions().find((x) => x.id === e.id)!.next!.id);
    const list = L.listSubscriptions();
    expect(list.map((x) => x.name)).toEqual(['B 10 号已到期', 'C 20 号先建', 'D 20 号后建', 'A 下月扣', 'E 8 号已到期']);
    expect(list.find((x) => x.id === e.id)!.next).toMatchObject({ due: '2027-01-08', canMarkPaid: false });
  });
});

describe('总览「即将扣费」', () => {
  it('已到期未付的期排最前（扣费日升序），其后按扣费日升序；已退订留下的期不列', () => {
    const { L } = setup();
    const up = L.upcoming(30);
    expect(up.map((v) => [v.name, v.due])).toEqual([
      ['E 8 号已到期', '2026-12-08'], ['B 10 号已到期', '2026-12-10'],
      ['C 20 号先建', '2026-12-20'], ['D 20 号后建', '2026-12-20'], ['A 下月扣', '2027-01-05'], ['E 8 号已到期', '2027-01-08'], ['B 10 号已到期', '2027-01-10'],
    ]);
    expect(up[0]).toMatchObject({ status: 'expired', label: '已到期', canMarkPaid: true });
  });
  it('合计只算今天及以后的期', () => {
    const { L } = setup();
    expect(L.upcomingTotal(30)).toBe(300 + 600 + 100 + 700 + 400);
  });
  it('标记已支付后那一期从即将扣费里消失', () => {
    const { L } = setup();
    L.markPeriodPaid(L.upcoming(30)[0].id);
    expect(L.upcoming(30).map((v) => v.due).slice(0, 2)).toEqual(['2026-12-10', '2026-12-20']);
  });
});
