import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BarChart3, ChevronDown, Download, Info, Table2, Wallet } from 'lucide-react';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { groupSources, SourceList, sourceSummary } from '@/components/filters';
import { Card, CardTitle, EmptyState, ErrorState, Money, PageHeader, Segmented, SkeletonRows, StatusTag, SubIcon } from '@/components/common';
import { RankBar, RankBars, type RankItem } from '@/components/RankBars';
import { formatMoney, t } from '@/lib/i18n';
import { getAll, setAll } from '@/lib/search-params';
import { useAccounts, useCategoryShare, useSubscriptionCosts, useTrend } from '@/lib/queries';
import type { CategoryShare, SubscriptionCost, SubscriptionCosts, Trend } from '@/lib/types';
import { barPath, TIP_W, tickLabel, tipLeft, trendScale } from '@/lib/trend-scale';
import { BAR_STAGGER_MS, useGrow } from '@/lib/motion';
import { addMonths, monthEnd } from '@shared/dates.ts';

const r = t.ui.reports;
type Month = Trend['months'][number];
const ymParts = (ym: string) => [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))] as const;
const monthTitle = (ym: string) => r.monthFull(...ymParts(ym));
const TOP_CATEGORIES = 5;

// 地址参数：range（12m 或年份）、view（chart / table）、month（选中的月份）；
// 分类占比：kind（income，默认支出）、period（month / last / custom，默认今年）、from 与 to（自选起止）；
// 来源：accountId 可重复出现（多选，不传为全部），只作用于月度收支与分类占比，点分类跳交易页时一并带上；
// 订阅成本：cost（yearly 按年均排，默认月均）；刷新和分享后保持原样。订阅成本的排除勾选只是临时的，不进地址
export function Reports() {
  const [params, setParams] = useSearchParams();
  const range = params.get('range') ?? '12m';
  const sources = getAll(params, 'accountId');
  const q = useTrend(range, sources);
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'range') next.delete('month');
    setParams(next, { replace: true });
  };
  const setSources = (ids: string[]) => setParams(setAll(new URLSearchParams(params), 'accountId', ids), { replace: true });
  const d = q.data;
  const empty = d?.empty;
  // 选了来源、这段范围内没有交易：空状态换成「所选来源没有交易」，来源筛选与时间范围都留着好改
  const sourceEmpty = !!empty && sources.length > 0;
  // 订阅成本加载中或出错时也显示卡片（由它显示骨架或重试），确实没有扣费中的订阅才只留空状态
  const cq = useSubscriptionCosts();
  const hasCosts = !cq.isSuccess || cq.data.items.length > 0;
  const costSort: CostSort = params.get('cost') === 'yearly' ? 'yearly' : 'monthly';
  const onCostSort = (v: CostSort) => set('cost', v === 'monthly' ? null : v);
  const emptyCard = (
    <Card>
      <EmptyState icon={BarChart3} title={r.emptyTitle} lead={r.emptyLead} action={<Link to="/import" className={buttonVariants()}><Download aria-hidden />{r.importBill}</Link>} />
    </Card>
  );
  const [fy, fm] = d ? ymParts(d.months[0].month) : [0, 0];
  const [ty, tm] = d ? ymParts(d.months[11].month) : [0, 0];
  return (
    <>
      <PageHeader title={r.title} subtitle={!d ? ' ' : empty && !sourceEmpty ? r.emptySubtitle : r.subtitle(r.span(fy, fm, ty, tm))}
        // 来源筛选在加载中也留着（勾选时弹层不随重新加载收起），只有确知账本没有交易且没选来源时才不显示
        actions={!(empty && !sources.length) && <>
          <SourceFilter value={sources} onChange={setSources} />
          {d && (!empty || sourceEmpty) && (
            <Segmented label={r.rangeLabel} value={range} onChange={(v) => set('range', v === '12m' ? null : v)}
              options={[{ value: '12m', label: r.last12 }, ...d.years.map((y) => ({ value: String(y), label: r.year(y) }))]} />
          )}
        </>} />
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
        : !d ? <Card><CardTitle>{r.trend}</CardTitle><SkeletonRows rows={5} /></Card>
        : empty && !sourceEmpty ? (
          // 账本还没有交易：空状态只占月度收支与分类占比的位置；订阅成本不依赖交易，有扣费中的订阅时照常显示
          hasCosts ? (
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              {emptyCard}
              <CostCard sort={costSort} onSort={onCostSort} />
            </div>
          ) : emptyCard
        ) : (
          <div className="grid min-w-0 gap-5">
            {/* 所选来源在月度范围内没有交易时只换掉月度收支卡；分类占比按自己的时间段取数、自己判断空 */}
            {sourceEmpty ? (
              <Card>
                <CardTitle>{r.trend}</CardTitle>
                <EmptyState icon={Wallet} title={r.sourcesEmptyTitle} lead={r.sourcesEmptyLead} action={<Button variant="secondary" onClick={() => setSources([])}>{t.ui.controls.clearSources}</Button>} />
              </Card>
            ) : (
              <TrendCard d={d} sources={sources} view={params.get('view') === 'table' ? 'table' : 'chart'} onView={(v) => set('view', v === 'chart' ? null : v)}
                selected={pickMonth(d, params.get('month'))} onSelect={(ym) => set('month', ym)} />
            )}
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              <ShareCard asOf={d.asOf} params={params} set={set} sources={sources} />
              <CostCard sort={costSort} onSort={onCostSort} />
            </div>
            <p className="flex items-start gap-2 px-1 text-[13px] text-text-2"><Info className="mt-0.5 size-4 shrink-0" aria-hidden />{r.basis}</p>
          </div>
        )}
    </>
  );
}

