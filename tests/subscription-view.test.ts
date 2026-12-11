import { describe, expect, it } from 'vitest';
import type { Category, Subscription } from '@/lib/types';
import { annualPeaks, bentoSubscriptions, calendarCells, clearSubFilters, cycleProgress, recentPeriods, defaultSubView, filterSubscriptions, forecastMonth, forecastYear, groupSubscriptions, hasSubFilters, moreFilterCount, readSubView, removeSubFilter, sortSubscriptions, subFilterTags, sourceLanes, subscriptionOverview, writeSubView } from '@/lib/subscription-view';

const today = '2026-12-28';
const state = (x: Partial<ReturnType<typeof defaultSubView>> = {}) => ({ ...defaultSubView('2026-12'), ...x });
const sub = (id: string, x: Partial<Subscription> = {}): Subscription => ({
  id, name: id, icon: '', amount: 1200, currency: 'CNY', accountId: 'card', accountName: 'Visa', cycle: { unit: 'month', every: 1 },
  startDate: '2026-01-31', trialEnd: null, trialAmount: 0, status: 'active', endsOn: null, categoryId: 'cloud', autoPost: false, remindDays: 3,
  note: '', version: 1, cycleLabel: '月付', priceLabel: '', monthlyCNY: 1200, yearlyCNY: 14400, next: null, statusLabel: '扣费中', ...x,
});
const due = (date: string, extra = {}) => ({ id: date, subscriptionId: 'a', name: 'a', icon: '', due: date, expected: 1200, currency: 'CNY' as const, expectedCNY: 1200, fxFallback: false, accountName: 'Visa', state: 'scheduled' as const, matchedTxId: null, status: 'upcoming' as const, label: '', tone: 'neutral' as const, canMarkPaid: false, canUndoPaid: false, ...extra });
const cats: Category[] = [{ id: 'cloud', name: '云服务', parentId: null, kind: 'expense', sort: 0, builtinKey: null, usage: { transactions: 0, subscriptions: 0, rules: 0 } }];
const a = sub('OpenAI', { next: due('2026-12-28', { canMarkPaid: true }), note: 'WORK' });
const b = sub('annual', { cycle: { unit: 'year', every: 1 }, currency: 'USD', accountId: 'bank', accountName: 'Bank', categoryId: null, monthlyCNY: 2400, yearlyCNY: 28800, next: due('2027-01-04') });
const cancelled = sub('old', { status: 'cancelled', monthlyCNY: 99999 });
const ids = (xs: Subscription[]) => xs.map(x => x.id);

