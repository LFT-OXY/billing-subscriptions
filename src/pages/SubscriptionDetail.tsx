import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Ban, ChevronLeft, Link2, Pause, Pencil, Play, SkipForward, TrendingUp, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, Money, PeriodTag, SkeletonRows, StatusTag, SubIcon, md, mdw } from '@/components/common';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { api, ApiError, type Result } from '@/lib/api';
import { formatMoney, t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useLedgerAction, useSubscription } from '@/lib/queries';
import { useQuery } from '@tanstack/react-query';
import type { PeriodView, Tx } from '@/lib/types';

const d = t.ui.subDetail;
export function SubscriptionDetail() {
  const { id = '' } = useParams();
  const q = useSubscription(id);
  const [edit, setEdit] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [linking, setLinking] = useState<PeriodView | null>(null);
  const act = useLedgerAction((x: { url: string; body?: unknown }) => api.post<Result<{ version: number }>>(x.url, x.body ?? {}));
  // 退订自己弹带「恢复扣费」的提示，不再弹服务器返回的那条
  const cancelAct = useLedgerAction((x: { url: string; body?: unknown }) => api.post<Result<{ version: number }>>(x.url, x.body ?? {}), { silent: true });
  const setStatus = (status: string, version: number, then?: (r: Result<{ version: number }>) => void) =>
    (status === 'cancelled' ? cancelAct : act).mutate({ url: `/api/subscriptions/${id}/status`, body: { status, version } }, { onSuccess: (r) => then?.(r as Result<{ version: number }>) });

  const back = <Link to="/subscriptions" className="mb-3 inline-flex items-center gap-1 text-[17px] text-accent-text"><ChevronLeft className="size-5" aria-hidden />{d.back}</Link>;
  if (q.isError) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return <div className="pt-2">{back}<Card>{gone ? <EmptyState icon={Ban} title={d.notFound} /> : <ErrorState error={q.error} onRetry={() => q.refetch()} />}</Card></div>;
  }
  if (!q.data) return <div className="pt-2">{back}<Card><SkeletonRows rows={5} /></Card></div>;
  const x = q.data;
  const next = x.next;
  const pending = x.priceChanges.filter((c) => !c.applied && c.kind === 'detected');
  return (
    <div className="pt-2">
      {back}
      <Card className="mb-5">
        <div className="flex flex-wrap items-center gap-4">
          <SubIcon name={x.name} icon={x.icon} size={60} layoutId={`sub-icon-${x.id}`} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[28px] leading-tight font-bold md:text-[30px]">{x.name}</h1>
            <p className="num text-[15px] text-text-2">{x.cycleLabel} · {x.priceLabel} · {x.accountName}</p>
          </div>
          <StatusTag tone="neutral" label={x.statusLabel} status={x.status === 'active' ? 'active' : x.status} />
        </div>
        <div className="mt-5 grid gap-4 border-t border-sep pt-5 sm:grid-cols-3">
          <div><p className="text-[14px] text-text-2">{d.next}</p><p className="num mt-1 text-[19px] font-semibold">{next ? mdw(next.due) : d.noNext}</p>{next && <p className="num text-[14px] text-text-2">{next.label}</p>}</div>
          <div><p className="text-[14px] text-text-2">{d.avg}</p><Money value={x.monthlyCNY} className="mt-1 block text-[19px] font-semibold" /><p className="num text-[14px] text-text-2">{t.ui.subs.yearly(formatMoney(x.yearlyCNY))}</p></div>
          <div><p className="text-[14px] text-text-2">{d.since}</p><p className="num mt-1 text-[19px] font-semibold">{t.date.year(x.startDate.slice(0, 4))}{md(x.startDate)}</p></div>
        </div>
        {x.status === 'no-renew' && x.endsOn && <p className="mt-4 rounded-inner bg-fill px-3 py-2 text-[14px] text-text-2">{d.endsOn(md(x.endsOn))}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEdit(true)}><Pencil aria-hidden />{d.edit}</Button>
          {x.status === 'active' ? <Button variant="secondary" onClick={() => setStatus('no-renew', x.version)}><Pause aria-hidden />{d.noRenew}</Button> : <Button variant="secondary" onClick={() => setStatus('active', x.version)}><Play aria-hidden />{d.resume}</Button>}
          {x.status !== 'cancelled' && <Button variant="destructive" onClick={() => setConfirmCancel(true)}><Ban aria-hidden />{d.cancel}</Button>}
        </div>
        <Attachments items={x.attachments} className="mt-5 border-t border-sep pt-5" />
      </Card>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardTitle extra={d.periodsCount(x.periods.length)}>{d.periods}</CardTitle>
          <ul>
            {x.periods.map((p) => (
              <li key={p.id} className="grid grid-cols-[88px_1fr] items-center gap-x-3 gap-y-2 border-t border-sep py-3 first:border-t-0 sm:grid-cols-[96px_150px_1fr_auto]">
                <div><p className="num text-[16px] font-semibold">{md(p.due)}</p><p className="num text-[13px] text-text-2">{t.date.year(p.due.slice(0, 4))}</p></div>
                <div><p className="num text-[16px] font-medium">{d.expected(formatMoney(p.expected, p.currency))}</p>{p.actual != null && <p className="num text-[13px] text-text-2">{d.actual(formatMoney(p.actual))}</p>}</div>
                <div className="col-start-2 sm:col-start-auto"><PeriodTag v={p} /></div>
                <div className="col-span-2 flex flex-wrap gap-1.5 sm:col-span-1 sm:justify-end">
                  {p.state === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `/api/periods/${p.id}/skip` })}><SkipForward aria-hidden />{d.skip}</Button>}
                  {p.state === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => setLinking(p)}><Link2 aria-hidden />{d.link}</Button>}
                  {p.state === 'skipped' && <Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `/api/periods/${p.id}/unskip` })}><Undo2 aria-hidden />{d.unskip}</Button>}
                  {p.state === 'paid' && (p.matchedBy === 'auto-post'
                    ? <Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `/api/periods/${p.id}/unlink` })}><Undo2 aria-hidden />{d.undoAuto}</Button>
                    : p.matchedBy === 'manual' && <Button size="sm" variant="secondary" onClick={() => act.mutate({ url: `/api/periods/${p.id}/unlink` })}><Undo2 aria-hidden />{d.unlink}</Button>)}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>{d.priceChanges}</CardTitle>
          {pending.map((c) => (
            <p key={c.id} className="mb-3 flex items-start gap-2 rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] text-warn-text"><TrendingUp className="mt-0.5 size-4 shrink-0" aria-hidden />{d.priceNotice(md(c.onDate), formatMoney(c.toAmount), formatMoney(c.fromAmount))}</p>
          ))}
          {pending.length > 0 && <Button className="mb-4 w-full" onClick={() => act.mutate({ url: `/api/subscriptions/${id}/update-price`, body: { version: x.version } })}>{d.updatePrice}</Button>}
          {x.priceChanges.length ? (
            <ul>
              {x.priceChanges.map((c) => (
                <li key={c.id} className="num flex items-center gap-2 border-t border-sep py-2.5 text-[15px] first:border-t-0">
                  <TrendingUp className="size-4 text-warn-text" aria-hidden /><span className="flex-1">{md(c.onDate)} · {formatMoney(c.fromAmount)} → {formatMoney(c.toAmount)}</span>
                  <StatusTag tone={c.applied ? 'neutral' : 'warning'} label={c.kind === 'manual' ? d.manualChange : c.applied ? d.appliedChange : d.pendingChange} status={c.applied ? undefined : 'grace'} />
                </li>
              ))}
            </ul>
          ) : <p className="text-[15px] text-text-2">{d.priceNone}</p>}
          <p className="mt-4 border-t border-sep pt-4 text-[14px] text-text-2">{d.matchRule(x.earlyDays, x.graceDays + x.lateDays, x.tolerancePct, x.graceDays)}</p>
        </Card>
      </div>
      <SubscriptionFormDialog open={edit} onOpenChange={setEdit} edit={x} />
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} title={d.cancelTitle} body={d.cancelBody} confirmLabel={d.cancel}
        onConfirm={() => setStatus('cancelled', x.version, (r) => { setConfirmCancel(false); toast(`${x.name}：${t.result.statusSet.cancelled}`, 'success', { label: d.resume, run: () => setStatus('active', r.data!.version) }); })} />
      <LinkDialog period={linking} onClose={() => setLinking(null)} />
    </div>
  );
}