/** 来源筛选：按钮显示摘要（全部来源 / 名称 / 已选 N 个），弹层里是与交易页相同的分组勾选列表；勾选立刻生效 */
function SourceFilter({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const accounts = useAccounts(true);
  const groups = groupSources(accounts.data?.items ?? []);
  const summary = sourceSummary(groups, value);
  return (
    <Popover>
      <PopoverTrigger aria-label={t.ui.controls.labelled(r.sources, summary)}
        className={cn(buttonVariants({ variant: 'secondary' }), 'h-10 max-w-[220px] min-w-0 max-md:h-11')}>
        <Wallet aria-hidden />
        <span className="truncate">{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-text-2" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] p-2">
        <SourceList groups={groups} value={value} onChange={onChange} label={r.sources} />
      </PopoverContent>
    </Popover>
  );
}

/** 跳交易页的地址：带上时段、分类与所选来源 */
const txLink = (from: string, to: string, categoryId: string, sources: string[]) => `/transactions?${setAll(new URLSearchParams({ from, to, categoryId }), 'accountId', sources)}`;

/** 默认选中最近一个已结束的月份；范围里没有已结束的月份时选最后一个月 */
function pickMonth(d: Trend, wanted: string | null) {
  if (wanted && d.months.some((m) => m.month === wanted)) return wanted;
  const cur = d.asOf.slice(0, 7);
  return [...d.months].reverse().find((m) => m.month < cur)?.month ?? d.months[11].month;
}

function TrendCard({ d, sources, view, onView, selected, onSelect }: { d: Trend; sources: string[]; view: 'chart' | 'table'; onView: (v: 'chart' | 'table') => void; selected: string; onSelect: (ym: string) => void }) {
  const partial = d.months.find((m) => m.partial);
  const sel = d.months.find((m) => m.month === selected)!;
  return (
    <Card>
      <CardTitle extra={
        <Segmented label={r.viewLabel} value={view} onChange={onView} options={[
          { value: 'chart', label: <span className="flex items-center gap-1"><BarChart3 className="size-4" aria-hidden />{r.chart}</span> },
          { value: 'table', label: <span className="flex items-center gap-1"><Table2 className="size-4" aria-hidden />{r.table}</span> },
        ]} />
      }>{r.trend}</CardTitle>
      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Stat label={r.expense} value={d.totals.expense} />
        <Stat label={r.income} value={d.totals.income} />
        <Stat label={r.net} value={d.totals.net} />
        <Stat label={r.avgExpense} value={d.totals.avgExpense}
          hint={d.totals.fullMonths ? [r.avgBasis(d.totals.fullMonths), partial && r.avgExcludes(ymParts(partial.month)[1])].filter(Boolean).join(' · ') : undefined} />
      </dl>
      {view === 'chart' ? <TrendChart months={d.months} asOf={d.asOf} selected={selected} onSelect={onSelect} /> : <TrendTable months={d.months} selected={selected} onSelect={onSelect} />}
      <MonthDetail m={sel} asOf={d.asOf} sources={sources} />
    </Card>
  );
}

function Stat({ label, value, hint }: { label: string; value: number | null; hint?: string }) {
  return (
    <div>
      <dt className="text-[14px] text-text-2">{label}</dt>
      <dd>{value == null ? <span className="block text-[clamp(22px,2vw,28px)] leading-tight font-bold">—</span> : <Money value={value} className="block text-[clamp(22px,2vw,28px)] leading-tight font-bold" />}</dd>
      {hint && <dd className="text-[13px] text-text-2">{hint}</dd>}
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function TrendChart({ months, asOf, selected, onSelect }: { months: Month[]; asOf: string; selected: string; onSelect: (ym: string) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const narrow = w < 500;
  const h = narrow ? 200 : 260;
  const pad = { l: 44, r: 8, t: 12, b: 28 };
  const iw = Math.max(0, w - pad.l - pad.r);
  const ih = h - pad.t - pad.b;
  const slot = iw / months.length;
  const bw = Math.max(4, Math.min(14, slot * 0.26));
  // 退款大于支出的月份支出为负，纵轴随之含负值，柱子画在零线以下
  const { ticks, y } = trendScale(months.flatMap((m) => [m.expense, m.income]), pad.t, ih);
  const tip = hover != null ? months[hover] : null;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-[13px] text-text-2">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-chart-expense" aria-hidden />{r.legendExpense}</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-chart-income" aria-hidden />{r.legendIncome}</span>
        <span className="ml-auto">{r.clickHint}</span>
      </div>
      <div ref={ref} className="relative w-full min-w-0" style={{ height: h }}>
        {w > 0 && <>
          <svg width={w} height={h} role="img" aria-label={r.chartAria} className="block">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--sep)" strokeWidth={1} />
                <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" className="num fill-text-2 text-[11px]">{tickLabel(v)}</text>
              </g>
            ))}
            {months.map((m, i) => {
              const cx = pad.l + slot * i + slot / 2;
              const isSel = m.month === selected;
              return (
                <g key={m.month}>
                  <g opacity={isSel || hover === i ? 1 : 0.55} className="transition-opacity duration-150">
                    {isSel && <rect x={pad.l + slot * i + 2} y={pad.t} width={slot - 4} height={ih} rx={10} fill="var(--fill)" />}
                    <Bar id={`${m.month}-expense`} delay={i * BAR_STAGGER_MS} x={cx - bw - 1} base={y(0)} end={y(m.expense)} w={bw} fill="var(--chart-expense)" />
                    <Bar id={`${m.month}-income`} delay={i * BAR_STAGGER_MS} x={cx + 1} base={y(0)} end={y(m.income)} w={bw} fill="var(--chart-income)" />
                  </g>
                  {/* 月份文字不随柱子降透明度，否则对比度不足 4.5:1 */}
                  <text x={cx} y={h - 8} textAnchor="middle" className={cn('num text-[12px]', isSel ? 'fill-text font-semibold' : 'fill-text-2')}>
                    {narrow ? ymParts(m.month)[1] : r.monthShort(ymParts(m.month)[1])}
                  </text>
                </g>
              );
            })}
          </svg>
          {/* 整列是点击和悬停区；用按钮承载，键盘也能选月份 */}
          <div className="absolute top-0 flex" style={{ left: pad.l, width: iw, height: h }}>
            {months.map((m, i) => (
              <button key={m.month} type="button" className="h-full flex-1 rounded-[10px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-pressed={m.month === selected} aria-label={columnLabel(m)}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => onSelect(m.month)} />
            ))}
          </div>
          {tip && <ChartTip m={tip} asOf={asOf} left={tipLeft(pad.l + slot * hover! + slot / 2, slot, w)} />}
        </>}
      </div>
    </div>
  );
}