describe('订阅筛选与联动口径', () => {
  it('搜索名称、备注、分类与来源，忽略大小写及首尾空格', () => {
    for (const search of ['openai', ' work ', '云服务', 'VISA']) expect(ids(filterSubscriptions([a, b], state({ search }), today, cats))).toEqual(['OpenAI']);
  });
  it('维度之间取交集、同维度取并集，默认排除已取消', () => {
    expect(ids(filterSubscriptions([a, b, cancelled], state(), today))).toEqual(['OpenAI', 'annual']);
    expect(ids(filterSubscriptions([a, b], state({ categories: ['cloud'], sources: ['bank', 'card'], cycles: ['month'], currencies: ['CNY', 'JPY'] }), today))).toEqual(['OpenAI']);
    expect(filterSubscriptions([a, b], state({ categories: ['cloud'], sources: ['bank'] }), today)).toEqual([]);
    expect(ids(filterSubscriptions([cancelled], state({ includeCancelled: true }), today))).toEqual(['old']);
  });
  it('7 天内包含今天与第 7 天，排除已到期和第 8 天', () => {
    const xs = ['2026-12-27', '2026-12-28', '2027-01-04', '2027-01-05'].map(d => sub(d, { startDate: d, cycle: { unit: 'year', every: 1 }, next: due(d) }));
    expect(ids(filterSubscriptions(xs, state({ smart: 'due7d' }), today))).toEqual(['2026-12-28', '2027-01-04']);
  });
  it('最早待扣期已到期，仍能筛出未来 7 天内还有扣费的日付订阅', () => {
    const daily = sub('daily', { startDate: '2026-12-01', cycle: { unit: 'day', every: 1 }, next: due('2026-12-27') });
    expect(ids(filterSubscriptions([daily], state({ smart: 'due7d' }), today))).toEqual(['daily']);
    expect(filterSubscriptions([{ ...daily, status: 'no-renew', endsOn: today }], state({ smart: 'due7d' }), today)).toEqual([]);
  });
  it('待标已付只用服务端资格；试用以结束日前为准；年付包括 12 月周期', () => {
    expect(ids(filterSubscriptions([a, b], state({ smart: 'payable' }), today))).toEqual(['OpenAI']);
    expect(ids(filterSubscriptions([sub('trial', { trialEnd: '2026-12-29' }), sub('ended', { trialEnd: today })], state({ smart: 'trial' }), today))).toEqual(['trial']);
    expect(ids(filterSubscriptions([a, b, sub('12m', { cycle: { unit: 'month', every: 12 } })], state({ smart: 'annual' }), today))).toEqual(['annual', '12m']);
    expect(ids(filterSubscriptions([a, sub('stop', { status: 'no-renew' })], state({ smart: 'no-renew' }), today))).toEqual(['stop']);
  });
  it('季付从月付中单列，周付与币种组合可用', () => {
    const quarter = sub('quarter', { cycle: { unit: 'month', every: 3 } });
    expect(ids(filterSubscriptions([a, quarter], state({ cycles: ['quarter'] }), today))).toEqual(['quarter']);
    expect(ids(filterSubscriptions([a, sub('week', { cycle: { unit: 'week', every: 2 }, currency: 'JPY' })], state({ cycles: ['week'], currencies: ['JPY'] }), today))).toEqual(['week']);
  });
  it('已取消可计条数但不计成本与分类占比，占全部非取消月均', () => {
    const result = subscriptionOverview([a, cancelled], [a, b, cancelled], true, cats);
    expect(result).toMatchObject({ count: 2, monthlyCNY: 1200, yearlyCNY: 14400, percentOfAll: 100 / 3 });
    expect(result.categories).toEqual([{ key: 'cloud', name: '云服务', monthlyCNY: 1200, percent: 100 }]);
    expect(subscriptionOverview([cancelled], [cancelled], true).percentOfAll).toBe(0);
    expect(subscriptionOverview([a], [a], false).percentOfAll).toBeNull();
  });
  it('筛选判断不把排序和视图切换视为过滤', () => {
    expect(hasSubFilters(state({ view: 'bento', sort: 'monthly' }))).toBe(false);
    expect(hasSubFilters(state({ includeCancelled: true }))).toBe(true);
    expect(hasSubFilters(state({ search: ' cloud ' }))).toBe(true);
  });
});

describe('排序、分组与 Bento', () => {
  it('下次扣费从近到远、无下次排后；成本降序与名称升序不改原数组', () => {
    const xs = [sub('z'), b, a];
    expect(ids(sortSubscriptions(xs, 'next'))).toEqual(['OpenAI', 'annual', 'z']);
    expect(ids(sortSubscriptions(xs, 'monthly'))).toEqual(['annual', 'z', 'OpenAI']);
    expect(ids(sortSubscriptions(xs, 'yearly'))).toEqual(['annual', 'z', 'OpenAI']);
    expect(ids(sortSubscriptions([sub('Beta'), sub('Alpha')], 'name'))).toEqual(['Alpha', 'Beta']);
    expect(ids(xs)).toEqual(['z', 'annual', 'OpenAI']);
  });
  it('四种分组小计排除取消项，未分类有明确标签', () => {
    for (const mode of ['status', 'category', 'source', 'cycle'] as const) {
      const groups = groupSubscriptions([a, b, cancelled], mode, cats);
      expect(groups.reduce((sum, g) => sum + g.items.length, 0)).toBe(3);
      expect(groups.reduce((sum, g) => sum + g.monthlyCNY, 0)).toBe(3600);
    }
    expect(groupSubscriptions([b], 'category', cats)[0]).toMatchObject({ key: '', label: '未分类', monthlyCNY: 2400 });
  });
  it('Bento 按成本排序，最多前两张非零大卡，取消项不占比', () => {
    const result = bentoSubscriptions([a, b, cancelled, sub('small', { monthlyCNY: 0 })]);
    expect(result.map(x => [x.subscription.id, x.columns, x.percent])).toEqual([['annual', 2, 200 / 3], ['OpenAI', 2, 100 / 3], ['old', 1, 0], ['small', 1, 0]]);
    expect(bentoSubscriptions([sub('free', { monthlyCNY: 0 })])[0]).toMatchObject({ columns: 1, percent: 0 });
  });
});

