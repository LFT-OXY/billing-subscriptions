import type { Subscription, Category } from './types';
import { addDays, dayOfMonth, isIsoDate, monthEnd } from '@shared/dates.ts';
import { duesBetween, expectedFor, firstDueFrom, perMonthFactor } from '../../server/domain/cycle.ts';
import { getAll, setAll } from './search-params';
import { t } from './i18n';

export type SmartView = 'all' | 'due7d' | 'payable' | 'trial' | 'annual' | 'no-renew';
export type SubSort = 'next' | 'monthly' | 'yearly' | 'name';
export type SubGroup = 'status' | 'category' | 'source' | 'cycle';
export type CycleFilter = 'day' | 'week' | 'month' | 'quarter' | 'year';
export interface SubViewState {
  search: string; smart: SmartView; categories: string[]; sources: string[]; cycles: CycleFilter[]; currencies: string[];
  includeCancelled: boolean; sort: SubSort; group: SubGroup; view: 'list' | 'bento' | 'calendar' | 'source'; month: string;
}
export const defaultSubView = (month: string): SubViewState => ({ search: '', smart: 'all', categories: [], sources: [], cycles: [], currencies: [], includeCancelled: false, sort: 'next', group: 'status', view: 'list', month });
export interface SubOverview { count: number; monthlyCNY: number; yearlyCNY: number; percentOfAll: number | null; categories: { key: string; name: string; monthlyCNY: number; percent: number }[] }
export interface SubViewGroup { key: string; label: string; items: Subscription[]; monthlyCNY: number }
export interface BentoItem { subscription: Subscription; columns: 1 | 2; percent: number }
export interface ForecastDay { date: string; items: { subscription: Subscription; amount: number; amountCNY: number; trial: boolean }[]; totalCNY: number }
export interface ForecastMonth { month: string; totalCNY: number; annualCNY: number }

const monthly = (s: Subscription) => s.status === 'cancelled' ? 0 : s.monthlyCNY;
const percent = (part: number, total: number) => total > 0 ? part * 100 / total : 0;
export function subscriptionCycle(s: Subscription): CycleFilter {
  if (s.cycle.unit === 'month' && s.cycle.every % 12 === 0) return 'year';
  if (s.cycle.unit === 'month' && s.cycle.every % 3 === 0) return 'quarter';
  return s.cycle.unit;
}
const categoryName = (s: Subscription, cats: readonly Category[]) => cats.find(c => c.id === s.categoryId)?.name ?? t.ui.subs.uncategorized;

export function filterSubscriptions(items: readonly Subscription[], state: SubViewState, today: string, categories: readonly Category[] = []): Subscription[] {
  const query = state.search.trim().toLocaleLowerCase();
  const selected = (values: readonly string[], value: string) => !values.length || values.includes(value);
  return items.filter(s => {
    if (s.status === 'cancelled' && !state.includeCancelled) return false;
    if (query && ![s.name, s.note, categoryName(s, categories), s.accountName].some(v => v.toLocaleLowerCase().includes(query))) return false;
    if (!selected(state.categories, s.categoryId ?? '') || !selected(state.sources, s.accountId) || !selected(state.cycles, subscriptionCycle(s)) || !selected(state.currencies, s.currency)) return false;
    switch (state.smart) {
      case 'due7d': {
        if (s.status === 'cancelled') return false;
        const due = firstDueFrom({ ...s, anchorDay: dayOfMonth(s.startDate) }, today);
        return due <= addDays(today, 7) && !(s.status === 'no-renew' && s.endsOn && due >= s.endsOn);
      }
      case 'payable': return s.next?.canMarkPaid === true;
      case 'trial': return !!s.trialEnd && s.startDate <= today && today < s.trialEnd;
      case 'annual': return subscriptionCycle(s) === 'year';
      case 'no-renew': return s.status === 'no-renew';
      case 'all': return true;
    }
  });
}
export function hasSubFilters(state: SubViewState): boolean {
  return !!(state.search.trim() || state.smart !== 'all' || state.categories.length || state.sources.length || state.cycles.length || state.currencies.length || state.includeCancelled);
}
export function subscriptionOverview(items: readonly Subscription[], all: readonly Subscription[], filtered: boolean, categories: readonly Category[] = []): SubOverview {
  const monthlyCNY = items.reduce((sum, s) => sum + monthly(s), 0);
  const total = all.reduce((sum, s) => sum + monthly(s), 0);
  const groups = groupSubscriptions(items.filter(s => s.status !== 'cancelled'), 'category', categories);
  return {
    count: items.length, monthlyCNY, yearlyCNY: items.reduce((sum, s) => sum + (s.status === 'cancelled' ? 0 : s.yearlyCNY), 0),
    percentOfAll: filtered ? percent(monthlyCNY, total) : null,
    categories: groups.map(g => ({ key: g.key, name: g.label, monthlyCNY: g.monthlyCNY, percent: percent(g.monthlyCNY, monthlyCNY) })),
  };
}
export function sortSubscriptions(items: readonly Subscription[], sort: SubSort): Subscription[] {
  return [...items].sort((a, b) => {
    if (sort === 'monthly') return monthly(b) - monthly(a);
    if (sort === 'yearly') return (b.status === 'cancelled' ? 0 : b.yearlyCNY) - (a.status === 'cancelled' ? 0 : a.yearlyCNY);
    if (sort === 'name') return a.name.localeCompare(b.name, 'zh-CN');
    return (a.next?.due ?? '9999-12-31').localeCompare(b.next?.due ?? '9999-12-31');
  });
}
export function groupSubscriptions(items: readonly Subscription[], group: SubGroup, categories: readonly Category[] = []): SubViewGroup[] {
  const groups = new Map<string, SubViewGroup>();
  for (const s of items) {
    const [key, label] = group === 'category' ? [s.categoryId ?? '', categoryName(s, categories)]
      : group === 'source' ? [s.accountId, s.accountName]
      : group === 'cycle' ? [subscriptionCycle(s), t.ui.subs.cycles[subscriptionCycle(s)]]
      : [s.status, s.statusLabel];
    let g = groups.get(key);
    if (!g) { g = { key, label, items: [], monthlyCNY: 0 }; groups.set(key, g); }
    g.items.push(s);
    g.monthlyCNY += monthly(s);
  }
  return [...groups.values()];
}
/** 前两项有实际支出时用大卡；取消项与免费项保持标准卡。 */
export function bentoSubscriptions(items: readonly Subscription[]): BentoItem[] {
  const total = items.reduce((sum, s) => sum + monthly(s), 0);
  return sortSubscriptions(items, 'monthly').map((subscription, i) => ({ subscription, columns: i < 2 && monthly(subscription) > 0 ? 2 : 1, percent: percent(monthly(subscription), total) }));
}

