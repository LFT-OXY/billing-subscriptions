import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { BarChart3, CalendarDays, ChevronDown, CreditCard, Download, LayoutGrid, List, Plus, Repeat, Search, ShieldCheck, Wallet, X } from 'lucide-react';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Card, EmptyState, ErrorState, Money, PageHeader, PeriodTag, Segmented, SkeletonRows, StatusTag, SubIcon, md, weekday } from '@/components/common';
import { FilterPanel, FilterTags, groupSources, SourcePicker, ToggleChips } from '@/components/filters';
import { MarkPaidToggle } from '@/components/MarkPaid';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { BentoView, CalendarView, SourceView, SubLink, type OpenPreview } from '@/pages/SubscriptionViews';
import { SubscriptionPreview } from '@/pages/SubscriptionPreview';
import { formatMoney, t } from '@/lib/i18n';
import { useAccounts, useCategories, useMe, useSubscriptions } from '@/lib/queries';
import {
  clearSubFilters, CYCLES, cycleProgress, dueHint, filterSubscriptions, GROUPS, groupSubscriptions, hasSubFilters, moreFilterCount, readSubView, removeSubFilter, SMART, SORTS, sortSubscriptions,
  subFilterTags, VIEWS, subscriptionCycle, subscriptionOverview, writeSubView, type CycleFilter, type SubOverview, type SubViewState,
} from '@/lib/subscription-view';
import type { Account, Subscription } from '@/lib/types';

const s = t.ui.subs;
const f = s.filter;
type View = SubViewState['view'];
const VIEW_ICONS = { list: List, bento: LayoutGrid, calendar: CalendarDays, source: CreditCard };
const STATUS_ORDER = ['active', 'no-renew', 'cancelled'];

// 只记录用户手动切换的视图；读写失败（隐私模式、存储被禁）时当作没有记录
const VIEW_KEY = 'bs.subView';
// 存储被禁用（SecurityError）或已满（QuotaExceededError）时浏览器抛 DOMException：读不到就当没有记录、写不进就不记，其他异常照常抛出
function storedView() {
  try { return localStorage.getItem(VIEW_KEY); } catch (e) { if (!(e instanceof DOMException)) throw e; return null; }
}
function rememberView(v: View) {
  try { localStorage.setItem(VIEW_KEY, v); } catch (e) { if (!(e instanceof DOMException)) throw e; }
}

