import { useState } from 'react';
import { Link } from 'react-router';
import { Ban, ChevronRight, Pencil } from 'lucide-react';
import { cn } from 'cn';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState, ErrorState, Money, PeriodTag, SkeletonRows, SubIcon, md, mdw } from '@/components/common';
import { useDesktop } from '@/components/filters';
import { MarkPaidToggle } from '@/components/MarkPaid';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { SubStatusActions } from '@/pages/SubscriptionDetail';
import { SubTag } from '@/pages/SubscriptionViews';
import { ApiError } from '@/lib/api';
import { formatMoney, t } from '@/lib/i18n';
import { useSubscription } from '@/lib/queries';
import { dueHint, recentPeriods } from '@/lib/subscription-view';
import type { Account, SubscriptionDetail } from '@/lib/types';

const p = t.ui.subs.preview;
const d = t.ui.subDetail;
// 抽屉的毛玻璃底比卡片略灰：次要文字用 14px（13px 的 --text-2 在浅色玻璃上只有约 4.3–4.5:1）
// 手机上快捷操作是 32px 的 sm 按钮：伪元素上下各扩 8px（按钮有 1px 边框，从内边距框算起）到 46px，视觉大小不变
const HIT = "max-md:[&>button]:relative max-md:[&>button]:after:absolute max-md:[&>button]:after:inset-x-0 max-md:[&>button]:after:-inset-y-2 max-md:[&>button]:after:content-['']";

/**
 * 订阅预览抽屉：桌面从右侧滑出、手机从底部升起（Animate UI 按 data-side 滑入，减少动效时只淡入淡出）。
 * 打开时按需取订阅详情；Esc、点遮罩、关闭按钮都会关闭，关闭后焦点回到 returnFocus 给的触发项
 */
export function SubscriptionPreview({ id, today, accounts, onClose, returnFocus }: { id: string; today: string; accounts: Account[]; onClose: () => void; returnFocus: () => HTMLElement | null }) {
  const desktop = useDesktop();
  return (
    <Dialog open={!!id} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-side={desktop ? 'right' : 'bottom'} finalFocus={() => returnFocus() ?? true}
        // 抽屉里再打开编辑或退订确认时（Base UI 不给嵌套弹窗画遮罩），抽屉自己压暗一层，分清哪个是当前层
        className="flex flex-col gap-0 overflow-hidden p-0 after:pointer-events-none after:absolute after:inset-0 after:z-20 after:hidden after:rounded-[inherit] after:bg-black/25 after:content-[''] data-[nested-dialog-open]:after:block dark:after:bg-black/50 max-md:max-h-[88dvh] max-md:pb-0 md:top-3 md:right-3 md:bottom-3 md:left-auto md:max-h-none md:w-[420px] md:max-w-none md:translate-x-0 md:translate-y-0">
        {id && <PreviewBody id={id} today={today} accounts={accounts} />}
      </DialogContent>
    </Dialog>
  );
}

function PreviewBody({ id, today, accounts }: { id: string; today: string; accounts: Account[] }) {
  const q = useSubscription(id);
  if (q.isError) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="p-5 pt-14">
        <DialogTitle className="sr-only">{p.title}</DialogTitle>
        {gone ? <EmptyState icon={Ban} title={d.notFound} className="py-8" /> : <ErrorState error={q.error} title={p.failed} onRetry={() => q.refetch()} className="py-8" />}
      </div>
    );
  }
  if (!q.data) {
    return (
      <div className="p-5 pt-14" aria-busy>
        <DialogTitle className="sr-only">{p.title}</DialogTitle>
        <SkeletonRows rows={5} />
      </div>
    );
  }
  return <Preview x={q.data} today={today} account={accounts.find((a) => a.id === q.data.accountId)} />;
}

function Preview({ x, today, account }: { x: SubscriptionDetail; today: string; account?: Account }) {
  const [edit, setEdit] = useState(false);
  const recent = recentPeriods(x.periods, today);
  const tail = account?.last4 ? t.ui.subs.sources.tail(account.last4) : account ? t.accountType[account.type] : '';
  const facts = [
    { label: p.next, value: x.next ? mdw(x.next.due) : d.noNext, sub: x.next ? dueHint(x, today) : '' },
    { label: p.source, value: x.accountName, sub: tail },
    { label: p.monthly, value: <Money value={x.status === 'cancelled' ? 0 : x.monthlyCNY} />, sub: '' },
    { label: p.yearly, value: <Money value={x.status === 'cancelled' ? 0 : x.yearlyCNY} />, sub: '' },
  ];
  return (
    <>
      {/* 内容区单独滚动，底部快捷操作始终在抽屉里看得到 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-4">
        <div className="flex items-center gap-4 pr-10">
          <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={56} />
          <div className="grid min-w-0 gap-1">
            <DialogTitle className="truncate text-[19px] leading-tight font-semibold">{x.name}</DialogTitle>
            <p className="num truncate text-[14px] text-text-2">{x.categoryName || t.ui.subs.uncategorized} · {x.cycleLabel} · {x.priceLabel}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <SubTag x={x} />
        </div>
        {x.status === 'no-renew' && x.endsOn && <p className="mt-3 rounded-inner bg-fill px-3 py-2 text-[14px] text-text-2">{d.endsOn(md(x.endsOn))}</p>}

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-sep pt-4">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-[14px] text-text-2">{f.label}</dt>
              <dd className="num mt-0.5 truncate text-[16px] font-semibold">{f.value}</dd>
              {f.sub && <dd className="num truncate text-[14px] text-text-2">{f.sub}</dd>}
            </div>
          ))}
        </dl>

        <section className="mt-5 border-t border-sep pt-4" aria-label={p.recent}>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-[14px] font-medium text-text-2">{p.recent}</h3>
            {x.periods.length > 0 && <span className="num text-[14px] text-text-2">{p.recentMore(x.periods.length)}</span>}
          </div>
          {recent.length ? (
            <ul className="mt-1">
              {recent.map((v) => (
                <li key={v.id} className="flex min-h-12 items-center justify-between gap-3 border-t border-sep py-2 first:border-t-0">
                  <span className="grid min-w-0">
                    <span className="num text-[15px] font-medium">{mdw(v.due)}</span>
                    <span className="num truncate text-[14px] text-text-2">{d.expected(formatMoney(v.expected, v.currency))}</span>
                  </span>
                  <PeriodTag v={v} />
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-[14px] text-text-2">{p.noPeriods}</p>}
        </section>
      </div>

      <div className="flex shrink-0 flex-col gap-2 border-t border-sep px-5 pt-3 pb-4 max-md:pb-[max(16px,env(safe-area-inset-bottom))]">
        <div className={cn('flex flex-wrap gap-2', HIT)}>
          <MarkPaidToggle v={x.next} refresh={['ledger', 'sub', x.id]} />
          <Button size="sm" variant="secondary" onClick={() => setEdit(true)}><Pencil aria-hidden />{d.edit}</Button>
          <SubStatusActions x={x} size="sm" />
        </div>
        <Link to={`/subscriptions/${x.id}`} className={cn(buttonVariants({ variant: 'secondary' }), 'w-full justify-between max-md:h-11')}>
          {p.full}<ChevronRight aria-hidden />
        </Link>
      </div>
      {/* 编辑弹窗挂在抽屉里面：叠在抽屉之上，关掉后回到抽屉 */}
      <SubscriptionFormDialog open={edit} onOpenChange={setEdit} edit={x} />
    </>
  );
}