/** 柱子：从零线画到数值处，负值向下画；长出与高低变化以零线为原点做 scaleY，负值柱因此向下长 */
function Bar({ id, delay, x, base, end, w, fill }: { id: string; delay: number; x: number; base: number; end: number; w: number; fill: string }) {
  const d = barPath(x, base, end, w);
  const ref = useGrow<SVGPathElement>('y', base - end, delay);
  return d ? <path ref={ref} data-bar={id} d={d} fill={fill} style={{ transformBox: 'view-box', transformOrigin: `0 ${base}px` }} /> : null;
}

/** 读屏用的整列说明：月份、支出、收入，金额写法与表格和悬停提示相同 */
export const columnLabel = (m: Month) => r.columnAria(monthTitle(m.month), formatMoney(m.expense), formatMoney(m.income));

export function ChartTip({ m, asOf, left }: { m: Month; asOf: string; left: number }) {
  return (
    <div data-chart-tip className="pointer-events-none absolute top-0 rounded-[12px] bg-card px-3 py-2 text-[13px] shadow-pop hairline" style={{ left, width: TIP_W }}>
      <p className="font-semibold">{monthTitle(m.month)}{m.partial && <span className="font-normal text-text-2"> · {r.asOf(Number(asOf.slice(8)))}</span>}</p>
      <p className="flex justify-between"><span className="text-text-2">{r.legendExpense}</span><Money value={m.expense} /></p>
      <p className="flex justify-between"><span className="text-text-2">{r.legendIncome}</span><Money value={m.income} /></p>
      <p className="flex justify-between"><span className="text-text-2">{r.net}</span><Money value={m.income - m.expense} /></p>
    </div>
  );
}