describe('扣费日历与全年节奏复用锚定日', () => {
  it('1 月 31 日月付，二月落月末，三月回到 31 日', () => {
    expect(forecastMonth([a], '2027-02').filter(d => d.items.length).map(d => [d.date, d.totalCNY])).toEqual([['2027-02-28', 1200]]);
    expect(forecastMonth([a], '2027-03').filter(d => d.items.length).map(d => d.date)).toEqual(['2027-03-31']);
    expect(forecastMonth([a], '2027-02')).toHaveLength(28);
  });
  it('不续费排除 endsOn 当天起、已取消排除，试用价格与正价分别推算', () => {
    const stop = sub('stop', { status: 'no-renew', endsOn: '2027-02-28' });
    const trial = sub('trial', { trialEnd: '2027-03-01', trialAmount: 100 });
    const days = forecastMonth([stop, trial, cancelled], '2027-02');
    expect(days.find(d => d.date === '2027-02-28')).toMatchObject({ totalCNY: 100, items: [{ subscription: { id: 'trial' }, amount: 100, trial: true }] });
    expect(forecastMonth([trial], '2027-03').find(d => d.items.length)?.totalCNY).toBe(1200);
  });
  it('跨年周付、闰年年付与全年 12 个月汇总，金额为人民币最小单位', () => {
    const weekly = sub('weekly', { startDate: '2026-12-25', cycle: { unit: 'week', every: 2 } });
    expect(forecastMonth([weekly], '2027-01').filter(d => d.items.length).map(d => d.date)).toEqual(['2027-01-08', '2027-01-22']);
    const annual = sub('annual', { startDate: '2024-02-29', cycle: { unit: 'year', every: 1 }, amount: 12000, monthlyCNY: 1000 });
    expect(forecastMonth([annual], '2028-02').find(d => d.items.length)?.date).toBe('2028-02-29');
    const year = forecastYear([a, annual, cancelled], 2027);
    expect(year).toHaveLength(12);
    expect(year[1]).toEqual({ month: '2027-02', totalCNY: 13200, annualCNY: 12000 });
    expect(year[11]).toEqual({ month: '2027-12', totalCNY: 1200, annualCNY: 0 });
  });
  it('外币正价从服务端月均换算，免费试用不导致除零', () => {
    const usd = sub('USD', { currency: 'USD', amount: 1000, monthlyCNY: 7200, trialEnd: '2027-03-01', next: due('2027-02-28', { expected: 0, expectedCNY: 0 }) });
    expect(forecastMonth([usd], '2027-03').find(d => d.items.length)?.totalCNY).toBe(7200);
  });
});

describe('URL 状态', () => {
  it('全部字段往返一致，数组复用同名多值参数', () => {
    const s = state({ search: '云 + AI', smart: 'due7d', categories: ['a', 'b'], sources: ['card', 'bank'], cycles: ['quarter', 'year'], currencies: ['CNY', 'USD'], includeCancelled: true, sort: 'monthly', group: 'source', view: 'calendar', month: '2027-01' });
    const p = writeSubView(s, '2026-12');
    expect(p.getAll('categoryId')).toEqual(['a', 'b']);
    expect(readSubView(p, '2026-12')).toEqual(s);
  });
  it('默认值不写 URL，非法枚举和年月回退默认，空值忽略', () => {
    expect(writeSubView(state(), '2026-12').toString()).toBe('');
    expect(readSubView(new URLSearchParams('smart=oops&sort=bad&view=bogus&group=bad&month=2026-13&cycle=bad&cycle=month&categoryId=&currency=USD'), '2026-12')).toEqual(state({ cycles: ['month'], currencies: ['USD'] }));
    expect(readSubView(new URLSearchParams('view=bento'), '2026-12').view).toBe('bento');
  });
});

