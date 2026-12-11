import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays, ChevronLeft, ChevronRight, CreditCard, Landmark, Sparkles, Wallet } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Money, PeriodTag, StatusTag, SubIcon, md, weekday } from '@/components/common';
import { MarkPaidToggle } from '@/components/MarkPaid';
import { formatMoney, t } from '@/lib/i18n';
import { annualPeaks, bentoSubscriptions, calendarCells, dueHint, forecastMonth, forecastYear, sourceLanes } from '@/lib/subscription-view';
import type { Account, Subscription } from '@/lib/types';
import { addMonths } from '@shared/dates.ts';

const s = t.ui.subs;
const pct = (n: number) => `${n.toFixed(1)}%`;

/** 一个标签：扣费中且有下一期时显示这一期的状态，其余显示订阅本身的状态 */
export function SubTag({ x }: { x: Subscription }) {
  return x.status === 'active' && x.next ? <PeriodTag v={x.next} /> : <StatusTag tone="neutral" label={x.statusLabel} status={x.status} />;
}
// 名称链接用 ::after 铺满所在的卡片或行（容器 relative）；行内按钮是兄弟元素、浮在上层，点它不打开预览
const stretched = "outline-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50";

/** 打开预览抽屉：订阅 id 与被点的链接（关闭后焦点回到它） */
export type OpenPreview = (id: string, trigger: HTMLElement) => void;
/**
 * 订阅名称链接：普通点击打开预览抽屉；地址仍指向完整详情页，按住 ⌘ / Ctrl / Shift 或中键时照浏览器默认在新标签或新窗口打开。
 * data-sub-link 让抽屉关闭时在触发项被重新渲染后仍找得到它
 */
export function SubLink({ id, name, onOpen, className }: { id: string; name: string; onOpen: OpenPreview; className?: string }) {
  return (
    <Link to={`/subscriptions/${id}`} data-sub-link={id} aria-haspopup="dialog" className={className}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen(id, e.currentTarget);
      }}>{name}</Link>
  );
}