/** 为零时显示破折号 */
const dash = (v: number, show: ReactNode) => (v ? show : '—');

export function TrendTable({ months, selected, onSelect }: { months: Month[]; selected: string; onSelect: (ym: string) => void }) {
  const c = r.cols;
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="num w-full min-w-[560px] text-[14px]">
        <thead className="text-left text-[13px] text-text-2">
          <tr>{[c.month, c.expense, c.subscription, c.refund, c.income, c.net].map((x, i) => <th key={x} scope="col" className={cn('px-2 py-2 font-medium', i > 0 && 'text-right')}>{x}</th>)}</tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month} aria-selected={m.month === selected} onClick={() => onSelect(m.month)} className={cn('cursor-pointer border-t border-sep', m.month === selected ? 'bg-accent-soft' : 'hover:bg-fill')}>
              <th scope="row" className="px-2 py-2.5 text-left font-normal">
                <button type="button" className="rounded-[6px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={(e) => { e.stopPropagation(); onSelect(m.month); }}>
                  {r.monthShort(ymParts(m.month)[1])}{m.partial && <span className="text-text-2"> · {r.notEnded}</span>}
                </button>
              </th>
              <td className="px-2 text-right"><Money value={m.expense} /></td>
              <td className="px-2 text-right text-text-2"><Money value={m.subscription} /></td>
              <td className="px-2 text-right text-text-2">{dash(m.refund, <Money value={-m.refund} />)}</td>
              <td className="px-2 text-right"><Money value={m.income} /></td>
              <td className="px-2 text-right font-medium"><Money value={m.income - m.expense} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MonthDetail({ m, asOf, sources }: { m: Month; asOf: string; sources: string[] }) {
  const dt = r.detail;
  const from = `${m.month}-01`;
  const to = monthEnd(m.month);
  // 「未分类」没有分类 ID，交易页无法按它筛选，所以不做成链接
  const top: RankItem[] = m.byCategory.filter((c) => c.value > 0).slice(0, TOP_CATEGORIES).map((c) => ({
    key: c.id ?? 'none', label: c.name, value: c.value, to: c.id ? txLink(from, to, c.id, sources) : undefined,
  }));
  return (
    <div data-month-detail className="mt-5 grid gap-5 rounded-inner bg-inset p-4 md:grid-cols-[260px_minmax(0,1fr)]">
      <div>
        <h3 className="text-[17px] font-semibold">{monthTitle(m.month)}{m.partial && <span className="text-[14px] font-normal text-text-2"> · {r.asOf(Number(asOf.slice(8)))}</span>}</h3>
        <dl className="num mt-2 grid gap-1.5 text-[14px]">
          <Row k={dt.expense} v={<Money value={m.expense} />} strong />
          <Row k={dt.subscription} v={<Money value={m.subscription} />} />
          <Row k={dt.refund} v={dash(m.refund, <Money value={-m.refund} />)} />
          <Row k={dt.income} v={<Money value={m.income} />} strong />
        </dl>
        {m.fxFallback && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-warn-text"><Info className="size-3.5 shrink-0" aria-hidden />{dt.fxFallback}</p>}
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-[14px] font-medium text-text-2">{dt.topCategories}</p>
        {top.length ? <RankBars items={top} showPercent={false} labelSize="sm" /> : <p className="py-2 text-[14px] text-text-2">{dt.noExpense}</p>}
      </div>
    </div>
  );
}
const Row = ({ k, v, strong }: { k: string; v: ReactNode; strong?: boolean }) => (
  <div className="flex justify-between gap-3"><dt className="text-text-2">{k}</dt><dd className={cn(strong && 'font-semibold')}>{v}</dd></div>
);

type Period = 'month' | 'last' | 'year' | 'custom';
const PERIODS: Period[] = ['month', 'last', 'year', 'custom'];
/** 时间段对应的起止日期；「本月」「今年」含今天以后的日子，没有交易不影响合计 */
function periodRange(p: Period, asOf: string, from: string | null, to: string | null): [string, string] {
  const ym = asOf.slice(0, 7);
  if (p === 'month') return [`${ym}-01`, monthEnd(ym)];
  if (p === 'last') return [`${addMonths(ym, -1)}-01`, monthEnd(addMonths(ym, -1))];
  if (p === 'year') return [`${asOf.slice(0, 4)}-01-01`, `${asOf.slice(0, 4)}-12-31`];
  return [from || `${ym}-01`, to || asOf];
}

function ShareCard({ asOf, params, set, sources }: { asOf: string; params: URLSearchParams; set: (k: string, v: string | null) => void; sources: string[] }) {
  const sh = r.share;
  const kind = params.get('kind') === 'income' ? 'income' : 'expense';
  const period = (PERIODS as string[]).includes(params.get('period') ?? '') ? (params.get('period') as Period) : 'year';
  const [from, to] = periodRange(period, asOf, params.get('from'), params.get('to'));
  const valid = from <= to;
  const q = useCategoryShare(from, to, kind, sources, valid);
  return (
    <Card data-category-share>
      <CardTitle extra={
        <Segmented label={sh.kindLabel} value={kind} onChange={(v) => set('kind', v === 'expense' ? null : v)}
          options={[{ value: 'expense', label: sh.expense }, { value: 'income', label: sh.income }]} />
      }>{sh.title}</CardTitle>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented label={sh.periodLabel} value={period} onChange={(v) => set('period', v === 'year' ? null : v)}
          options={PERIODS.map((p) => ({ value: p, label: sh[p] }))} />
        {period === 'custom' && (
          <span className="flex items-center gap-1.5">
            <DatePicker aria-label={sh.from} className="w-40" value={from} max={to} onChange={(v) => set('from', v || null)} />
            <span className="text-text-2" aria-hidden>–</span>
            <DatePicker aria-label={sh.to} className="w-40" value={to} min={from} onChange={(v) => set('to', v || null)} />
          </span>
        )}
      </div>
      {!valid ? <p className="py-2 text-[14px] text-warn-text">{sh.invalidRange}</p>
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : !q.data ? <SkeletonRows rows={5} />
        : <ShareBody d={q.data} sources={sources} />}
      <p className="mt-3 text-[13px] text-text-2">{kind === 'expense' ? sh.noteExpense : sh.noteIncome}</p>
    </Card>
  );
}

function ShareBody({ d, sources }: { d: CategoryShare; sources: string[] }) {
  const sh = r.share;
  const link = (id: string) => txLink(d.from, d.to, id, sources);
  // 有子类的大类整行是展开按钮，展开后末尾给「查看整个大类」的链接；
  // 「（未细分）」交易页无法单独筛选（按大类筛会带上子类，金额对不上），和「未分类」一样不做成链接
  const items: RankItem[] = d.categories.map((c) => ({
    key: c.id ?? 'none', label: c.name, value: c.value, to: c.id && !c.children.length ? link(c.id) : undefined,
    allLink: c.id && c.children.length ? { to: link(c.id), label: sh.viewAll(c.name) } : undefined,
    children: c.children.map((s) => ({ key: `${c.id}-${s.id ?? 'undivided'}`, label: s.name, value: s.value, to: s.id ? link(s.id) : undefined })),
  }));
  if (!items.length) return <p className="py-2 text-[14px] text-text-2">{sh.empty(d.kind === 'expense' ? sh.expense : sh.income)}</p>;
  return (
    <>
      <p className="num mb-3 text-[14px] text-text-2">{sh.total} <Money value={d.total} rolling="appear" className="font-semibold text-text" /> · {sh.count(items.length)}</p>
      <RankBars items={items} total={d.total} />
      {d.fxFallback && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-warn-text"><Info className="size-3.5 shrink-0" aria-hidden />{sh.fxFallback}</p>}
    </>
  );
}

type CostSort = 'monthly' | 'yearly';
const COST_KEY = { monthly: 'monthlyCNY', yearly: 'yearlyCNY' } as const;
// 默认只列金额最高的几条，避免与左侧卡片高度相差太多；多出不到 3 条时直接全列
const COST_FOLD = 8;
const mdParts = (iso: string) => [Number(iso.slice(5, 7)), Number(iso.slice(8, 10))] as const;

function CostCard({ sort, onSort }: { sort: CostSort; onSort: (v: CostSort) => void }) {
  const c = r.cost;
  const q = useSubscriptionCosts();
  // 临时排除：只在本页重算合计，不落库、不进地址
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) => setExcluded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  return (
    <Card data-subscription-cost>
      <CardTitle extra={<Segmented label={c.sortLabel} value={sort} onChange={onSort} options={[{ value: 'monthly', label: c.monthly }, { value: 'yearly', label: c.yearly }]} />}>{c.title}</CardTitle>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : !q.data ? <SkeletonRows rows={5} />
        : <CostBody d={q.data} sort={sort} excluded={excluded} onToggle={toggle} onIncludeAll={() => setExcluded(new Set())} />}
      <p className="mt-3 text-[13px] text-text-2">{c.note}</p>
    </Card>
  );
}