export function forecastMonth(items: readonly Subscription[], month: string): ForecastDay[] {
  const from = `${month}-01`;
  const to = monthEnd(month);
  const days = new Map<string, ForecastDay>();
  for (let date = from; date <= to; date = addDays(date, 1)) days.set(date, { date, items: [], totalCNY: 0 });
  for (const subscription of items) {
    if (subscription.status === 'cancelled') continue;
    const rule = { ...subscription, anchorDay: dayOfMonth(subscription.startDate) };
    // 月均是服务端按正价与人民币汇率算出的值，免费试用的 next.expected 不能用作除数。
    const regularCNY = subscription.monthlyCNY / perMonthFactor(subscription.cycle);
    for (const date of duesBetween(rule, from, to)) {
      if (subscription.status === 'no-renew' && subscription.endsOn && date >= subscription.endsOn) continue;
      const { amount, trial } = expectedFor(subscription, date);
      const amountCNY = subscription.currency === 'CNY' ? amount : subscription.amount > 0 ? Math.round(regularCNY * amount / subscription.amount) : 0;
      const day = days.get(date)!;
      day.items.push({ subscription, amount, amountCNY, trial });
      day.totalCNY += amountCNY;
    }
  }
  return [...days.values()];
}
export function forecastYear(items: readonly Subscription[], year: number): ForecastMonth[] {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    const days = forecastMonth(items, month);
    return { month, totalCNY: days.reduce((sum, d) => sum + d.totalCNY, 0), annualCNY: days.flatMap(d => d.items).reduce((sum, x) => sum + (subscriptionCycle(x.subscription) === 'year' ? x.amountCNY : 0), 0) };
  });
}

const SMART = ['all', 'due7d', 'payable', 'trial', 'annual', 'no-renew'] as const;
const SORTS = ['next', 'monthly', 'yearly', 'name'] as const;
const GROUPS = ['status', 'category', 'source', 'cycle'] as const;
const VIEWS = ['list', 'bento', 'calendar', 'source'] as const;
const CYCLES = ['day', 'week', 'month', 'quarter', 'year'] as const;
const enumValue = <T extends string>(value: string | null, values: readonly T[], fallback: T): T => values.find(v => v === value) ?? fallback;
export function readSubView(params: URLSearchParams, month: string): SubViewState {
  const calendar = params.get('month');
  return {
    search: params.get('q') ?? '', smart: enumValue(params.get('smart'), SMART, 'all'), categories: getAll(params, 'categoryId'), sources: getAll(params, 'accountId'),
    cycles: getAll(params, 'cycle').filter((v): v is CycleFilter => CYCLES.some(c => c === v)), currencies: getAll(params, 'currency'),
    includeCancelled: params.get('cancelled') === '1', sort: enumValue(params.get('sort'), SORTS, 'next'), group: enumValue(params.get('group'), GROUPS, 'status'),
    view: enumValue(params.get('view'), VIEWS, 'list'), month: calendar && /^\d{4}-\d{2}$/.test(calendar) && isIsoDate(`${calendar}-01`) ? calendar : month,
  };
}
export function writeSubView(state: SubViewState, defaultMonth: string): URLSearchParams {
  const p = new URLSearchParams();
  const defaults = defaultSubView(defaultMonth);
  for (const [field, key] of [['search', 'q'], ['smart', 'smart'], ['sort', 'sort'], ['group', 'group'], ['view', 'view'], ['month', 'month']] as const) {
    if (state[field] !== defaults[field]) p.set(key, state[field]);
  }
  for (const [field, key] of [['categories', 'categoryId'], ['sources', 'accountId'], ['cycles', 'cycle'], ['currencies', 'currency']] as const) setAll(p, key, state[field]);
  if (state.includeCancelled) p.set('cancelled', '1');
  return p;
}
