import { useState } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { Bot, ChevronRight, CircleHelp, Copy, CreditCard, Download, FileText, Info, PenLine, Plus, RotateCcw, Repeat, TriangleAlert } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardTitle, RollingCount, EmptyState, ErrorState, Money, PageHeader, PeriodTag, SkeletonRows, SubIcon, mdw } from '@/components/common';
import { Wallet } from '@/components/Wallet';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { t } from '@/lib/i18n';
import { EASE_OUT } from '@/lib/motion';
import { useOverview } from '@/lib/queries';
import type { Overview as O, PeriodView } from '@/lib/types';

const o = t.ui.overview;
let enteredOnce = false;

export function Overview() {
  const q = useOverview();
  const [addSub, setAddSub] = useState(false);
  // 第一次进入时的一次出场；之后刷新数据不重播
  const first = !enteredOnce;
  if (q.data) enteredOnce = true;
  const enter = (i: number) => (first ? { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.24, delay: i * 0.04, ease: EASE_OUT } } : {});

  if (q.isError) return <><PageHeader title={o.title} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  const d = q.data;
  return (
    <>
      <PageHeader title={o.title} subtitle={d ? mdw(d.today) : ' '} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <div className="grid gap-5">
          <motion.div {...enter(0)}><UpcomingCard d={d} loading={q.isPending} onAdd={() => setAddSub(true)} /></motion.div>
          <motion.div {...enter(2)}><AttentionCard items={d?.attention} loading={q.isPending} /></motion.div>
          <motion.div {...enter(4)}><RecentCard items={d?.recentChecks} loading={q.isPending} /></motion.div>
        </div>
        <div className="grid gap-5">
          <motion.div {...enter(1)}><DraftsCard d={d} loading={q.isPending} /></motion.div>
          <motion.div {...enter(3)}><MonthCard d={d} loading={q.isPending} /></motion.div>
          <motion.div {...enter(5)}><AccountsCard d={d} loading={q.isPending} /></motion.div>
        </div>
      </div>
      <SubscriptionFormDialog open={addSub} onOpenChange={setAddSub} />
    </>
  );
}