export function Subscriptions() {
  const [params, setParams] = useSearchParams();
  const me = useMe();
  const today = me.data?.today ?? '';
  const month = today.slice(0, 7);
  // 总是带上已取消的订阅：「包含已取消」在前端筛选，总览口径由纯函数排除已取消
  const q = useSubscriptions(true);
  const cats = useCategories();
  const accounts = useAccounts(true);
  const [add, setAdd] = useState(false);
  const state = useMemo(() => readSubView(params, month, storedView()), [params, month]);
  const update = (next: SubViewState) => setParams(writeSubView(next, month), { replace: true });
  const catList = cats.data?.items ?? [];
  const items = q.data?.items ?? [];
  const live = useMemo(() => items.filter((x) => x.status !== 'cancelled'), [items]);
  const filtered = hasSubFilters(state);
  const matched = useMemo(() => sortSubscriptions(filterSubscriptions(items, state, today, catList), state.sort), [items, state, today, catList]);
  const overview = subscriptionOverview(matched, live, filtered, catList);
  const nextDue = live.map((x) => x.next?.due).filter((d): d is string => !!d).sort()[0] ?? null;
  const subtitle = !q.data ? ' ' : filtered ? s.summaryFiltered(matched.length, formatMoney(overview.monthlyCNY)) : s.summary(live.length, nextDue && md(nextDue));
  const addButton = <Button onClick={() => setAdd(true)}><Plus aria-hidden />{s.add}</Button>;
  const view = state.view;
  // 预览抽屉：选中的订阅写在网址 sub（刷新后仍打开同一个）；关闭时焦点回到被点的链接，它被重新渲染过就按 id 再找
  const trigger = useRef<HTMLElement | null>(null);
  const openPreview: OpenPreview = (id, el) => { trigger.current = el; update({ ...state, selected: id }); };
  const returnFocus = () => (trigger.current?.isConnected ? trigger.current : document.querySelector<HTMLElement>(`[data-sub-link="${CSS.escape(state.selected)}"]`));
  return (
    <>
      <PageHeader title={s.title} subtitle={subtitle}
        actions={<>
          <a href="/api/export/subscriptions.csv" className={buttonVariants({ variant: 'secondary' })}><Download aria-hidden />{s.export}</a>
          {addButton}
        </>} />
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={6} /></Card> : !items.length ? (
        <Card><EmptyState icon={Repeat} title={s.emptyTitle} lead={s.emptyLead} action={addButton} /></Card>
      ) : (
        <>
          <OverviewCard o={overview} filtered={filtered} liveCount={live.length} />
          <FilterBar state={state} update={update} items={items} accounts={accounts.data?.items ?? []} view={view}
            onView={(v) => { rememberView(v); update({ ...state, view: v }); }} />
          {matched.length ? (
            view === 'bento' ? <BentoView items={matched} today={today} onOpen={openPreview} />
            : view === 'calendar' ? <CalendarView items={matched} today={today} month={state.month} onMonth={(m) => update({ ...state, month: m })} onOpen={openPreview} />
            : view === 'source' ? <SourceView items={matched} today={today} accounts={accounts.data?.items ?? []} onOpen={openPreview} />
            : <SubList items={matched} state={state} today={today} accounts={accounts.data?.items ?? []} catList={catList} onOpen={openPreview} />
          )
            : filtered ? <Card><EmptyState icon={Search} title={f.noMatchTitle} lead={f.noMatchLead} action={<Button onClick={() => update(clearSubFilters(state))}>{f.clearAll}</Button>} /></Card>
            : <Card><EmptyState icon={Repeat} title={s.emptyTitle} lead={s.emptyLead} action={addButton} /></Card>}
        </>
      )}
      <SubscriptionFormDialog open={add} onOpenChange={setAdd} />
      <SubscriptionPreview id={state.selected} today={today} accounts={accounts.data?.items ?? []} returnFocus={returnFocus}
        onClose={() => update({ ...state, selected: '' })} />
    </>
  );
}

const pct = (n: number) => `${Math.round(n)}%`;
// 分类比例条是单一系列：同一个支出蓝按排名递减透明度，图例圆点用同一透明度对应
const SHADES = [1, 0.72, 0.5, 0.34, 0.22];
const shade = (i: number) => SHADES[Math.min(i, SHADES.length - 1)];