function CostBody({ d, sort, excluded, onToggle, onIncludeAll }: { d: SubscriptionCosts; sort: CostSort; excluded: ReadonlySet<string>; onToggle: (id: string) => void; onIncludeAll: () => void }) {
  const c = r.cost;
  const key = COST_KEY[sort];
  const [expanded, setExpanded] = useState(false);
  if (!d.items.length) return <p className="py-2 text-[14px] text-text-2">{c.empty}</p>;
  // 缺少汇率的没有金额，排在最后
  const items = [...d.items].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
  const counted = items.filter((x) => x[key] != null && !excluded.has(x.id));
  const total = counted.reduce((n, x) => n + x[key]!, 0);
  const off = items.filter((x) => !x.missingRate && excluded.has(x.id)).length;
  // 条形共用一把尺子（最大值），排除某行时比例不变
  const max = Math.max(0, ...items.map((x) => x[key] ?? 0));
  const foldable = items.length > COST_FOLD + 2;
  const shown = foldable && !expanded ? items.slice(0, COST_FOLD) : items;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div data-cost-total>
          <p className="text-[14px] text-text-2">{c.total(counted.length, sort === 'yearly')}</p>
          <Money value={total} rolling className="block text-[clamp(28px,2.6vw,36px)] leading-tight font-bold" />
        </div>
        {off > 0 && (
          <p className="text-[14px] text-text-2">{c.excluded(off)} · <button type="button" className="rounded-[6px] font-medium text-accent-text outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={onIncludeAll}>{c.includeAll}</button></p>
        )}
      </div>
      <ul className="grid gap-0.5">
        {shown.map((x) => <CostRow key={x.id} x={x} sort={sort} max={max} included={!excluded.has(x.id)} onToggle={() => onToggle(x.id)} />)}
      </ul>
      {foldable && (
        <Button variant="secondary" className="mt-2 w-full" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? c.collapse : c.expand(items.length)}
          <ChevronDown className={cn('size-4 text-text-2 transition-transform duration-150', expanded && 'rotate-180')} aria-hidden />
        </Button>
      )}
    </>
  );
}

