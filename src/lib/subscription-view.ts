import type { Subscription, Category } from './types';
import { addDays, dayOfMonth, diffDays, isIsoDate, monthEnd, weekdayIndex } from '@shared/dates.ts';
import { duesBetween, expectedFor, firstDueFrom, nextDue, perMonthFactor } from '../../server/domain/cycle.ts';
import { getAll, setAll } from './search-params';
import { t } from './i18n';

export type SmartView = 'all' | 'due7d' | 'payable' | 'trial' | 'annual' | 'no-renew';
export type SubSort = 'next' | 'monthly' | 'yearly' | 'name';
export type SubGroup = 'status' | 'category' | 'source' | 'cycle';
export type CycleFilter = 'day' | 'week' | 'month' | 'quarter' | 'year';
export interface SubViewState {
  search: string; smart: SmartView; categories: string[]; sources: string[]; cycles: CycleFilter[]; currencies: string[];
  includeCancelled: boolean; sort: SubSort; group: SubGroup; view: 'list' | 'bento' | 'calendar' | 'source'; month: string;
  /** 预览抽屉里打开的订阅 id（网址 sub），空串为未打开；是浏览状态，不算筛选 */
  selected: string;
}
export const defaultSubView = (month: string): SubViewState => ({ search: '', smart: 'all', categories: [], sources: [], cycles: [], currencies: [], includeCancelled: false, sort: 'next', group: 'status', view: 'list', month, selected: '' });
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

/** 下次扣费的相对天数（今天扣费 / N 天后 / 已过 N 天）；没有下一期或还不知道今天为空 */
export function dueHint(s: Subscription, today: string): string {
  if (!s.next || !today) return '';
  const days = diffDays(s.next.due, today);
  return days === 0 ? t.ui.subs.list.dueToday : days > 0 ? t.ui.subs.list.dueIn(days) : t.ui.subs.list.overdue(-days);
}
/** 月历格子：周一开头，前后用 null 补齐整周 */
export function calendarCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const cells: (string | null)[] = Array.from({ length: (weekdayIndex(first) + 6) % 7 }, () => null);
  for (let d = first, end = monthEnd(month); d <= end; d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return cells;
}
/** 全年节奏里要高亮的月份（YYYY-MM）：当月有年付扣费，且当月计划合计高于全年月平均 */
export function annualPeaks(months: readonly ForecastMonth[]): string[] {
  const mean = months.reduce((sum, m) => sum + m.totalCNY, 0) / (months.length || 1);
  return months.filter(m => m.annualCNY > 0 && m.totalCNY > mean).map(m => m.month);
}
export interface SourceLane { key: string; label: string; items: Subscription[]; monthlyCNY: number; percent: number }
/** 付款来源泳道：按来源分组，来源按月均从高到低；占比是占当前结果月均（已取消不计） */
export function sourceLanes(items: readonly Subscription[]): SourceLane[] {
  const total = items.reduce((sum, s) => sum + monthly(s), 0);
  return groupSubscriptions(items, 'source')
    .map(g => ({ ...g, percent: percent(g.monthlyCNY, total) }))
    .sort((a, b) => b.monthlyCNY - a.monthlyCNY);
}
// 各枚举的取值与顺序（网址解析与界面选项共用）
export const SMART = ['all', 'due7d', 'payable', 'trial', 'annual', 'no-renew'] as const;
export const SORTS = ['next', 'monthly', 'yearly', 'name'] as const;
export const GROUPS = ['status', 'category', 'source', 'cycle'] as const;
export const VIEWS = ['list', 'bento', 'calendar', 'source'] as const;
export const CYCLES = ['day', 'week', 'month', 'quarter', 'year'] as const;
// 订阅 id 是 UUID：只放行字母、数字、下划线和连字符，免得网址里的 ../ 或 ? 拼进 /api/subscriptions/<id>
const SUB_ID = /^[\w-]+$/;
const enumValue = <T extends string>(value: string | null, values: readonly T[], fallback: T): T => values.find(v => v === value) ?? fallback;
/** storedView：本机记住的视图，只在网址没有 view 参数时使用 */
export function readSubView(params: URLSearchParams, month: string, storedView?: string | null): SubViewState {
  const calendar = params.get('month');
  return {
    search: params.get('q') ?? '', smart: enumValue(params.get('smart'), SMART, 'all'), categories: getAll(params, 'categoryId'), sources: getAll(params, 'accountId'),
    cycles: getAll(params, 'cycle').filter((v): v is CycleFilter => CYCLES.some(c => c === v)), currencies: getAll(params, 'currency'),
    includeCancelled: params.get('cancelled') === '1', sort: enumValue(params.get('sort'), SORTS, 'next'), group: enumValue(params.get('group'), GROUPS, 'status'),
    view: enumValue(params.get('view') ?? storedView ?? null, VIEWS, 'list'), month: calendar && /^\d{4}-\d{2}$/.test(calendar) && isIsoDate(`${calendar}-01`) ? calendar : month,
    selected: SUB_ID.test(params.get('sub') ?? '') ? params.get('sub')! : '',
  };
}
export function writeSubView(state: SubViewState, defaultMonth: string): URLSearchParams {
  const p = new URLSearchParams();
  const defaults = defaultSubView(defaultMonth);
  for (const [field, key] of [['search', 'q'], ['smart', 'smart'], ['sort', 'sort'], ['group', 'group'], ['view', 'view'], ['month', 'month'], ['selected', 'sub']] as const) {
    if (state[field] !== defaults[field]) p.set(key, state[field]);
  }
  for (const [field, key] of [['categories', 'categoryId'], ['sources', 'accountId'], ['cycles', 'cycle'], ['currencies', 'currency']] as const) setAll(p, key, state[field]);
  if (state.includeCancelled) p.set('cancelled', '1');
  return p;
}