/** 动态总览：月均、年化、条数与分类成本结构，随筛选结果联动；已取消的订阅可计条数，不计成本 */
function OverviewCard({ o, filtered, liveCount }: { o: SubOverview; filtered: boolean; liveCount: number }) {
  const x = s.overview;
  const cats = o.categories.filter((c) => c.monthlyCNY > 0).sort((a, b) => b.monthlyCNY - a.monthlyCNY);
  const none = filtered && o.count === 0;
  const stats = [
    { icon: Wallet, label: x.monthly, value: <Money value={o.monthlyCNY} rolling />, hint: filtered ? x.monthlyHintFiltered : x.monthlyHintAll },
    { icon: BarChart3, label: x.yearly, value: <Money value={o.yearlyCNY} rolling />, hint: x.yearlyHint },
    { icon: ShieldCheck, label: filtered ? x.countFiltered : x.countAll, value: <><span className="num">{o.count}</span><span className="ml-1 text-[15px] font-semibold text-text-2">{x.countUnit}</span></>, hint: filtered ? x.countHintFiltered : x.countHintAll },
  ];
  return (
    <Card className="mb-4 p-5 md:p-6" aria-label={x.title}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-[19px] font-semibold">{x.title}</h2>
        <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-accent-soft px-3 text-[13px] font-medium text-accent-text">{none ? x.scopeNone : filtered ? x.scopeFiltered : x.scopeAll}</span>
      </div>
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        {/* 手机上三项仍排一行（照手机基线）：条数列窄一些，金额缩到 17px 才放得下「¥69,632.04」这样的十位数 */}
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.62fr)] sm:grid-cols-3">
          {stats.map((st, i) => (
            <div key={st.label} className={cn('min-w-0 border-sep pr-2 sm:pr-3', i > 0 && 'border-l pl-2.5 sm:pl-5')}>
              <dt className="flex items-center gap-1.5 text-[13px] font-medium text-text-2 sm:text-[14px]"><st.icon className="size-4 max-sm:hidden" aria-hidden />{st.label}</dt>
              <dd className="mt-1.5 truncate text-[17px] leading-tight font-bold sm:text-[clamp(26px,2.2vw,32px)]">{st.value}</dd>
              <dd className="mt-1 text-[13px] text-text-2">{st.hint.map((w) => <span key={w} className="whitespace-nowrap">{w}</span>)}</dd>
            </div>
          ))}
        </dl>
        <div className="min-w-0 border-sep max-lg:border-t max-lg:pt-5 lg:border-l lg:pl-6">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[14px] font-medium text-text-2">{x.structure}</p>
            <p className="num text-[14px] font-semibold">{cats.length ? x.categories(cats.length) : x.noCost}</p>
          </div>
          <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-fill" aria-hidden>
            {cats.map((c, i) => <span key={c.key} className="h-full rounded-full bg-chart-expense" style={{ width: `${c.percent}%`, opacity: shade(i) }} />)}
          </div>
          {cats.length > 0 && (
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-text-2">
              {cats.slice(0, 3).map((c, i) => (
                <span key={c.key} className="num flex items-center gap-1.5"><span className="size-2 rounded-full bg-chart-expense" style={{ opacity: shade(i) }} aria-hidden />{x.legend(c.name, pct(c.percent))}</span>
              ))}
              {cats.length > 3 && <span>{x.moreCategories(cats.length - 3)}</span>}
            </p>
          )}
          <p className="num mt-3 text-[13px] text-text-2">
            {none ? x.noteNone : filtered && o.percentOfAll != null
              ? <><span className="font-semibold text-text">{x.shareLabel} {o.percentOfAll.toFixed(1)}%</span>{x.noteFiltered(liveCount)}</>
              : x.noteAll(liveCount)}
          </p>
        </div>
      </div>
    </Card>
  );
}