/** 成本 Bento 墙：按月均权重排，前两张有支出的大卡跨两列 */
export function BentoView({ items, today, onOpen }: { items: Subscription[]; today: string; onOpen: OpenPreview }) {
  const b = s.bento;
  return (
    <ul className="grid grid-flow-dense grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label={s.filter.views.bento}>
      {bentoSubscriptions(items).map(({ subscription: x, columns, percent }) => {
        const big = columns === 2;
        return (
          <li key={x.id} className={cn('card relative flex min-w-0 flex-col overflow-hidden p-5', big && 'sm:col-span-2 md:p-6')}>
            {/* 大卡右上角一团极淡的蓝色微光，只做氛围，不承载信息 */}
            {big && <span className="pointer-events-none absolute -top-1/2 -right-[15%] h-full w-3/4 rounded-full bg-[radial-gradient(circle,var(--accent-soft),transparent_68%)]" aria-hidden />}
            <div className="relative flex items-start justify-between gap-3">
              <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={big ? 60 : 48} />
              <SubTag x={x} />
            </div>
            <div className="relative mt-4 grid min-w-0">
              <SubLink id={x.id} name={x.name} onOpen={onOpen} className={cn('truncate font-semibold', big ? 'text-[19px]' : 'text-[16px]', stretched)} />
              <span className="truncate text-[13px] text-text-2">{x.categoryName || s.uncategorized} · {x.cycleLabel}</span>
            </div>
            <p className="relative mt-auto flex items-baseline gap-1 pt-5">
              <Money value={x.status === 'cancelled' ? 0 : x.monthlyCNY} className={cn('leading-none font-bold tracking-tight', big ? 'text-[clamp(28px,2.6vw,36px)]' : 'text-[26px]')} />
              <span className="text-[13px] text-text-2">{b.perMonth}</span>
            </p>
            <div className="relative mt-3 flex items-center gap-3">
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-fill" aria-hidden>
                <span className="block h-full rounded-full bg-chart-expense" style={{ width: `${percent}%` }} />
              </span>
              <span className="num text-[13px] text-text-2"><span className="sr-only">{b.share('')}</span>{pct(percent)}</span>
            </div>
            {/* 底栏固定两行高：没有下一期的卡也和同排卡片的金额、进度条对齐 */}
            <div className="relative mt-4 flex min-h-[58px] items-center justify-between gap-3 border-t border-sep pt-3">
              <span className="grid min-w-0">
                <span className="num truncate text-[14px] font-semibold">{x.next ? `${md(x.next.due)} ${weekday(x.next.due)}` : b.noNext}</span>
                {x.next && <span className="num truncate text-[13px] text-text-2">{dueHint(x, today)}</span>}
              </span>
              <MarkPaidToggle v={x.next} className="shrink-0" />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** 续费日历 & 年付节奏：月份在网址里（state.month），选中的日期只在本页 */
export function CalendarView({ items, today, month, onMonth, onOpen }: { items: Subscription[]; today: string; month: string; onMonth: (m: string) => void; onOpen: OpenPreview }) {
  const c = s.calendar;
  const days = useMemo(() => new Map(forecastMonth(items, month).map((d) => [d.date, d])), [items, month]);
  const year = month.slice(0, 4);
  const months = useMemo(() => forecastYear(items, Number(year)), [items, year]);
  const peaks = new Set(annualPeaks(months));
  // 默认选中：今天在这个月就选今天，否则选这个月第一个有扣费的日子，再没有就选 1 日
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked?.startsWith(month) ? picked
    : today.startsWith(month) ? today
    : [...days.values()].find((d) => d.items.length)?.date ?? `${month}-01`;
  const day = days.get(selected);
  const go = (m: string, date: string | null = null) => { setPicked(date); onMonth(m); };
  const charged = new Set([...days.values()].flatMap((d) => d.items.map((i) => i.subscription.id))).size;
  const max = Math.max(1, ...months.map((m) => m.totalCNY));
  const current = months.find((m) => m.month === month);
  const navBtn = 'size-11 md:size-9 rounded-[10px]';
  // 手机上节奏条横向滚动：选中的月份滚到可见处（只改滚动容器的 scrollLeft，不动页面纵向位置）
  const rhythmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = rhythmRef.current;
    const col = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (box && col && box.scrollWidth > box.clientWidth) box.scrollLeft = col.offsetLeft - (box.clientWidth - col.offsetWidth) / 2;
  }, [month]);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <Card className="p-3 sm:p-5" aria-label={c.label}>
        <div className="mb-3 flex items-center justify-between gap-3 px-1">
          <h2 className="flex min-w-0 items-baseline gap-2">
            <span className="text-[19px] font-semibold whitespace-nowrap">{t.date.ym(month)}</span>
            <span className="num truncate text-[13px] text-text-2">{c.count(charged)}</span>
          </h2>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="secondary" size="icon" className={navBtn} aria-label={c.prev} onClick={() => go(addMonths(month, -1))}><ChevronLeft aria-hidden /></Button>
            <Button variant="secondary" className="h-11 rounded-[10px] px-3 md:h-9" onClick={() => go(today.slice(0, 7), today)}>{c.today}</Button>
            <Button variant="secondary" size="icon" className={navBtn} aria-label={c.next} onClick={() => go(addMonths(month, 1))}><ChevronRight aria-hidden /></Button>
          </div>
        </div>
        <div className="grid grid-cols-7 pb-1 text-center text-[13px] font-medium text-text-2" aria-hidden>
          {c.weekdays.map((w) => <span key={w} className="py-1">{w}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
          {calendarCells(month).map((date, i) => {
            if (!date) return <span key={`blank-${i}`} aria-hidden />;
            const d = days.get(date)!;
            const isToday = date === today;
            const on = date === selected;
            const total = formatMoney(d.totalCNY);
            return (
              <button key={date} type="button" aria-pressed={on} onClick={() => setPicked(date)}
                aria-label={`${c.dayAria(`${md(date)} ${weekday(date)}`, d.items.length, total)}${isToday ? `，${c.todayMark}` : ''}`}
                className={cn('flex min-h-16 min-w-0 flex-col items-center rounded-[10px] border border-transparent px-0.5 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-[88px] sm:items-start sm:p-2',
                  on ? 'border-accent-c/40 bg-accent-soft' : d.items.length ? 'bg-inset hover:bg-fill' : 'hover:bg-fill')}>
                {/* 今天沿用月历规范：蓝色加粗数字 + 下方 4px 圆点；选中为蓝底白字圆，圆点变白 */}
                <span className={cn('num relative grid size-7 shrink-0 place-items-center rounded-full text-[14px] font-semibold',
                  on && 'bg-accent-c text-white', !on && isToday && 'font-bold text-accent-text')}>
                  {Number(date.slice(8))}
                  {isToday && <span className={cn('absolute bottom-0.5 size-1 rounded-full', on ? 'bg-white' : 'bg-accent-c')} aria-hidden />}
                </span>
                {d.items.length > 0 && (
                  <>
                    <span className="mt-1 flex items-center" aria-hidden>
                      {d.items.slice(0, 2).map((it, k) => (
                        <span key={it.subscription.id} className={cn('rounded-[7px] ring-2 ring-card', k > 0 && '-ml-1.5', k > 0 && 'max-sm:hidden')}>
                          <SubIcon name={it.subscription.name} icon={it.subscription.icon} categoryName={it.subscription.categoryName} size={22} />
                        </span>
                      ))}
                      {d.items.length > 2 && <span className={cn('num ml-1 text-[13px] font-medium max-sm:hidden', on ? 'text-text' : 'text-text-2')}>+{d.items.length - 2}</span>}
                      {d.items.length > 1 && <span className={cn('num ml-0.5 text-[13px] font-medium sm:hidden', on ? 'text-text' : 'text-text-2')}>+{d.items.length - 1}</span>}
                    </span>
                    {/* 手机格子窄：合计用紧凑写法 */}
                    <span className={cn('num mt-auto block w-full truncate pt-1 text-[13px] max-sm:hidden', on ? 'text-text' : 'text-text-2')}>{total}</span>
                    <span className={cn('num mt-auto block w-full truncate pt-0.5 text-center text-[13px] sm:hidden', on ? 'text-text' : 'text-text-2')}>{c.compact(Math.round(d.totalCNY / 100))}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      <Card className="p-5" aria-label={c.detailLabel}>
        <h2 className="num text-[19px] font-semibold">{c.date(selected)}</h2>
        <p className="num mt-1 text-[14px] text-text-2">{day?.items.length ? c.detailSub(weekday(selected), day.items.length, formatMoney(day.totalCNY)) : c.detailNone(weekday(selected))}</p>
        {day?.items.length ? (
          <ul className="mt-3">
              {day.items.map(({ subscription: x, amount, amountCNY, trial }) => {
                const isNext = x.next?.due === selected;
                return (
                  <li key={x.id} className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[14px] border-t border-sep py-3 first:border-t-0">
                    <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={40} />
                    <span className="grid min-w-0">
                      <SubLink id={x.id} name={x.name} onOpen={onOpen} className={cn('truncate text-[16px] font-medium', stretched)} />
                      <span className="truncate text-[13px] text-text-2">{x.accountName} · {x.cycleLabel}{trial ? ` · ${c.trial}` : ''}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1.5">
                      <span className="grid justify-items-end">
                        <Money value={amountCNY} className="text-[15px] font-semibold" />
                        {x.currency !== 'CNY' && <Money value={amount} currency={x.currency} className="text-[13px] text-text-2" />}
                      </span>
                      {/* 计划日就是下一期时才能标记；标记后下一期换走，按钮自己记着这一期，原位换成「撤销」 */}
                      <MarkPaidToggle v={isNext ? x.next : null} />
                      {isNext && !x.next!.canMarkPaid && <PeriodTag v={x.next!} />}
                    </span>
                  </li>
                );
              })}
          </ul>
        ) : <EmptyState icon={CalendarDays} title={c.emptyTitle} lead={c.emptyLead} className="py-8" />}
        {/* 月历格里的合计与这里的金额都是计划金额：不论选中哪天都标明口径 */}
        <p className="mt-2 border-t border-sep pt-3 text-[13px] text-text-2">{c.planNote}</p>
      </Card>

      <Card className="p-5 lg:col-span-2" aria-label={s.rhythm.title(year)}>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h2 className="text-[19px] font-semibold">{s.rhythm.title(year)}</h2>
            {current && <p className="num mt-1 text-[14px] text-text-2">{s.rhythm.selected(c.month(month), formatMoney(current.totalCNY))}</p>}
          </div>
          <p className="num text-[14px] text-text-2">{s.rhythm.total} <Money value={months.reduce((sum, m) => sum + m.totalCNY, 0)} className="text-[17px] font-semibold text-text" /></p>
        </div>
        {/* 手机上每列至少 44px 宽（点击区），放不下 12 列就横向滚动，右侧渐隐提示还能滑 */}
        <div ref={rhythmRef} className="-mx-5 mt-4 overflow-x-auto px-5 [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,#000_88%,transparent)]">
        <div className="min-w-[600px] sm:min-w-0">
        <div className="grid h-40 grid-cols-12 items-end gap-1 border-b border-sep sm:gap-2">
          {months.map((m) => {
            const on = m.month === month;
            const peak = peaks.has(m.month);
            const label = c.month(m.month);
            return (
              <button key={m.month} type="button" aria-pressed={on} aria-label={s.rhythm.monthAria(label, formatMoney(m.totalCNY), peak)} onClick={() => go(m.month)}
                className={cn('flex h-full min-w-0 flex-col items-center justify-end rounded-t-[10px] pt-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50', on ? 'bg-fill' : 'hover:bg-fill')}>
                {/* 年付高峰不只靠颜色：柱顶多一个图标 + 「年付」 */}
                {peak && <span className="mb-1 flex items-center gap-0.5 text-[13px] font-semibold text-accent-text" aria-hidden><Sparkles className="size-3" />{s.rhythm.peak}</span>}
                <span className={cn('w-[min(28px,70%)] rounded-t-[4px] bg-chart-expense', on ? 'opacity-100' : 'opacity-55')}
                  style={{ height: `${m.totalCNY > 0 ? Math.max(4, (m.totalCNY / max) * 78) : 0}%` }} aria-hidden />
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-12 gap-1 pt-1.5 text-center sm:gap-2" aria-hidden>
          {months.map((m) => <span key={m.month} className={cn('num text-[13px]', m.month === month ? 'font-semibold text-text' : 'text-text-2')}>{c.month(m.month)}</span>)}
        </div>
        </div>
        </div>
        <p className="mt-3 text-[13px] text-text-2">{s.rhythm.legend}</p>
      </Card>
    </div>
  );
}

const SOURCE_ICONS = { cash: Wallet, debit: Landmark, credit: CreditCard, credit_line: CreditCard, platform: Wallet };
/** 付款来源泳道：每个来源一块，顶部迷你卡面头，下面列出绑定的订阅（组内顺序跟随排序） */
export function SourceView({ items, today, accounts, onOpen }: { items: Subscription[]; today: string; accounts: Account[]; onOpen: OpenPreview }) {
  const src = s.sources;
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      {sourceLanes(items).map((lane) => {
        const account = accountMap.get(lane.key);
        const Icon = SOURCE_ICONS[account?.type ?? 'platform'];
        return (
          <Card key={lane.key} className="overflow-hidden p-0" aria-label={src.label(lane.label)}>
            {/* 卡面头：--source-face 实底（白字 6.2:1），右下角白色弧形只做卡面质感 */}
            <div className="relative overflow-hidden bg-source-face px-5 py-4 text-white">
              <span className="pointer-events-none absolute -right-12 -bottom-20 size-40 rounded-full bg-source-face-arc" aria-hidden />
              <div className="relative flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-[17px] font-semibold"><Icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{lane.label}</span></h2>
                  {account && <p className="num mt-1 text-[13px] tracking-wide">{account.last4 ? src.tail(account.last4) : account.typeLabel}</p>}
                </div>
                <span className="num inline-flex h-7 shrink-0 items-center rounded-full bg-source-face-chip px-3 text-[13px] font-medium">{src.bound(lane.items.length)}</span>
              </div>
              <div className="relative mt-4 flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[13px]">{src.monthly}</p>
                  <Money value={lane.monthlyCNY} className="mt-0.5 block truncate text-[24px] leading-tight font-bold" />
                </div>
                <div className="shrink-0 text-right">
                  <p className="num text-[13px]">{src.share(pct(lane.percent))}</p>
                  <span className="mt-1.5 ml-auto block h-1 w-20 overflow-hidden rounded-full bg-white/25" aria-hidden>
                    <span className="block h-full rounded-full bg-white" style={{ width: `${lane.percent}%` }} />
                  </span>
                </div>
              </div>
            </div>
            <ul className="px-5 py-1">
              {lane.items.map((sub) => (
                <li key={sub.id} className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[14px] border-t border-sep py-3 first:border-t-0">
                  <SubIcon name={sub.name} icon={sub.icon} categoryName={sub.categoryName} size={40} />
                  <span className="grid min-w-0">
                    <SubLink id={sub.id} name={sub.name} onOpen={onOpen} className={cn('truncate text-[16px] font-medium', stretched)} />
                    <span className="num truncate text-[13px] text-text-2">{sub.priceLabel}{sub.next ? ` · ${md(sub.next.due)} ${dueHint(sub, today)}` : ''}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1.5">
                    <span className="num text-[15px] font-semibold">{s.monthly(formatMoney(sub.status === 'cancelled' ? 0 : sub.monthlyCNY))}</span>
                    <MarkPaidToggle v={sub.next} placeholder="hidden" />
                    {!sub.next?.canMarkPaid && <SubTag x={sub} />}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}