function UpcomingCard({ d, loading, onAdd }: { d?: O; loading: boolean; onAdd: () => void }) {
  if (loading || !d) return <Card><CardTitle>{o.upcoming}</CardTitle><SkeletonRows rows={4} /></Card>;
  if (!d.subscriptionCount) {
    return (
      <Card>
        <CardTitle>{o.upcoming}</CardTitle>
        <EmptyState icon={Repeat} title={o.noSubsTitle} lead={o.noSubsLead} action={<Button onClick={onAdd}><Plus aria-hidden />{o.addSub}</Button>} />
      </Card>
    );
  }
  const more = d.upcoming.length > 6 ? d.upcoming.length - 5 : 0;
  return (
    <Card>
      <CardTitle>{o.upcoming}</CardTitle>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_230px]">
        <div className="max-md:order-2">
          {d.upcoming.length ? (
            <div className="rounded-[20px] bg-inset p-3 pb-5"><Wallet items={d.upcoming} /></div>
          ) : (
            <p className="rounded-[20px] bg-inset px-4 py-8 text-center text-[15px] text-text-2">{o.noUpcoming}</p>
          )}
          {more > 0 && (
            <Link to="/subscriptions" className="mt-3 inline-flex h-9 items-center gap-1 rounded-ctl px-3 text-[15px] font-semibold text-accent-text hover:bg-accent-soft">
              {t.ui.common.moreCount(more)}<ChevronRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
        <div className="md:border-l md:border-sep md:pl-6 max-md:order-1 max-md:flex max-md:items-end max-md:justify-between max-md:gap-3">
          <div>
            <p className="text-[14px] text-text-2">{o.next30}</p>
            <Money value={d.upcomingTotal} rolling className="mt-1 block text-[clamp(28px,2.6vw,36px)] leading-tight font-bold" />
            <p className="num mt-1 text-[14px] text-text-2">{o.countOf(d.upcoming.length)}</p>
            <p className="mt-3 text-[13px] text-text-2 max-md:hidden">{o.fxNote}</p>
          </div>
          <Link to="/subscriptions" className={buttonVariants({ variant: 'secondary', className: 'md:mt-5 md:w-full' })}>{o.allSubs}<ChevronRight aria-hidden /></Link>
        </div>
      </div>
    </Card>
  );
}

function PeriodRow({ v }: { v: PeriodView }) {
  return (
    <li className="border-t border-sep first:border-t-0">
      <Link to={`/subscriptions/${v.subscriptionId}`} className="flex items-center gap-3 py-3 hover:bg-transparent">
        <SubIcon name={v.name} icon={v.icon} size={34} />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-[16px] font-medium">{v.name}</span>
          <span className="num truncate text-[14px] text-text-2">{mdw(v.due)} · {v.accountName}</span>
        </span>
        <PeriodTag v={v} />
        <ChevronRight className="size-4 shrink-0 text-text-2" aria-hidden />
      </Link>
    </li>
  );
}
function AttentionCard({ items, loading }: { items?: PeriodView[]; loading: boolean }) {
  return (
    <Card>
      <CardTitle extra={items?.length ? t.ui.common.count(items.length) : undefined}>{o.attention}</CardTitle>
      {loading ? <SkeletonRows rows={2} /> : items?.length ? <ul>{items.map((v) => <PeriodRow key={v.id} v={v} />)}</ul> : <p className="py-3 text-[15px] text-text-2">{o.attentionEmpty}</p>}
    </Card>
  );
}
function RecentCard({ items, loading }: { items?: PeriodView[]; loading: boolean }) {
  return (
    <Card>
      <CardTitle>{o.recent}</CardTitle>
      {loading ? <SkeletonRows rows={3} /> : items?.length ? <ul>{items.map((v) => <PeriodRow key={v.id} v={v} />)}</ul> : <p className="py-3 text-[15px] text-text-2">{o.recentEmpty}</p>}
    </Card>
  );
}

const PROBLEM_ICON = { suspectedDuplicate: Copy, refund: RotateCcw, unknownMerchant: CircleHelp, unmapped: CreditCard, proposals: PenLine, conflicts: TriangleAlert } as const;
function DraftsCard({ d, loading }: { d?: O; loading: boolean }) {
  if (loading || !d) return <Card><CardTitle>{o.drafts}</CardTitle><SkeletonRows rows={3} /></Card>;
  const s = d.drafts.summary;
  const sources = ([['alipay', FileText], ['wechat', FileText], ['ai', Bot]] as const).filter(([k]) => s[k] > 0);
  const problems = (Object.keys(PROBLEM_ICON) as (keyof typeof PROBLEM_ICON)[]).filter((k) => s[k] > 0);
  return (
    <Card>
      <CardTitle>{o.drafts}</CardTitle>
      {s.total ? (
        <>
          <p className="flex items-baseline gap-2"><RollingCount n={s.total} className="text-[36px] leading-none font-bold text-accent-text" /><span className="text-[17px] font-semibold">{o.pending}</span></p>
          {sources.length > 0 && <p className="mt-4 mb-1 text-[13px] text-text-2">{o.bySource}</p>}
          <ul>{sources.map(([k, Icon]) => <KV key={k} icon={<Icon className="size-[18px] text-accent-text" aria-hidden />} label={o.src[k]} value={s[k]} />)}</ul>
          {problems.length > 0 && <p className="mt-3 mb-1 text-[13px] text-text-2">{o.needFirst}</p>}
          <ul>{problems.map((k) => { const Icon = PROBLEM_ICON[k]; return <KV key={k} icon={<Icon className="size-[18px] text-text-2" aria-hidden />} label={o.prob[k]} value={s[k]} />; })}</ul>
          <Link to="/drafts" className={buttonVariants({ className: 'mt-4 w-full' })}>{o.goConfirm}</Link>
        </>
      ) : (
        <p className="py-2 text-[15px] text-text-2">{o.draftsEmpty}</p>
      )}
      <Link to="/import" className="mt-3 flex items-center justify-center gap-1.5 text-[15px] font-semibold text-accent-text"><Download className="size-4" aria-hidden />{o.importBill}</Link>
    </Card>
  );
}
function KV({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <li className="flex min-h-10 items-center gap-2.5 border-t border-sep text-[15px] first:border-t-0">
      {icon}<span className="min-w-0 flex-1 truncate">{label}</span><span className="num font-medium">{value}</span>
    </li>
  );
}

function MonthCard({ d, loading }: { d?: O; loading: boolean }) {
  if (loading || !d) return <Card><CardTitle>{o.month}</CardTitle><SkeletonRows rows={2} /></Card>;
  const m = d.month;
  return (
    <Card>
      <CardTitle extra={o.monthNote(Number(m.month.slice(5)))}>{o.month}</CardTitle>
      <Money value={m.expense} rolling className="block text-[clamp(28px,2.6vw,36px)] leading-tight font-bold" />
      <ul className="mt-3">
        <KV icon={<Repeat className="size-[18px] text-text-2" aria-hidden />} label={o.ofSubs} value={<Money value={m.subscription} />} />
        <KV icon={<RotateCcw className="size-[18px] text-text-2" aria-hidden />} label={o.refund} value={<Money value={-m.refund} />} />
        <KV icon={<Info className="size-[18px] text-text-2" aria-hidden />} label={o.adjustment} value={<Money value={m.adjustment} sign />} />
        <KV icon={<FileText className="size-[18px] text-text-2" aria-hidden />} label={o.income} value={<Money value={m.income} />} />
      </ul>
      {m.fxFallback && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-warn-text"><Info className="size-3.5" aria-hidden />{o.fxFallback}</p>}
      <Link to="/reports" className="mt-3 inline-flex h-9 items-center gap-1 rounded-ctl px-3 text-[15px] font-semibold text-accent-text hover:bg-accent-soft">{o.viewReports}<ChevronRight className="size-4" aria-hidden /></Link>
    </Card>
  );
}

function AccountsCard({ d, loading }: { d?: O; loading: boolean }) {
  const [open, setOpen] = useState(false);
  if (loading || !d || !d.accounts.length) return null;
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-semibold">{o.accounts}</h2>
          <p className="num text-[14px] text-text-2">{o.netWorth} <Money value={d.netWorth} /></p>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen((x) => !x)}>{open ? o.hideAccounts : o.showAccounts}</Button>
      </div>
      {open && (
        <ul className="mt-3">
          {d.accounts.map((a) => <KV key={a.id} icon={<CreditCard className="size-[18px] text-text-2" aria-hidden />} label={a.name} value={<Money value={a.balance} currency={a.currency} />} />)}
        </ul>
      )}
    </Card>
  );
}