describe('预览抽屉的选中订阅', () => {
  it('选中的订阅写进网址 sub 并能读回，未选中时不写', () => {
    expect(writeSubView(state({ selected: 'sub-1' }), '2026-12').toString()).toBe('sub=sub-1');
    expect(readSubView(new URLSearchParams('sub=sub-1&view=bento'), '2026-12')).toEqual(state({ selected: 'sub-1', view: 'bento' }));
    expect(readSubView(new URLSearchParams(''), '2026-12').selected).toBe('');
  });
  it('网址里不像订阅 id 的 sub（路径、查询串、空白）按未选中处理', () => {
    for (const bad of ['../accounts', 'a/b', 'x?cancelled=1', 'a b', '%2e%2e']) expect(readSubView(new URLSearchParams({ sub: bad }), '2026-12').selected).toBe('');
    expect(readSubView(new URLSearchParams({ sub: '3f2b8c1e-9a4d-4c2e-8f1a-0b6d5e7c9a12' }), '2026-12').selected).toBe('3f2b8c1e-9a4d-4c2e-8f1a-0b6d5e7c9a12');
  });
  it('选中订阅不算筛选：没有标签、不点亮筛选，「全部清除」后仍保留', () => {
    const open = state({ selected: 'sub-1', search: '云' });
    expect(hasSubFilters(state({ selected: 'sub-1' }))).toBe(false);
    expect(subFilterTags(state({ selected: 'sub-1' }))).toEqual([]);
    expect(clearSubFilters(open)).toEqual(state({ selected: 'sub-1' }));
  });
});

describe('预览抽屉的近期期次', () => {
  // 接口按扣费日从新到旧给出全部期（含提前生成的将来期）
  const periods = ['2027-03-09', '2027-02-09', '2027-01-09', '2026-12-28', '2026-12-09', '2026-11-09', '2026-10-09', '2026-09-09', '2026-08-09'].map(d => due(d));
  it('最近的一期将来扣费在最前，其后是最近几期已到扣费日的，共 5 期，从新到旧', () => {
    expect(recentPeriods(periods, today).map(p => p.due)).toEqual(['2027-01-09', '2026-12-28', '2026-12-09', '2026-11-09', '2026-10-09']);
  });
  it('今天扣费的算已到期；没有将来的期时全是已过的；没有已过的期时只有最近一期将来的', () => {
    expect(recentPeriods(periods.slice(3), '2026-12-28').map(p => p.due)).toEqual(['2026-12-28', '2026-12-09', '2026-11-09', '2026-10-09', '2026-09-09']);
    expect(recentPeriods(periods.slice(0, 3), today).map(p => p.due)).toEqual(['2027-01-09']);
    expect(recentPeriods([], today)).toEqual([]);
  });
});

describe('视图本地偏好', () => {
  it('URL 没有 view 时用已记住的视图，URL 显式 view 优先，记录无效或没有时为 list', () => {
    expect(readSubView(new URLSearchParams(''), '2026-12', 'bento').view).toBe('bento');
    expect(readSubView(new URLSearchParams('view=list'), '2026-12', 'bento').view).toBe('list');
    expect(readSubView(new URLSearchParams('view=calendar'), '2026-12', 'bento').view).toBe('calendar');
    expect(readSubView(new URLSearchParams(''), '2026-12', 'grid').view).toBe('list');
    expect(readSubView(new URLSearchParams(''), '2026-12', null).view).toBe('list');
  });
});

describe('已选条件标签', () => {
  const busy = state({ search: ' 云 ', smart: 'due7d', categories: ['cloud', 'ai'], sources: ['card'], cycles: ['year'], currencies: ['USD'], includeCancelled: true, sort: 'monthly', group: 'source', view: 'bento', month: '2027-01' });
  it('每个条件一枚标签，按搜索、视角、分类、来源、周期、币种、包含已取消排列；默认状态没有标签', () => {
    expect(subFilterTags(busy).map(x => [x.field, x.value])).toEqual([
      ['search', '云'], ['smart', 'due7d'], ['categories', 'cloud'], ['categories', 'ai'], ['sources', 'card'], ['cycles', 'year'], ['currencies', 'USD'], ['includeCancelled', ''],
    ]);
    expect(new Set(subFilterTags(busy).map(x => x.key)).size).toBe(8);
    expect(subFilterTags(state())).toEqual([]);
    expect(subFilterTags(state({ search: '   ' }))).toEqual([]);
  });
  it('删一枚标签只去掉这一个条件，其余条件、排序、分组、视图不变', () => {
    const tags = subFilterTags(busy);
    const find = (field: string, value = '') => tags.find(x => x.field === field && (!value || x.value === value))!;
    expect(removeSubFilter(busy, find('categories', 'cloud'))).toEqual({ ...busy, categories: ['ai'] });
    expect(removeSubFilter(busy, find('search'))).toEqual({ ...busy, search: '' });
    expect(removeSubFilter(busy, find('smart'))).toEqual({ ...busy, smart: 'all' });
    expect(removeSubFilter(busy, find('includeCancelled'))).toEqual({ ...busy, includeCancelled: false });
    expect(removeSubFilter(busy, find('currencies'))).toEqual({ ...busy, currencies: [] });
  });
  it('全部清除去掉所有筛选条件，保留排序、分组、视图与月份', () => {
    const cleared = clearSubFilters(busy);
    expect(cleared).toEqual(state({ sort: 'monthly', group: 'source', view: 'bento', month: '2027-01' }));
    expect(hasSubFilters(cleared)).toBe(false);
  });
  it('「更多筛选」数量只算弹层里的条件：每个已选值各算一个，包含已取消算一个，搜索与视角不算', () => {
    expect(moreFilterCount(busy)).toBe(6);
    expect(moreFilterCount(state({ search: 'x', smart: 'trial' }))).toBe(0);
  });
});

