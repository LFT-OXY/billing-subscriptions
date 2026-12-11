import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Link, useParams } from 'react-router';
import { Ban, Check, ChevronLeft, Pause, Pencil, Play, SkipForward, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, Money, PeriodTag, SkeletonRows, StatusTag, SubIcon, md, mdw } from '@/components/common';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { api, ApiError, type Result } from '@/lib/api';
import { formatMoney, t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { EASE_IN_CSS, EASE_OUT_CSS, EASE_SPRING_CSS, onceInView, reduced } from '@/lib/motion';
import { useLedgerAction, useSubscription } from '@/lib/queries';
import type { PeriodView, Subscription } from '@/lib/types';

// 取自 design-system.md「页面反馈动效 → 订阅期次」（毫秒）；ROW_ENTER_MS 按「依次入场」单个元素 400ms，PULSE_AFTER 取自原型 app.js
const ROW_ENTER_MS = 400, ROW_STAGGER_MS = 90, PULSE_MS = 900, PULSE_AFTER = 280;
const TURN_OUT_MS = 160, TURN_IN_MS = 300, STAMP_MS = 460, STAMP_AT = 160;

const d = t.ui.subDetail;
export function SubscriptionDetail() {
  const { id = '' } = useParams();
  const q = useSubscription(id);
  const [edit, setEdit] = useState(false);
  const act = useLedgerAction((x: { url: string; body?: unknown }) => api.post<Result<{ version: number }>>(x.url, x.body ?? {}));

  const listRef = useRef<HTMLUListElement>(null);
  usePeriodsEnter(listRef, !!q.data);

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
          <SubIcon name={x.name} icon={x.icon} categoryName={x.categoryName} size={60} layoutId={`sub-icon-${x.id}`} />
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
          <SubStatusActions x={x} />
        </div>
        <Attachments items={x.attachments} className="mt-5 border-t border-sep pt-5" />
      </Card>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardTitle extra={d.periodsCount(x.periods.length)}>{d.periods}</CardTitle>
          <ul ref={listRef}>
            {x.periods.map((p) => (
              // 手机上日期、金额与标签、操作并排成一行（金额在上、标签在下）；桌面四列
              <li key={p.id} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-sep py-3 first:border-t-0 sm:grid-cols-[96px_150px_1fr_auto]">
                <div><p className="num text-[16px] font-semibold">{md(p.due)}</p><p className="num text-[13px] text-text-2">{t.date.year(p.due.slice(0, 4))}</p></div>
                <div className="grid min-w-0 justify-items-start gap-1 sm:contents">
                  <p className="num truncate text-[16px] font-medium">{d.expected(formatMoney(p.expected, p.currency))}</p>
                  <PeriodStatus p={p} />
                </div>
                {/* 手机上一行放不下「已支付」加「跳过」：有已支付 / 撤销已支付时操作换到第二行（标记前后都是两行，行高不变） */}
                <div className={`flex justify-end gap-2 ${p.canMarkPaid || p.canUndoPaid ? 'max-sm:col-span-2 max-sm:col-start-2 max-sm:mt-2' : ''}`}>
                  {/* 已支付与撤销已支付共用一个按钮位置（同一个元素），请求成功后焦点留在原处 */}
                  {(p.canMarkPaid || p.canUndoPaid) && (p.canMarkPaid
                    ? <Button size="sm" aria-label={d.markPaidAria(x.name, md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/mark-paid` })}><Check aria-hidden />{d.markPaid}</Button>
                    : <Button size="sm" variant="secondary" aria-label={d.undoPaidAria(x.name, md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/unmark-paid` })}><Undo2 aria-hidden />{d.undoPaid}</Button>)}
                  {/* 跳过与撤销共用一个按钮位置：请求成功后焦点留在原处。已过扣费日的期跳过只是补个标记，用文字按钮，和未来的期区分 */}
                  {(p.state === 'scheduled' || p.state === 'skipped') && (p.state === 'scheduled'
                    ? <Button size="sm" variant={p.status === 'expired' ? 'ghost' : 'secondary'} aria-label={d.skipAria(md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/skip` })}><SkipForward aria-hidden />{d.skip}</Button>
                    : <Button size="sm" variant="secondary" aria-label={d.unskipAria(md(p.due))} onClick={() => act.mutate({ url: `/api/periods/${p.id}/unskip` })}><Undo2 aria-hidden />{d.unskip}</Button>)}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>{d.settings}</CardTitle>
          <dl className="grid gap-0">
            <div className="flex items-start justify-between gap-3 py-2.5">
              <dt className="shrink-0 text-[15px] text-text-2">{d.autoPost}</dt>
              <dd className="text-right"><StatusTag tone={x.autoPost ? 'success' : 'neutral'} label={x.autoPost ? d.on : d.off} /><p className="mt-1 text-[13px] text-balance text-text-2">{x.autoPost ? d.autoPostOn : d.autoPostOff}</p></dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-sep py-2.5">
              <dt className="text-[15px] text-text-2">{d.remind}</dt>
              <dd className="num text-[15px] font-medium">{d.remindDays(x.remindDays)}</dd>
            </div>
          </dl>
        </Card>
      </div>
      <SubscriptionFormDialog open={edit} onOpenChange={setEdit} edit={x} />
    </div>
  );
}

/** 切换状态：扣费中可设为不续费，其余可恢复扣费；没退订的可退订（危险操作，二次确认，成功后提示里可一键恢复）。详情页与预览抽屉共用 */
export function SubStatusActions({ x, size }: { x: Pick<Subscription, 'id' | 'name' | 'status' | 'version'>; size?: 'sm' }) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const act = useLedgerAction((v: { status: string; version: number }) => api.post<Result<{ version: number }>>(`/api/subscriptions/${x.id}/status`, v));
  // 退订自己弹带「恢复扣费」的提示，不再弹服务器返回的那条
  const cancelAct = useLedgerAction((v: { status: string; version: number }) => api.post<Result<{ version: number }>>(`/api/subscriptions/${x.id}/status`, v), { silent: true });
  const setStatus = (status: string, version: number, then?: (r: Result<{ version: number }>) => void) =>
    (status === 'cancelled' ? cancelAct : act).mutate({ status, version }, { onSuccess: (r) => then?.(r as Result<{ version: number }>) });
  return (
    <>
      {x.status === 'active' ? <Button size={size} variant="secondary" onClick={() => setStatus('no-renew', x.version)}><Pause aria-hidden />{d.noRenew}</Button> : <Button size={size} variant="secondary" onClick={() => setStatus('active', x.version)}><Play aria-hidden />{d.resume}</Button>}
      {x.status !== 'cancelled' && <Button size={size} variant="destructive" onClick={() => setConfirmCancel(true)}><Ban aria-hidden />{d.cancel}</Button>}
      <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} title={d.cancelTitle} body={d.cancelBody} confirmLabel={d.cancel}
        onConfirm={() => setStatus('cancelled', x.version, (r) => { setConfirmCancel(false); toast(`${x.name}：${t.result.statusSet.cancelled}`, 'success', { label: d.resume, run: () => setStatus('active', r.data!.version) }); })} />
    </>
  );
}

/** 期次列表首次进入视口时各行按 90ms 依次淡入点亮；「今天扣费」那期的蓝圈随后向外脉冲两次。减少动效时直接显示 */
function usePeriodsEnter(listRef: RefObject<HTMLUListElement | null>, ready: boolean) {
  useLayoutEffect(() => {
    const ul = listRef.current;
    if (!ul || reduced()) return;
    const rows = [...ul.children] as HTMLElement[];
    // 进入视口前先压暗，避免第一帧亮着再闪暗
    for (const r of rows) r.style.opacity = '0.25';
    let started = false;
    const stop = onceInView(ul, () => {
      started = true;
      rows.forEach((r, i) => {
        r.style.opacity = '';
        r.animate([{ opacity: 0.25, transform: 'translateY(6px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: ROW_ENTER_MS, delay: i * ROW_STAGGER_MS, easing: EASE_OUT_CSS, fill: 'backwards' });
      });
      for (const ring of ul.querySelectorAll<HTMLElement>('[data-pulse]')) {
        const i = rows.findIndex((r) => r.contains(ring));
        ring.animate([{ opacity: 0.9, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.35)' }], { duration: PULSE_MS, delay: i * ROW_STAGGER_MS + PULSE_AFTER, easing: EASE_OUT_CSS, iterations: 2 });
      }
    });
    return () => {
      stop();
      if (!started) for (const r of rows) r.style.opacity = '';
    };
  }, [listRef, ready]);
}

/** 状态处翻面（绕 Y 轴转，不是 FLIP 换位技术） */
const TURN = (deg: number) => `perspective(700px) rotateY(${deg}deg)`;

/**
 * 一期的状态处：已跳过的期是灰色圆形印章，其余是状态标签（今天扣费的外加一圈蓝色描边）。
 * 跳过 / 撤销请求成功、数据刷新后状态才变，这时翻面：旧的一面先转到侧面（160ms），换成新的一面再转回（300ms），
 * 跳过时印章带旋转弹性落下（460ms，延迟 160ms）。请求失败时状态不变，不播放；减少动效时直接切换。
 */
function PeriodStatus({ p }: { p: PeriodView }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLSpanElement>(null);
  const last = useRef(p);
  // 翻面前半程期间仍显示旧的一面
  const [outgoing, setOutgoing] = useState<PeriodView | null>(null);
  // 前半程结束、等新的一面渲染后接着转回的方向（1 跳过、-1 撤销）
  const pending = useRef<{ dir: 1 | -1; half: Animation } | null>(null);

  useLayoutEffect(() => {
    const old = last.current;
    last.current = p;
    const el = boxRef.current;
    const flips = (old.state === 'scheduled' && p.state === 'skipped') || (old.state === 'skipped' && p.state === 'scheduled');
    if (!flips || !el) return;
    // 上一次翻面还没播完又切换时，先停掉它再按新状态处理
    for (const a of el.getAnimations({ subtree: true })) a.cancel();
    if (reduced()) return;
    const dir = p.state === 'skipped' ? 1 : -1;
    setOutgoing(old);
    const half = el.animate([{ transform: TURN(0) }, { transform: TURN(90 * dir) }], { duration: TURN_OUT_MS, easing: EASE_IN_CSS, fill: 'forwards' });
    half.onfinish = () => {
      pending.current = { dir, half };
      setOutgoing(null);
    };
    return () => {
      half.onfinish = null;
      half.cancel();
      pending.current = null;
      setOutgoing(null);
    };
  }, [p]);

  useLayoutEffect(() => {
    const next = pending.current;
    const el = boxRef.current;
    if (outgoing || !next || !el) return;
    pending.current = null;
    el.animate([{ transform: TURN(-90 * next.dir) }, { transform: TURN(0) }], { duration: TURN_IN_MS, easing: EASE_OUT_CSS });
    next.half.cancel();
    stampRef.current?.animate([{ opacity: 0, transform: 'scale(1.9) rotate(-22deg)' }, { opacity: 1, transform: 'none' }], { duration: STAMP_MS, delay: STAMP_AT, easing: EASE_SPRING_CSS, fill: 'backwards' });
  }, [outgoing]);

  const v = outgoing ?? p;
  return (
    <div ref={boxRef} className="relative justify-self-start">
      {v.state === 'skipped' ? (
        // 印章：灰色双圈圆章写着「已跳过」，不用红色。原位垫一个隐形的同款标签（图标照旧、文字换成全角空格，不重复「已跳过」字样），
        // 印章相对外层绝对定位悬在上面，行高与对齐和没跳过时完全一样。手机上标签紧贴金额下方，印章改为从标签位上沿往下落、略小一号，
        // 不压住金额（下沿会略越过分隔线）；旋转用独立的 rotate 属性，落下动效只改 transform
        <>
          <PeriodTag v={{ ...v, label: '\u3000' }} className="invisible w-12" />
          <span ref={stampRef} data-stamp className="pointer-events-none absolute -top-1 left-0 grid size-11 -rotate-12 place-items-center rounded-full border-2 border-current text-[11px] leading-none sm:top-1/2 sm:-mt-6 sm:size-12 sm:text-[12px] font-bold text-text-2 before:absolute before:inset-[2px] before:rounded-full before:border before:border-current">{v.label}</span>
        </>
      ) : v.status === 'due' ? (
        <span className="relative inline-flex">
          <PeriodTag v={v} />
          <span aria-hidden className="pointer-events-none absolute -inset-[3px] rounded-full border-2 border-accent-c" />
          <span aria-hidden data-pulse className="pointer-events-none absolute -inset-[3px] rounded-full border-2 border-accent-c opacity-0" />
        </span>
      ) : <PeriodTag v={v} />}
    </div>
  );
}