/** 筛选栏：搜索、智能视角、「更多筛选」与已选条件；下面一行是排序、分组与视图切换 */
function FilterBar({ state, update, items, accounts, view, onView }: { state: SubViewState; update: (s: SubViewState) => void; items: Subscription[]; accounts: Account[]; view: View; onView: (v: View) => void }) {
  // 输入框自己留一份文字，网址被外部改掉（删标签、全部清除、前进后退）时再同步回来
  const [query, setQuery] = useState(state.search);
  useEffect(() => { setQuery(state.search); }, [state.search]);
  const used = useMemo(() => {
    const categories = new Map<string, string>();
    const accountIds = new Set<string>();
    const cycles = new Set<CycleFilter>();
    const currencies = new Set<string>();
    for (const x of items) {
      categories.set(x.categoryId ?? '', x.categoryName || s.uncategorized);
      accountIds.add(x.accountId);
      cycles.add(subscriptionCycle(x));
      currencies.add(x.currency);
    }
    return { categories, accounts: accounts.filter((a) => accountIds.has(a.id)), names: new Map(items.map((x) => [x.accountId, x.accountName])), cycles: CYCLES.filter((c) => cycles.has(c)), currencies: [...currencies].sort() };
  }, [items, accounts]);
  const label = (tag: ReturnType<typeof subFilterTags>[number]) => {
    switch (tag.field) {
      case 'search': return f.searchTag(tag.value);
      case 'smart': return f.smarts[tag.value];
      case 'categories': return used.categories.get(tag.value) ?? t.ui.common.unknown;
      case 'sources': return used.names.get(tag.value) ?? accounts.find((a) => a.id === tag.value)?.name ?? t.ui.common.unknown;
      case 'cycles': return s.cycles[tag.value as CycleFilter];
      case 'currencies': return tag.value;
      case 'includeCancelled': return f.includeCancelled;
    }
  };
  const tags = subFilterTags(state).map((tag) => ({ key: tag.key, label: label(tag), onRemove: () => update(removeSubFilter(state, tag)) }));
  const clearPanel = () => update({ ...state, categories: [], sources: [], cycles: [], currencies: [], includeCancelled: false });
  const panel = (
    <>
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{f.category}</p>
        <ToggleChips multiple label={f.category} value={state.categories} onChange={(v) => update({ ...state, categories: v })}
          options={[...used.categories].map(([value, name]) => ({ value, label: name }))} />
      </div>
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{f.source}</p>
        <SourcePicker label={f.source} groups={groupSources(used.accounts)} value={state.sources} onChange={(ids) => update({ ...state, sources: ids })} />
      </div>
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{f.cycle}</p>
        <ToggleChips multiple label={f.cycle} value={state.cycles} onChange={(v) => update({ ...state, cycles: v })} options={used.cycles.map((c) => ({ value: c, label: s.cycles[c] }))} />
      </div>
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{f.currency}</p>
        <ToggleChips multiple label={f.currency} value={state.currencies} onChange={(v) => update({ ...state, currencies: v })} options={used.currencies.map((c) => ({ value: c, label: c }))} />
      </div>
      <label className="flex min-h-11 items-center justify-between gap-3 border-t border-sep pt-3">
        <span className="grid">
          <span className="text-[15px] font-medium">{f.includeCancelled}</span>
          <span className="text-[13px] text-text-2">{f.includeCancelledHint}</span>
        </span>
        <Switch checked={state.includeCancelled} onCheckedChange={(v) => update({ ...state, includeCancelled: v })} aria-label={f.includeCancelled} />
      </label>
    </>
  );
  // 手机上小标签视觉高 32px，用伪元素把点击区上下各扩 6px 到 44px；外层留出同样的内边距，免得横向滚动容器把它裁掉
  const chipHit = 'max-md:[&>button]:relative max-md:[&>button]:after:absolute max-md:[&>button]:after:inset-x-0 max-md:[&>button]:after:-inset-y-1.5 max-md:[&>button]:after:content-[\'\']';
  return (
    <Card className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-3 p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full lg:w-auto lg:min-w-[260px] lg:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-2" aria-hidden />
          <Input type="search" aria-label={f.search} placeholder={f.searchPh} value={query}
            className="pr-11 pl-9 [&::-webkit-search-cancel-button]:appearance-none"
            onChange={(e) => { setQuery(e.target.value); update({ ...state, search: e.target.value }); }} />
          {query && (
            <button type="button" aria-label={f.clearSearch} onClick={() => { setQuery(''); update({ ...state, search: '' }); }}
              className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-full text-text-2 outline-none hover:bg-fill focus-visible:ring-3 focus-visible:ring-ring/50 max-md:after:absolute max-md:after:-inset-1.5">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-3 lg:flex-none">
          <div className="-my-1.5 min-w-0 flex-1 overflow-x-auto py-1.5 [scrollbar-width:none] max-md:pr-4 max-md:[mask-image:linear-gradient(to_right,#000_85%,transparent)]">
            <ToggleChips label={f.smart} value={state.smart} onChange={(v) => update({ ...state, smart: v })} className={cn('flex-nowrap', chipHit)}
              options={SMART.map((v) => ({ value: v, label: f.smarts[v] }))} />
          </div>
          <FilterPanel label={f.more} countLabel={f.moreCount} clearLabel={f.clearPanel} count={moreFilterCount(state)} onClear={clearPanel} className="shrink-0">{panel}</FilterPanel>
        </div>
      </div>
      <FilterTags tags={tags} onClearAll={() => update(clearSubFilters(state))} />
      <div className="grid gap-3 border-t border-sep pt-3 md:flex md:items-center">
        <div className="grid grid-cols-2 gap-3 md:flex">
          {/* 成本墙按月均权重排、日历按日期排，排序只作用于列表与来源泳道；切走再切回时排序仍在网址里 */}
          {(view === 'list' || view === 'source') && (
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[14px] text-text-2 max-sm:hidden" aria-hidden>{f.sort}</span>
              <Select aria-label={f.sort} className="min-w-0 md:w-[168px]" value={state.sort} onValueChange={(v) => update({ ...state, sort: v as SubViewState['sort'] })}
                items={SORTS.map((v) => ({ value: v, label: f.sorts[v] }))} />
            </div>
          )}
          {view === 'list' && (
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[14px] text-text-2 max-sm:hidden" aria-hidden>{f.group}</span>
              <Select aria-label={f.group} className="min-w-0 md:w-[152px]" value={state.group} onValueChange={(v) => update({ ...state, group: v as SubViewState['group'] })}
                items={GROUPS.map((v) => ({ value: v, label: f.groups[v] }))} />
            </div>
          )}
        </div>
        <Segmented label={f.view} value={view} onChange={onView} className="w-full md:ml-auto md:w-auto max-md:[&>button]:min-h-11"
          options={VIEWS.map((v) => {
            const Icon = VIEW_ICONS[v];
            return { value: v, label: <span className="inline-flex items-center justify-center gap-1.5"><Icon className="size-4 max-sm:hidden" aria-hidden />{f.views[v]}</span> };
          })} />
      </div>
    </Card>
  );
}

// 桌面各行共用一套列宽（子网格）：图标、名称、分类（宽屏）、来源、下次扣费、金额、状态标签、已支付
const COLS = 'md:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_auto_auto] lg:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_auto_auto]';
const SUB = 'md:col-span-full md:grid md:grid-cols-subgrid';

/** 精炼列表：按所选方式分组，组头显示条数与组内月均并可折叠 */
function SubList({ items, state, today, accounts, catList, onOpen }: { items: Subscription[]; state: SubViewState; today: string; accounts: Account[]; catList: Parameters<typeof groupSubscriptions>[2]; onOpen: OpenPreview }) {
  const l = s.list;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = groupSubscriptions(items, state.group, catList);
  if (state.group === 'status') groups.sort((a, b) => STATUS_ORDER.indexOf(a.key) - STATUS_ORDER.indexOf(b.key));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const toggle = (key: string) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  return (
    <Card className="px-5 pt-4 pb-2">
      <div className="flex items-center justify-between gap-3 pb-3 text-[14px] text-text-2">
        <span className="num"><span className="font-semibold text-text">{items.length}</span> {l.topline}</span>
        <span className="max-sm:hidden">{f.sortNotes[state.sort]}</span>
      </div>
      <div className={cn('md:grid md:gap-x-4', COLS)}>
        <div className={cn('hidden border-t border-sep py-2.5 text-[13px] font-medium text-text-2', SUB)} aria-hidden>
          <span className="col-span-2">{l.columns.sub}</span>
          <span className="hidden lg:block">{l.columns.category}</span>
          <span>{l.columns.source}</span>
          <span>{l.columns.next}</span>
          <span>{l.columns.amount}</span>
          <span className="col-span-2">{l.columns.status}</span>
        </div>
        {groups.map((g) => {
          const key = `${state.group}:${g.key}`;
          const open = !collapsed.has(key);
          return <Group key={key} label={g.label} count={g.items.length} monthly={g.monthlyCNY} open={open} onToggle={() => toggle(key)}>
            {g.items.map((x) => <SubRow key={x.id} x={x} today={today} account={accountMap.get(x.accountId)} onOpen={onOpen} />)}
          </Group>;
        })}
      </div>
    </Card>
  );
}

function Group({ label, count, monthly, open, onToggle, children }: { label: string; count: number; monthly: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <section className={SUB} aria-label={label}>
      <div className="-mx-5 bg-inset px-5 md:col-span-full">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}
          className="flex min-h-12 w-full items-center justify-between gap-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <span className="flex min-w-0 items-center gap-2 text-[15px] font-semibold">
            <ChevronDown className={cn('size-4 shrink-0 text-text-2 transition-transform duration-150', !open && '-rotate-90')} aria-hidden />
            <span className="truncate">{label}</span>
            <span className="num font-medium text-text-2">{count}</span>
          </span>
          <span className="flex shrink-0 items-baseline gap-2 text-[13px] text-text-2">{s.list.subtotal}<Money value={monthly} className="text-[15px] font-semibold text-text" /></span>
        </button>
      </div>
      <ul id={id} hidden={!open} className={SUB}>{children}</ul>
    </section>
  );
}

function SubRow({ x, today, account, onOpen }: { x: Subscription; today: string; account?: Account; onOpen: OpenPreview }) {
  const progress = today ? cycleProgress(x, today) : null;
  const hint = dueHint(x, today);
  const bar = x.next?.tone === 'warning' ? 'bg-warn' : x.status === 'active' ? 'bg-accent-c' : 'bg-text-2/45';
  const progressBar = progress != null && (
    <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-fill" aria-hidden>
      <span className={cn('block h-full rounded-full', bar)} style={{ width: `${Math.max(progress, progress > 0 ? 4 : 0)}%` }} />
    </span>
  );
  return (
    // 整行可点开预览：名称链接用 ::after 铺满整行；行内「已支付 / 撤销」是链接的兄弟元素、浮在上层，点它不打开预览
    <li className={cn('relative border-t border-sep', SUB)}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3.5 md:col-span-full md:grid-cols-subgrid">
        <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={40} />
        <span className="grid min-w-0">
          <SubLink id={x.id} name={x.name} onOpen={onOpen} className="truncate text-[16px] font-medium outline-none after:absolute after:inset-0 after:rounded-[14px] after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50" />
          <span className="num truncate text-[14px] text-text-2">{x.cycleLabel} · {x.priceLabel}</span>
        </span>
        <span className="hidden min-w-0 lg:block"><span className="inline-flex max-w-full rounded-full bg-fill px-2.5 py-0.5 text-[13px] font-medium"><span className="truncate">{x.categoryName || s.uncategorized}</span></span></span>
        <span className="hidden min-w-0 md:grid">
          <span className="truncate text-[15px]">{x.accountName}</span>
          <span className="num truncate text-[13px] text-text-2">{account?.last4 ? t.ui.controls.tail(account.last4) : account ? t.accountType[account.type] : ''}</span>
        </span>
        {/* 下次扣费与周期进度：手机上放在名称下方第二行，桌面单独一列 */}
        <span className="col-start-2 row-start-2 min-w-0 max-md:w-28 md:col-start-auto md:row-start-auto">
          {x.next ? (
            <>
              <span className="num flex items-baseline justify-between gap-2 text-[14px] md:text-[15px]"><span className="truncate">{md(x.next.due)}</span><span className="shrink-0 text-[13px] text-text-2 max-md:hidden">{weekday(x.next.due)}</span></span>
              {progressBar}
              <span className="num mt-1 block truncate text-[13px] text-text-2">{hint}</span>
            </>
          ) : <span className="text-[15px] text-text-2">—</span>}
        </span>
        <span className="hidden min-w-0 md:grid">
          <span className="num text-[15px] font-semibold">{s.monthly(formatMoney(x.monthlyCNY))}</span>
          <span className="num text-[13px] text-text-2">{s.yearly(formatMoney(x.yearlyCNY))}</span>
        </span>
        {/* 手机上两个标签上下叠放，给名称留出宽度 */}
        <span className="col-start-3 row-start-1 flex flex-col items-end gap-1 md:col-start-auto md:row-start-auto md:flex-row md:flex-wrap md:justify-start md:gap-1.5">
          {/* 扣费中的订阅只显示这一期的状态；不续费、已退订或没有下一期时显示订阅本身的状态 */}
          {(x.status !== 'active' || !x.next) && <StatusTag tone="neutral" label={x.statusLabel} status={x.status} />}
          {x.next && <PeriodTag v={x.next} />}
        </span>
        {/* 手机上「已支付 / 撤销」在第二行靠右；桌面单独一列，没有按钮的行留空占位让各列对齐 */}
        <MarkPaidToggle v={x.next} className="col-start-3 row-start-2 justify-self-end md:col-start-auto md:row-start-auto" placeholder="hidden md:block" />
      </div>
    </li>
  );
}