/** 周期 + 扣费日：每月写几日，每年写几月几日，按周、按天只写周期 */
function cycleText(x: SubscriptionCost) {
  const label = t.cycleLabel(x.cycle.every, x.cycle.unit);
  const [m, day] = mdParts(x.startDate);
  if (x.cycle.unit === 'month') return `${label} · ${r.cost.monthDay(day)}`;
  if (x.cycle.unit === 'year') return `${label} · ${r.cost.yearDay(m, day)}`;
  return label;
}

function CostRow({ x, sort, max, included, onToggle }: { x: SubscriptionCost; sort: CostSort; max: number; included: boolean; onToggle: () => void }) {
  const c = r.cost;
  const value = x[COST_KEY[sort]];
  const other = sort === 'yearly' ? x.monthlyCNY : x.yearlyCNY;
  const dim = x.missingRate || !included;
  return (
    <li data-cost-row={x.id} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-1">
      {/* 缺少汇率的本来就不计入合计，不给勾选 */}
      {x.missingRate ? <span aria-hidden /> : (
        <label className="grid size-7 cursor-pointer place-items-center rounded-[8px] hover:bg-fill max-md:-m-2 max-md:size-11">
          <Checkbox checked={included} onCheckedChange={() => onToggle()} aria-label={c.include(x.name)} />
        </label>
      )}
      <Link to={`/subscriptions/${x.id}`} className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-[12px] px-1.5 py-2 outline-offset-2 transition-colors duration-150 hover:bg-fill focus-visible:outline-2">
        <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} className={cn('transition-opacity duration-150', dim && 'opacity-55')} />
        <span className="min-w-0">
          {/* 名称不截断：放不下时状态标签换到下一行 */}
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className={cn('min-w-0 text-[15px] font-medium break-words', dim && 'text-text-2')}>{x.name}</span>
            {x.trial && <StatusTag tone="warning" status="trial" label={c.trial} />}
            {x.endsOn && <StatusTag tone="neutral" label={c.noRenew(...mdParts(x.endsOn))} />}
          </span>
          {value != null && (
            <span className="mt-1 block h-2">
              <RankBar id={x.id} value={value} max={max} dim={dim} />
            </span>
          )}
          <span className="num mt-0.5 block text-[13px] text-text-2">
            {cycleText(x)}{x.fxDate && ` · ${c.fx(x.currency, ...mdParts(x.fxDate))}`}
            {x.missingRate && <span className="text-warn-text"> · {c.missingRate}</span>}
          </span>
        </span>
        <span className={cn('text-right whitespace-nowrap', dim && 'text-text-2')}>
          {value == null ? <span className="block text-[15px] font-semibold">—</span> : <Money value={value} className="block text-[15px] font-semibold" />}
          {other != null && <span className="num block text-[13px] text-text-2">{sort === 'yearly' ? c.perMonth(formatMoney(other)) : c.perYear(formatMoney(other))}</span>}
        </span>
      </Link>
    </li>
  );
}