describe('扣费周期进度', () => {
  const monthly = (startDate: string, next: string) => sub('m', { startDate, next: due(next) });
  it('按上一个扣费日到下一个扣费日之间已过去的天数取整百分比', () => {
    expect(cycleProgress(monthly('2026-11-10', '2026-12-10'), '2026-11-25')).toBe(50);
    // 月末锚定：上一期落在 2 月 28 日，周期 31 天，已过 2 天
    expect(cycleProgress(monthly('2026-01-31', '2026-03-31'), '2026-03-02')).toBe(6);
  });
  it('扣费日已到或已过为 100；第一期还没开始为 0；没有下一期为 null', () => {
    expect(cycleProgress(monthly('2026-11-10', '2026-12-10'), '2026-12-10')).toBe(100);
    expect(cycleProgress(monthly('2026-11-10', '2026-12-10'), '2026-12-20')).toBe(100);
    expect(cycleProgress(monthly('2027-01-05', '2027-01-05'), '2026-12-28')).toBe(0);
    expect(cycleProgress(sub('none'), '2026-12-28')).toBeNull();
  });
});

describe('续费日历网格', () => {
  it('周一开头：2026 年 12 月 1 日是周二，前面空 1 格，后面补齐到整周', () => {
    const cells = calendarCells('2026-12');
    expect(cells.slice(0, 2)).toEqual([null, '2026-12-01']);
    expect(cells.length).toBe(35);
    expect(cells[31]).toBe('2026-12-31');
    expect(cells.slice(32)).toEqual([null, null, null]);
  });
  it('1 日是周一不留空；1 日是周日前面空 6 格；闰年二月 29 天', () => {
    expect(calendarCells('2027-02')[0]).toBe('2027-02-01');
    expect(calendarCells('2027-02').length).toBe(28);
    expect(calendarCells('2026-03').indexOf('2026-03-01')).toBe(6);
    expect(calendarCells('2028-02').filter(Boolean).length).toBe(29);
  });
});

describe('全年节奏的年付高峰', () => {
  const m = (month: string, totalCNY: number, annualCNY: number) => ({ month, totalCNY, annualCNY });
  it('含年付扣费且当月合计高于全年月平均的月份才高亮', () => {
    const months = [m('2026-01', 1000, 0), m('2026-02', 30000, 29000), m('2026-03', 1000, 0), m('2026-04', 1500, 500)];
    expect(annualPeaks(months)).toEqual(['2026-02']);
  });
  it('没有年付扣费的月份再高也不算；全年都为 0 时没有高峰', () => {
    expect(annualPeaks([m('2026-01', 90000, 0), m('2026-02', 1000, 0)])).toEqual([]);
    expect(annualPeaks([m('2026-01', 0, 0), m('2026-02', 0, 0)])).toEqual([]);
  });
});

describe('付款来源泳道', () => {
  it('按来源分组、组内保持传入顺序，来源按月均从高到低；月均与占比不计已取消', () => {
    const x = sub('x', { accountId: 'bank', accountName: 'Bank', monthlyCNY: 300 });
    const lanes = sourceLanes([a, x, b, { ...cancelled, accountId: 'card' }]);
    expect(lanes.map(l => [l.key, l.label, ids(l.items), l.monthlyCNY])).toEqual([
      ['bank', 'Bank', ['x', 'annual'], 2700],
      ['card', 'Visa', ['OpenAI', 'old'], 1200],
    ]);
    expect(lanes[0].percent).toBeCloseTo(69.23, 2);
    expect(lanes[1].percent).toBeCloseTo(30.77, 2);
  });
  it('只有已取消订阅时占比为 0，不除零', () => {
    expect(sourceLanes([cancelled]).map(l => [l.monthlyCNY, l.percent])).toEqual([[0, 0]]);
  });
});