function LinkDialog({ period, onClose }: { period: PeriodView | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['ledger', 'candidates', period?.id], queryFn: () => api.get<{ items: Tx[] }>(`/api/periods/${period!.id}/candidates`), enabled: !!period });
  const link = useLedgerAction((txId: string) => api.post<Result>(`/api/periods/${period!.id}/link`, { txId }), { onDone: onClose });
  return (
    <Dialog open={!!period} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle className="pr-10 text-[19px] font-semibold">{d.linkTitle}</DialogTitle>
        <p className="text-[14px] text-text-2">{d.linkLead}</p>
        {q.isPending ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.items.length ? <p className="py-6 text-center text-[15px] text-text-2">{d.linkEmpty}</p> : (
          <ul className="max-h-[50vh] overflow-y-auto">
            {q.data.items.map((tx) => (
              <li key={tx.id}>
                <button className="flex w-full items-center gap-3 rounded-inner px-2 py-2.5 text-left hover:bg-fill" onClick={() => link.mutate(tx.id)}>
                  <span className="grid min-w-0 flex-1"><span className="truncate font-medium">{tx.merchantName || tx.kindLabel}</span><span className="num text-[13px] text-text-2">{mdw(tx.date)} · {tx.accountName}</span></span>
                  <Money value={tx.amount} currency={tx.currency} className="font-semibold" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
