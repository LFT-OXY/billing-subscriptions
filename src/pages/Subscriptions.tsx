import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, Plus, Repeat } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, EmptyState, ErrorState, Money, PageHeader, PeriodTag, SkeletonRows, StatusTag, SubIcon, mdw } from '@/components/common';
import { MarkPaidButton } from '@/components/MarkPaid';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { formatMoney, t } from '@/lib/i18n';
import { useSubscriptions } from '@/lib/queries';
import type { Subscription } from '@/lib/types';

const s = t.ui.subs;
export function Subscriptions() {
  const [showCancelled, setShowCancelled] = useState(false);
  const q = useSubscriptions(showCancelled);
  const [add, setAdd] = useState(false);
  const items = q.data?.items ?? [];
  const groups: [string, Subscription[]][] = [
    [s.active, items.filter((x) => x.status === 'active')],
    [s.noRenew, items.filter((x) => x.status === 'no-renew')],
    [s.cancelled, items.filter((x) => x.status === 'cancelled')],
  ];
  const costs = q.data?.costs;
  return (
    <>
      <PageHeader title={s.title} subtitle={costs ? s.countActive(costs.count) : ' '} actions={<Button onClick={() => setAdd(true)}><Plus aria-hidden />{s.add}</Button>} />
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={6} /></Card> : !items.length && !showCancelled ? (
        <Card><EmptyState icon={Repeat} title={s.emptyTitle} lead={s.emptyLead} action={<Button onClick={() => setAdd(true)}><Plus aria-hidden />{s.add}</Button>} /></Card>
      ) : (
        <>
          <Card className="mb-6 grid grid-cols-3 p-0 max-sm:grid-cols-1">
            {[[s.perMonth, <Money key="m" value={costs!.monthlyCNY} rolling />], [s.perYear, <Money key="y" value={costs!.yearlyCNY} rolling />], [s.active, <span key="c" className="num">{s.count(costs!.count)}</span>]].map(([label, value], i) => (
              <div key={i} className="border-sep px-5 py-4 sm:[&:not(:first-child)]:border-l max-sm:[&:not(:first-child)]:border-t">
                <p className="text-[14px] text-text-2">{label}</p>
                <p className="mt-1 text-[clamp(22px,2vw,28px)] font-bold">{value}</p>
              </div>
            ))}
          </Card>
          {groups.filter(([, list]) => list.length).map(([label, list]) => (
            <section key={label} className="mb-6">
              <h2 className="mb-2 px-1 text-[15px] font-semibold text-text-2">{label}</h2>
              <Card className="px-5 py-1">
                {/* 桌面各行共用一套列宽（子网格），来源、下次扣费、金额各列上下对齐 */}
                <ul className="md:grid md:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto_auto] md:gap-x-4">{list.map((x) => <SubRow key={x.id} x={x} />)}</ul>
              </Card>
            </section>
          ))}
          <label className="flex items-center gap-2 px-1 text-[15px] text-text-2">
            <Checkbox checked={showCancelled} onCheckedChange={setShowCancelled} />{s.showCancelled}
          </label>
        </>
      )}
      <SubscriptionFormDialog open={add} onOpenChange={setAdd} />
    </>
  );
}

function SubRow({ x }: { x: Subscription }) {
  // 整行可点进详情：名称链接用 ::after 铺满整行；行内「已支付」是链接的兄弟元素、浮在上层，点它不进详情页
  const link = useRef<HTMLAnchorElement>(null);
  return (
    <li className="relative border-t border-sep first:border-t-0 md:col-span-full md:grid md:grid-cols-subgrid">
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 py-3.5 md:col-span-full md:grid-cols-subgrid">
        <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={40} />
        <span className="grid min-w-0">
          <Link ref={link} to={`/subscriptions/${x.id}`} className="truncate text-[16px] font-medium outline-none after:absolute after:inset-0 after:rounded-[14px] after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50">{x.name}</Link>
          <span className="num truncate text-[14px] text-text-2">{x.cycleLabel} · {x.priceLabel}</span>
        </span>
        <span className="hidden min-w-0 md:grid"><span className="text-[13px] text-text-2">{s.account}</span><span className="truncate text-[15px]">{x.accountName}</span></span>
        <span className="hidden min-w-0 md:grid"><span className="text-[13px] text-text-2">{s.next}</span><span className="num truncate text-[15px]">{x.next ? mdw(x.next.due) : '—'}</span></span>
        <span className="hidden min-w-0 md:grid"><span className="num text-[15px]">{s.monthly(formatMoney(x.monthlyCNY))}</span><span className="num text-[13px] text-text-2">{s.yearly(formatMoney(x.yearlyCNY))}</span></span>
        {/* 手机上两个标签上下叠放，给名称留出宽度 */}
        <span className="col-start-3 row-start-1 flex flex-col items-end gap-1 md:col-start-auto md:row-start-auto md:flex-row md:flex-wrap md:justify-end md:gap-1.5">
          <StatusTag tone="neutral" label={x.statusLabel} status={x.status} />
          {x.next && <PeriodTag v={x.next} />}
        </span>
        {/* 手机上「已支付」换到第二行靠右，不压住名称和金额；桌面单独一列，没有按钮的行留空占位让各列对齐。标记成功后按钮消失，焦点移到本行链接 */}
        {x.next?.canMarkPaid ? <MarkPaidButton v={x.next} onDone={() => link.current?.focus()} className="col-span-2 col-start-2 mt-1 justify-self-end md:col-span-1 md:col-start-auto md:mt-0" /> : <span className="hidden md:block" />}
        <ChevronRight className="hidden size-4 text-text-2 md:block" aria-hidden />
      </div>
    </li>
  );
}