/** 已选条件标签：每个条件一枚（多选维度每个值各一枚），删一枚只去掉那一个条件 */
export interface SubFilterTag { key: string; field: 'search' | 'smart' | 'categories' | 'sources' | 'cycles' | 'currencies' | 'includeCancelled'; value: string }
const MULTI_FIELDS = ['categories', 'sources', 'cycles', 'currencies'] as const;
export function subFilterTags(state: SubViewState): SubFilterTag[] {
  const tags: SubFilterTag[] = [];
  const search = state.search.trim();
  if (search) tags.push({ key: 'search', field: 'search', value: search });
  if (state.smart !== 'all') tags.push({ key: 'smart', field: 'smart', value: state.smart });
  for (const field of MULTI_FIELDS) for (const value of state[field]) tags.push({ key: `${field}:${value}`, field, value });
  if (state.includeCancelled) tags.push({ key: 'includeCancelled', field: 'includeCancelled', value: '' });
  return tags;
}
export function removeSubFilter(state: SubViewState, tag: SubFilterTag): SubViewState {
  if (tag.field === 'search') return { ...state, search: '' };
  if (tag.field === 'smart') return { ...state, smart: 'all' };
  if (tag.field === 'includeCancelled') return { ...state, includeCancelled: false };
  const field = tag.field;
  return { ...state, [field]: (state[field] as string[]).filter(v => v !== tag.value) };
}
/** 全部清除：去掉搜索、视角与弹层条件；排序、分组、视图、日历月份与预览中的订阅是浏览方式，不算筛选 */
export function clearSubFilters(state: SubViewState): SubViewState {
  const { sort, group, view, month, selected } = state;
  return { ...defaultSubView(month), sort, group, view, selected };
}
/** 「更多筛选」按钮上的数量：弹层里每个已选值算一个，包含已取消算一个 */
export function moreFilterCount(state: SubViewState): number {
  return MULTI_FIELDS.reduce((n, f) => n + state[f].length, 0) + (state.includeCancelled ? 1 : 0);
}
/** 预览抽屉的近期期次：periods 按扣费日从新到旧 */
export function recentPeriods<P extends { due: string }>(periods: readonly P[], today: string, count = 5): P[] {
  const firstPast = periods.findIndex(p => p.due <= today);
  const upcoming = firstPast === -1 ? periods : periods.slice(0, firstPast);
  const past = firstPast === -1 ? [] : periods.slice(firstPast);
  // 提前生成的将来期只留最近的一期，其余位置给已到扣费日的期
  return [...upcoming.slice(-1), ...past].slice(0, count);
}
/** 当前扣费周期已过去的百分比：上一个扣费日 → 下一期扣费日；扣费日已到为 100，第一期之前为 0，没有下一期为 null */
export function cycleProgress(s: Subscription, today: string): number | null {
  if (!s.next) return null;
  const next = s.next.due;
  if (next <= today) return 100;
  const rule = { ...s, anchorDay: dayOfMonth(s.startDate) };
  let previous: string | null = null;
  for (let d = s.startDate; d < next; d = nextDue(rule, d)) previous = d;
  if (!previous || today <= previous) return 0;
  return Math.round(diffDays(today, previous) * 100 / diffDays(next, previous));
}
