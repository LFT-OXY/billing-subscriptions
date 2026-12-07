import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Ban, ChevronLeft, Pause, Pencil, Play, SkipForward, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, Money, PeriodTag, SkeletonRows, StatusTag, SubIcon, md, mdw } from '@/components/common';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { api, ApiError, type Result } from '@/lib/api';
import { formatMoney, t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useLedgerAction, useSubscription } from '@/lib/queries';

const d = t.ui.subDetail;
export function SubscriptionDetail() {
  const { id = '' } = useParams();
  const q = useSubscription(id);
  const [edit, setEdit] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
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
              // 手机上日期、金额与标签、操作并排成一行（金额在上、标签在下）；桌面四列
              <li key={p.id} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-sep py-3 first:border-t-0 sm:grid-cols-[96px_150px_1fr_auto]">
                <div><p className="num text-[16px] font-semibold">{md(p.due)}</p><p className="num text-[13px] text-text-2">{t.date.year(p.due.slice(0, 4))}</p></div>
                <div className="grid min-w-0 justify-items-start gap-1 sm:contents">
                  <p className="num truncate text-[16px] font-medium">{d.expected(formatMoney(p.expected, p.currency))}</p>
                  <div><PeriodTag v={p} /></div>
                </div>
                <div className="flex justify-end">
                  {/* 已过扣费日的期跳过只是补个标记，用文字按钮，和未来的期区分 */}
                  {p.state === 'scheduled' && <Button size="sm" variant={p.status === 'expired' ? 'ghost' : 'secondary'} aria-label={d.skipAria(md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/skip` })}><SkipForward aria-hidden />{d.skip}</Button>}
                  {p.state === 'skipped' && <Button size="sm" variant="secondary" aria-label={d.unskipAria(md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/unskip` })}><Undo2 aria-hidden />{d.unskip}</Button>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>{d.settings}</CardTitle>
          <dl className="grid gap-0">
            <div className="flex items-start justify-between gap-3 py-2.5">
              <dt className="text-[15px] text-text-2">{d.autoPost}</dt>
              <dd className="text-right"><StatusTag tone={x.autoPost ? 'success' : 'neutral'} label={x.autoPost ? d.on : d.off} /><p className="mt-1 text-[13px] text-text-2">{x.autoPost ? d.autoPostOn : d.autoPostOff}</p></dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-sep py-2.5">
              <dt className="text-[15px] text-text-2">{d.remind}</dt>
              <dd className="num text-[15px] font-medium">{d.remindDays(x.remindDays)}</dd>
            </div>
          </dl>
        </Card>
      </div>
      <SubscriptionFormDialog open={edit} onOpenChange={setEdit} edit={x} />
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} title={d.cancelTitle} body={d.cancelBody} confirmLabel={d.cancel}
        onConfirm={() => setStatus('cancelled', x.version, (r) => { setConfirmCancel(false); toast(`${x.name}：${t.result.statusSet.cancelled}`, 'success', { label: d.resume, run: () => setStatus('active', r.data!.version) }); })} />
    </div>
  );
}
