import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { cn } from 'cn';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ArrowRight, Bot, Check, CheckCircle2, Copy, CreditCard, Download, FileText, Inbox, RefreshCw, RotateCcw } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Card, categoryItems, ConfirmDialog, ErrorState, Money, PageHeader, Segmented, SkeletonRows, SubIcon, md, mdw } from '@/components/common';
import { Select } from '@/components/ui/select';
import { api, ApiError, type Result } from '@/lib/api';
import { flyChip } from '@/lib/fly';
import { formatMoney, t } from '@/lib/i18n';
import { DUR_M, DUR_S, EASE_OUT, EASE_OUT_CSS, RM_FADE_MS, reduced, useRolling } from '@/lib/motion';
import { useAccounts, useCategories, useDrafts, useLedgerAction } from '@/lib/queries';
import type { Account, Category, Draft } from '@/lib/types';
import { SUB_DEFAULTS } from '@shared/subscription.ts';

const dr = t.ui.drafts;
type Filter = 'all' | 'problems' | 'import' | 'ai';
const SRC_ICON = { alipay: FileText, wechat: FileText, ai: Bot, manual: FileText } as const;
/** 手机上把 32px 高的小按钮点击区扩到 44px，视觉大小不变；伪元素按内边距盒定位（按钮有 1px 边框），所以上下各扩 7px */
const TAP = "relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[7px] max-md:after:content-['']";
// 取自 design-system.md「页面反馈动效 → 草稿箱批量确认」（毫秒）：行收拢、依次间隔、剩余行上移、计数胶囊回弹
const COLLAPSE_MS = 260, ROW_STAGGER_MS = 50, ROW_SHIFT_MS = 320, BOUNCE_MS = 360;
/** 计数胶囊首次出现的淡入（取自原型 app.js） */
const PILL_FADE_MS = 200;
const EXIT = { opacity: 0, height: 0, transition: { duration: DUR_M / 1000, ease: EASE_OUT } };
/** 确认成功被移除的行：按 50ms 间隔上移淡出收拢（不收高度，收完再由剩余行的 layout 动画平滑上移）；减少动效时只做 160ms 淡出 */
const landExit = (i: number) => (reduced() ? { opacity: 0, transition: { duration: DUR_S / 1000 } } : { opacity: 0, y: -12, scale: 0.97, transition: { duration: COLLAPSE_MS / 1000, delay: (i * ROW_STAGGER_MS) / 1000, ease: EASE_OUT } });
const ROW_LAYOUT = { layout: { duration: ROW_SHIFT_MS / 1000, ease: EASE_OUT } };
/** 本次确认成功、待列表刷新后认领的行：at 为成功时刻，n 为服务端报的确认条数，ids 为请求发出前要确认的草稿 */
type Claim = { at: number; n: number; ids: Set<string> };
/** book：确认成功后登记认领；drop / undrop：丢弃发出时标记、失败时撤销，被丢弃的行不认领为已确认 */
type Fly = { book: (n: number, ids: Iterable<string>) => void; drop: (ids: string[]) => void; undrop: (ids: string[]) => void };
/** 服务端判为没问题、会被整批确认收走的交易草稿 */
const cleanTx = (list: Draft[]) => list.filter((x) => x.kind === 'transaction' && !x.blockers.length).map((x) => x.id);
type Landing = Map<string, number>;
/** 行退出时按 AnimatePresence 传入的 landing 决定：被确认的飞入收拢，其余（丢弃等）保持原来的收起 */
const leaveVariants = (ids: string[]) => ({
  leave: (m: Landing | undefined) => {
    const idx = ids.map((id) => m?.get(id)).filter((x) => x !== undefined);
    return idx.length ? landExit(Math.min(...idx)) : EXIT;
  },
});
/** 同一批（整批 2 条以上）的 AI 草稿聚成一组，放在这一批第一条出现的位置；其余草稿各占一行 */
function groupByBatch(items: Draft[]) {
  const out: (Draft | { batchId: string; items: Draft[] })[] = [];
  const seen = new Set<string>();
  for (const d of items) {
    if (d.source !== 'ai' || !d.batchId || d.batchPending < 2) out.push(d);
    else if (!seen.has(d.batchId)) {
      seen.add(d.batchId);
      out.push({ batchId: d.batchId, items: items.filter((x) => x.batchId === d.batchId) });
    }
  }
  return out;
}

export function Drafts() {
  const [params, setParams] = useSearchParams();
  const filter = (['all', 'problems', 'import', 'ai'].includes(params.get('filter') ?? '') ? params.get('filter') : 'all') as Filter;
  const q = useDrafts(filter);
  const accounts = useAccounts();
  const cats = useCategories();
  const listRef = useRef<HTMLUListElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  // 已入账计数只记本次停留期间（组件卸载即清零）；确认成功先记一笔认领，等服务端返回后的列表里这些行真的没了再飞
  const [booked, setBooked] = useState(0);
  const [flights, setFlights] = useState<{ key: number; n: number; chips: { rect: DOMRect; text: string }[] }[]>([]);
  const claims = useRef<Claim[]>([]);
  const prevItems = useRef<Draft[]>([]);
  const launched = useRef(new Set<number>());
  const flightSeq = useRef(0);
  const anims = useRef(new Set<Animation>());
  const dropped = useRef(new Set<string>());
  const [checked, setChecked] = useState(false);
  const fly: Fly = {
    book: (n, ids) => { if (n > 0) claims.current.push({ at: Date.now(), n, ids: new Set(ids) }); },
    drop: (ids) => ids.forEach((id) => dropped.current.add(id)),
    undrop: (ids) => ids.forEach((id) => dropped.current.delete(id)),
  };
  const items = q.data?.items;
  const updatedAt = q.dataUpdatedAt;
  // 只读不写 ref：同一份列表重复渲染结果相同；认领在下面的 layout effect 里消费
  const landing = useMemo<Landing>(() => {
    const m: Landing = new Map();
    const live = claims.current.filter((c) => c.at <= updatedAt);
    if (!items || !live.length) return m;
    const now = new Set(items.map((d) => d.id));
    for (const d of prevItems.current) if (!now.has(d.id) && !dropped.current.has(d.id) && live.some((c) => c.ids.has(d.id))) m.set(d.id, m.size);
    return m;
  }, [items, updatedAt]);
  useLayoutEffect(() => {
    const live = claims.current.filter((c) => c.at <= updatedAt);
    prevItems.current = items ?? [];
    if (!live.length) return;
    claims.current = claims.current.filter((c) => !live.includes(c));
    const n = live.reduce((a, c) => a + c.n, 0);
    // 被移除的行此时仍在退出动画里，按金额的位置量出起点
    const chips = reduced() ? [] : [...landing.keys()].flatMap((id) => {
      const amt = [...(listRef.current?.querySelectorAll(`[data-draft-id="${id}"] [data-fly-amount]`) ?? [])].find((el) => el.getClientRects().length > 0);
      return amt ? [{ rect: amt.getBoundingClientRect(), text: amt.textContent ?? '' }] : [];
    });
    if (chips.length) setFlights((f) => [...f, { key: ++flightSeq.current, n, chips }]);
    else {
      setBooked((b) => b + n);
      setChecked(true);
    }
  }, [items, updatedAt, landing]);
  useEffect(() => {
    const pill = pillRef.current;
    if (!pill) return;
    for (const f of flights) {
      if (launched.current.has(f.key)) continue;
      launched.current.add(f.key);
      let left = f.chips.length;
      let rest = f.n;
      f.chips.forEach((c, i) => {
        const a = flyChip(c.rect, c.text, pill, i * ROW_STAGGER_MS, () => {
          anims.current.delete(a);
          // 每落一枚计数加 1，最后一枚补齐服务端报的条数（含当前筛选下看不到的行）
          const add = --left ? Math.min(1, rest) : rest;
          rest -= add;
          setBooked((b) => b + add);
          if (left) return;
          setFlights((fs) => fs.filter((x) => x.key !== f.key));
          // 规范：回弹一次（360ms）后才出现对勾
          const bounce = pill.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: BOUNCE_MS, easing: EASE_OUT_CSS });
          bounce.onfinish = () => setChecked(true);
        });
        anims.current.add(a);
      });
    }
  }, [flights]);
  // 离开页面时收掉还在飞的小胶囊
  useEffect(() => { const all = anims.current; return () => all.forEach((a) => a.cancel()); }, []);
  const shownBooked = useRolling(booked);
  // 确认掉最后几条时列表先留着播完收拢，再换成空状态
  const [drained, setDrained] = useState<Draft[] | null>(null);
  const showList = !!items?.length || (landing.size > 0 && drained !== items);
  const confirmAll = useLedgerAction(() => api.post<Result<{ confirmed: number }>>('/api/drafts/confirm-all'), {
  });
  const confirmAllClick = () => {
    const ids = cleanTx(items ?? []);
    confirmAll.mutate(undefined, { onSuccess: (r) => { if (r.ok) fly.book((r as Result<{ confirmed: number }>).data?.confirmed ?? 0, ids); } });
  };
  const counts = q.data?.counts;
  const clean = q.data?.summary.clean ?? 0;
  const accs = accounts.data?.items ?? [];
  return (
    <>
      <PageHeader title={dr.title} subtitle={counts ? dr.lead(counts.all) : ' '}
        actions={<>
          {/* 第一枚金额落地前胶囊只是透明的落点（读屏另有下面的状态文字），落地后才显示计数 */}
          {(booked > 0 || flights.length > 0) && (
            <motion.span ref={pillRef} data-booked aria-hidden initial={{ opacity: 0 }} animate={{ opacity: booked > 0 ? 1 : 0 }} transition={{ duration: PILL_FADE_MS / 1000, ease: EASE_OUT }}
              className={cn('num inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-medium whitespace-nowrap', checked ? 'bg-ok-soft' : 'bg-fill')}>
              {checked ? <CheckCircle2 className="size-[18px] text-ok-text" aria-hidden /> : <Inbox className="size-[18px] text-text-2" aria-hidden />}
              {dr.booked(shownBooked)}
            </motion.span>
          )}
          <p className="sr-only" role="status">{booked > 0 ? dr.booked(booked) : ''}</p>
          <Link to="/import" className={buttonVariants({ variant: 'secondary' })}><Download aria-hidden />{dr.importBill}</Link>
          <Button disabled={!clean || confirmAll.isPending} onClick={confirmAllClick}><Check aria-hidden />{dr.confirmAll(clean)}</Button>
        </>} />
      <Segmented<Filter> label={dr.title} value={filter} onChange={(f) => setParams(f === 'all' ? {} : { filter: f }, { replace: true })} className="mb-4 max-w-full overflow-x-auto"
        options={(['all', 'problems', 'import', 'ai'] as const).map((k) => ({ value: k, label: <>{dr.filters[k]} <span className="ml-1 font-medium">{counts?.[k] ?? ''}</span></> }))} />
      {q.data && q.data.unmapped.length > 0 && <UnmappedBanner items={q.data.unmapped} accounts={accs} />}
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={5} /></Card> : !showList ? (
        <Card className="flex flex-col items-center py-12 text-center">
          <motion.span initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: (reduced() ? RM_FADE_MS : DUR_M) / 1000, ease: EASE_OUT }} className="mb-3 grid size-14 place-items-center rounded-full bg-ok-soft text-ok-text"><CheckCircle2 className="size-7" aria-hidden /></motion.span>
          {counts?.all ? <p className="text-[17px] font-semibold">{dr.emptyFilter}</p> : <><p className="text-[17px] font-semibold">{dr.doneTitle}</p><p className="mt-1 max-w-[40ch] text-[15px] text-text-2">{dr.doneLead}</p>
            <Link to="/import" className={buttonVariants({ variant: 'secondary', className: 'mt-4' })}><Download aria-hidden />{dr.importBill}</Link></>}
        </Card>
      ) : (
        <Card className="px-5 py-1">
          <ul ref={listRef}>
            <AnimatePresence initial={false} custom={landing} onExitComplete={() => setDrained(items ?? null)}>
              {groupByBatch(q.data.items).map((g) => 'items' in g ? (
                <motion.li key={`batch-${g.batchId}`} layout="position" transition={ROW_LAYOUT} variants={leaveVariants(g.items.map((d) => d.id))} exit="leave" className="-mx-3 overflow-hidden border-t border-sep py-3 first:border-t-0">
                  {/* 同批草稿放在浅底分组里，批次行在组顶；负外边距放在 li 上，免得浅底被 li 的 overflow-hidden 裁掉 */}
                  <div className="rounded-inner bg-fill/60 px-3">
                    <AiBatchHead d={g.items[0]} items={g.items} fly={fly} />
                    <ul>
                      <AnimatePresence initial={false} custom={landing}>
                        {g.items.map((d) => (
                          <motion.li key={d.id} data-draft-id={d.id} layout="position" transition={ROW_LAYOUT} variants={leaveVariants([d.id])} exit="leave" className="overflow-hidden border-t border-sep">
                            <DraftRow d={d} accounts={accs} cats={cats.data?.items ?? []} fly={fly} />
                          </motion.li>
                        ))}
                      </AnimatePresence>
                    </ul>
                  </div>
                </motion.li>
              ) : (
                <motion.li key={g.id} data-draft-id={g.id} layout="position" transition={ROW_LAYOUT} variants={leaveVariants([g.id])} exit="leave" className="overflow-hidden border-t border-sep first:border-t-0">
                  <DraftRow d={g} accounts={accs} cats={cats.data?.items ?? []} fly={fly} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </Card>
      )}
    </>
  );
}

// 修改 / 删除提议不是入账，确认后不进「已入账」计数
function DraftRow({ d, accounts, cats, fly }: { d: Draft; accounts: Account[]; cats: Category[]; fly: Fly }) {
  return d.kind === 'transaction' ? <TxDraft d={d} accounts={accounts} cats={cats} fly={fly} /> : d.kind === 'subscription' ? <SubDraft d={d} fly={fly} /> : <ProposalDraft d={d} accounts={accounts} cats={cats} />;
}

function UnmappedBanner({ items, accounts }: { items: { platform: string; raw: string; count: number }[]; accounts: Account[] }) {
  const map = useLedgerAction((x: { platform: string; raw: string; accountId: string }) => api.post<Result>('/api/pay-methods', x));
  return (
    <Card className="mb-4">
      <p className="mb-3 flex items-start gap-2 rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] text-warn-text"><CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden />{dr.unmappedBanner(items.length)}</p>
      <div className="grid gap-2">
        {items.map((u) => (
          <label key={`${u.platform}|${u.raw}`} className="flex flex-wrap items-center gap-2 text-[15px]">
            <span>{t.platform[u.platform]}「{u.raw}」</span><ArrowRight className="size-4 text-text-2" aria-hidden />
            <Select className="h-10 w-auto min-w-[200px]" value="" onValueChange={(v) => v && map.mutate({ platform: u.platform, raw: u.raw, accountId: v })}
              items={[{ value: '', label: dr.selectAccount }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} />
            <span className="num text-[13px] text-text-2">{t.ui.common.count(u.count)}</span>
          </label>
        ))}
      </div>
    </Card>
  );
}

function CategorySelect({ value, onChange, cats, kind, invalid }: { value: string; onChange: (v: string) => void; cats: Category[]; kind: 'expense' | 'income'; invalid?: boolean }) {
  const list = cats.filter((c) => c.kind === kind);
  return (
    <Select aria-label={dr.category} className="h-9 w-[168px] text-base md:text-[15px]" value={value} onValueChange={onChange} invalid={invalid}
      items={[{ value: '', label: dr.pickCategory }, ...categoryItems(list, { selected: value, placeholder: dr.pickCategory })]} />
  );
}

/** 分隔点两侧用不换行空格，换行时「·」不会落到下一行开头 */
const SEP = '\u00a0·\u00a0';
/** 来源标签：AI 草稿显示「AI · 令牌名 · 来源说明」；extra 接在后面（批次条数） */
function SourceTag({ d, extra }: { d: Draft; extra?: React.ReactNode }) {
  const Icon = SRC_ICON[d.source];
  return (
    <span className="min-w-0 break-words leading-6">
      <span className="inline-flex h-6 items-center gap-1 rounded-md bg-fill px-2 align-top font-medium text-[color-mix(in_srgb,var(--text)_72%,var(--text-2))]"><Icon className="size-3.5" aria-hidden />{d.tokenName ? dr.aiSource(d.tokenName) : d.sourceLabel}</span>
      {d.sourceNote && <>{SEP}{d.sourceNote}</>}
      {extra && <>{SEP}{extra}</>}
    </span>
  );
}
function Head({ d }: { d: Draft }) {
  const p = d.payload;
  return (
    <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-text-2">
      <SourceTag d={d} />
      {p.date && <span className="num">{mdw(p.date)}{p.time ? ` ${p.time}` : ''}</span>}
    </div>
  );
}
/** 批次行：条数与按钮都按整批待处理的草稿算（服务端给出，不受当前筛选影响），与整批操作的实际范围一致 */
function AiBatchHead({ d, items, fly }: { d: Draft; items: Draft[]; fly: Fly }) {
  const [asking, setAsking] = useState(false);
  const confirm = useLedgerAction(() => api.post<Result<{ confirmed: number }>>(`/api/drafts/batches/${d.batchId}/confirm`));
  const confirmBatch = () => {
    const ids = cleanTx(items);
    confirm.mutate(undefined, { onSuccess: (r) => { if (r.ok) fly.book((r as Result<{ confirmed: number }>).data?.confirmed ?? 0, ids); } });
  };
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/batches/${d.batchId}/discard`), { onDone: () => setAsking(false) });
  const discardBatch = () => {
    const ids = items.map((x) => x.id);
    fly.drop(ids);
    discard.mutate(undefined, { onError: () => fly.undrop(ids) });
  };
  return (
    <div data-ai-batch={d.batchId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <p className="min-w-0 text-[13px] text-text-2">
        <SourceTag d={d} extra={<span className="num font-medium text-text">{dr.batchCount(d.batchPending)}</span>} />
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" className={TAP} disabled={discard.isPending} onClick={() => setAsking(true)}>{dr.discardBatch}</Button>
        <Button variant="secondary" size="sm" className={TAP} disabled={!d.batchClean || confirm.isPending} onClick={confirmBatch}><Check aria-hidden />{dr.confirmBatch(d.batchClean)}</Button>
      </div>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title={dr.discardBatchTitle(d.batchPending)} body={dr.discardBatchBody} confirmLabel={dr.discardBatchConfirm(d.batchPending)}
        busy={discard.isPending} onConfirm={discardBatch} />
    </div>
  );
}
function Blockers({ d }: { d: Draft }) {
  if (!d.blockers.length) return null;
  return (
    <ul className="mt-2 grid gap-1">
      {d.blockers.map((b) => <li key={b.code} className="flex items-start gap-1.5 text-[14px] font-medium text-warn-text"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{b.message}</li>)}
    </ul>
  );
}

function TxDraft({ d, accounts, cats, fly }: { d: Draft; accounts: Account[]; cats: Category[]; fly: Fly }) {
  const p = d.payload;
  const [categoryId, setCategoryId] = useState(p.categoryId ?? '');
  const [categoryError, setCategoryError] = useState('');
  const update = useLedgerAction((edits: Record<string, unknown>) => api.put<Result>(`/api/drafts/${d.id}`, edits), { silent: true });
  // 付款方式还没对应时，行内选账户等同于记住对应：同批与以后导入的同名付款方式都会对上
  const map = useLedgerAction((x: { raw: string; accountId: string }) => api.post<Result>('/api/pay-methods', { platform: p.platform, ...x }));
  const pickAccount = (accountId: string) => {
    const raw = d.flags.unmappedPayMethod;
    if (raw && p.platform && accountId) map.mutate({ raw, accountId });
    else update.mutate({ accountId });
  };
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/confirm`, { edits: categoryId !== (p.categoryId ?? '') ? { categoryId: categoryId || null } : {} }), {
    fieldErrors: ['categoryId'],
    onDone: (r) => { if (r.ok) fly.book(1, [d.id]); },
  });
  // 服务端以 categoryId 拒绝（分类已删除、收支类型对不上）时，原因显示在分类下拉下方
  const confirmTx = () => confirm.mutate(undefined, { onError: (e) => { if (e instanceof ApiError && e.field === 'categoryId') setCategoryError(e.message); } });
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/discard`));
  const dup = useLedgerAction((decision: 'keep' | 'discard') => api.post<Result>(`/api/drafts/${d.id}/duplicate`, { decision }));
  // 用导入的这条替换订阅记的那笔：等于确认这条，行内改过的分类一并带上
  const replace = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/duplicate`, { decision: 'replace', edits: categoryId !== (p.categoryId ?? '') ? { categoryId: categoryId || null } : {} }), {
    fieldErrors: ['categoryId'],
    onDone: (r) => { if (r.ok) fly.book(1, [d.id]); },
  });
  const replaceTx = () => replace.mutate(undefined, { onError: (e) => { if (e instanceof ApiError && e.field === 'categoryId') setCategoryError(e.message); } });
  const discardTx = (go: () => void) => { fly.drop([d.id]); go(); };
  const undrop = { onError: () => fly.undrop([d.id]) };
  const sign = p.kind === 'expense' ? -p.amount : p.amount;
  const unresolvedDup = d.flags.suspectedDuplicateOf && !d.flags.duplicateResolved;
  return (
    <div className="grid gap-3 py-4 sm:grid-cols-[1fr_auto_148px] sm:gap-5">
      <div className="min-w-0">
        <Head d={d} />
        <div className="flex items-baseline justify-between gap-3">
          <p className="truncate text-[17px] font-semibold">{p.merchantName || t.kind[p.kind]}</p>
          <Money value={sign} currency={p.currency} sign={p.kind !== 'expense'} className="text-[17px] font-semibold sm:hidden" data-fly-amount />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[14px] text-text-2">
          {d.flags.needsManual && (
            <Select aria-label={dr.kind} className="h-9 w-auto text-base md:text-[15px]" value="" onValueChange={(v) => v && update.mutate({ kind: v })}
              items={[{ value: '', label: `${dr.needsManual}：${t.kind[p.kind]}?` }, ...(['expense', 'income', 'refund'] as const).map((k) => ({ value: k, label: t.kind[k] }))]} />
          )}
          {/* 来源与分类同一种写法：文字标签 + 等宽下拉 */}
          <span className="inline-flex items-center gap-1.5">{dr.account}
            <Select aria-label={dr.account} className="h-9 w-[168px] text-base md:text-[15px]" value={p.accountId ?? ''} invalid={!p.accountId} onValueChange={pickAccount}
              items={[...(!p.accountId ? [{ value: '', label: d.flags.unmappedPayMethod ? `「${d.flags.unmappedPayMethod}」→ ${dr.selectAccount}` : dr.selectAccount }] : []), ...accounts.map((a) => ({ value: a.id, label: a.name }))]} />
          </span>
          <span className="inline-flex items-center gap-1.5">{dr.category}<CategorySelect value={categoryId} onChange={(v) => { setCategoryId(v); setCategoryError(''); }} cats={cats} kind={p.kind === 'income' ? 'income' : 'expense'} invalid={!!categoryError || (!!d.flags.unknownMerchant && !categoryId) || (categoryId === (p.categoryId ?? '') && d.blockers.some((b) => b.code === 'categoryInvalid'))} /></span>
        </div>
        {categoryError && <p className="mt-1.5 text-[13px] font-medium text-warn-text" role="alert">{categoryError}</p>}
        {p.note && <p className="mt-2 text-[14px] text-text-2">{p.note}</p>}
        {d.duplicateOf && <p className="num mt-2 flex items-center gap-1.5 text-[14px] text-text-2"><Copy className="size-4" aria-hidden />{dr.existing(`${mdw(d.duplicateOf.date)} ${d.duplicateOf.merchantName} ${formatMoney(d.duplicateOf.amount, d.duplicateOf.currency)} · ${d.duplicateOf.sourceLabel}`)}</p>}
        {p.kind === 'refund' && <p className="num mt-2 flex items-center gap-1.5 text-[14px] text-text-2"><RotateCcw className="size-4" aria-hidden />{d.refundTarget ? dr.refundOf(`${md(d.refundTarget.date)} ${d.refundTarget.merchantName} ${formatMoney(d.refundTarget.amount)}`) : dr.refundUnlinked}</p>}
        {/* 行内已改了分类时，未知商户与分类问题两条阻止项按新选择不再显示，确认时由服务端再判 */}
        <Blockers d={{ ...d, blockers: d.blockers.filter((b) => !(b.code === 'unknownMerchant' && categoryId) && !(b.code === 'categoryInvalid' && (categoryId !== (p.categoryId ?? '') || categoryError))) }} />
        <Attachments items={d.attachments} className="mt-3" />
      </div>
      <Money value={sign} currency={p.currency} sign={p.kind !== 'expense'} className="hidden pt-6 text-right text-[17px] font-semibold sm:block" data-fly-amount />
      <div className="flex flex-wrap items-start gap-2 sm:flex-col sm:items-stretch">
        {unresolvedDup ? (
          <>
            {d.duplicateOf?.canReplace && <Button variant="secondary" size="sm" className={TAP} disabled={replace.isPending || !!categoryError} onClick={replaceTx}>{dr.replaceWithThis}</Button>}
            <Button variant="secondary" size="sm" className={TAP} onClick={() => dup.mutate('keep')}>{dr.keepBoth}</Button>
            <Button variant="destructive" size="sm" className={TAP} onClick={() => discardTx(() => dup.mutate('discard', undrop))}>{dr.discardThis}</Button>
            <Button size="sm" className={TAP} disabled={confirm.isPending || !!categoryError} onClick={confirmTx}><Check aria-hidden />{dr.confirm}</Button>
          </>
        ) : (
          <>
            <Button size="sm" className={TAP} disabled={confirm.isPending || !!categoryError} onClick={confirmTx}><Check aria-hidden />{dr.confirm}</Button>
            <Button variant="secondary" size="sm" className={TAP} onClick={() => discardTx(() => discard.mutate(undefined, undrop))}>{dr.discard}</Button>
          </>
        )}
      </div>
    </div>
  );
}

function SubDraft({ d, fly }: { d: Draft; fly: Fly }) {
  const p = d.payload;
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/confirm`, {}), { onDone: (r) => { if (r.ok) fly.book(1, [d.id]); } });
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/discard`));
  return (
    <div className="grid gap-3 py-4 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <Head d={{ ...d, payload: { ...p, date: '' } }} />
        <div className="flex items-center gap-3">
          <SubIcon name={p.name ?? ''} categoryName={d.categoryLabel} size={36} />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-accent-text">{dr.subDraft}</p>
            <p className="truncate text-[17px] font-semibold">{p.name}</p>
            <p className="num text-[14px] text-text-2">{p.cycle ? t.cycleLabel(p.cycle.every, p.cycle.unit) : ''} · <span data-fly-amount>{formatMoney(p.amount, p.currency)}</span>{p.startDate ? ` · ${t.ui.subForm.start} ${md(p.startDate)}` : ''}</p>
          </div>
        </div>
        {/* 与上面的标题列左缘对齐：图标 36px + 间距 12px */}
        <p className="num mt-2 pl-12 text-[14px] text-text-2">{t.ui.controls.labelled(t.ui.subForm.autoPost, onOff(p.autoPost ?? SUB_DEFAULTS.autoPost))} · {t.ui.controls.labelled(t.ui.subForm.remind, t.ui.common.days(p.remindDays ?? SUB_DEFAULTS.remindDays))}</p>
        {p.note && <p className="mt-2 text-[14px] text-text-2">{p.note}</p>}
        <Attachments items={d.attachments} className="mt-3" />
      </div>
      <div className="flex gap-2 sm:w-[160px] sm:flex-col">
        <Button size="sm" className={TAP} onClick={() => confirm.mutate(undefined)}><Check aria-hidden />{dr.confirmSub}</Button>
        <Button variant="secondary" size="sm" className={TAP} onClick={() => { fly.drop([d.id]); discard.mutate(undefined, { onError: () => fly.undrop([d.id]) }); }}>{dr.discard}</Button>
      </div>
    </div>
  );
}

const FIELD_LABEL: Record<string, string> = {
  date: t.ui.tx.date, amount: t.ui.quickAdd.amount, merchantName: t.ui.tx.merchant, categoryId: t.ui.tx.category, accountId: t.ui.tx.account, note: t.ui.tx.note,
  name: t.ui.subForm.name, cycleUnit: t.ui.subForm.unit, cycleEvery: t.ui.subForm.every, startDate: t.ui.subForm.start, trialEnd: t.ui.subForm.trialEnd,
  autoPost: t.ui.subForm.autoPost, remindDays: t.ui.subForm.remind,
};
const onOff = (v: boolean) => (v ? dr.on : dr.off);
function ProposalDraft({ d, accounts, cats }: { d: Draft; accounts: Account[]; cats: Category[] }) {
  const p = d.payload;
  const [asking, setAsking] = useState(false);
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/confirm`, {}));
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/discard`));
  const refresh = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/refresh`));
  const show = (k: string, v: unknown) => {
    if (v == null || v === '') return '—';
    // 金额按原记录的币种显示（订阅取订阅币种）
    if (k === 'amount') return formatMoney(Number(v), d.targetSubscription?.currency ?? d.target?.currency);
    if (k === 'accountId') return accounts.find((a) => a.id === v)?.name ?? String(v);
    if (k === 'cycleUnit') return t.cycleUnit[String(v)] ?? String(v);
    if (k === 'categoryId') {
      const c = cats.find((x) => x.id === v);
      const parent = c?.parentId ? cats.find((x) => x.id === c.parentId) : null;
      return c ? (parent ? `${parent.name} / ${c.name}` : c.name) : String(v);
    }
    if (k === 'date' || k === 'startDate' || k === 'trialEnd') return md(String(v));
    if (k === 'autoPost') return onOff(Boolean(v));
    if (k === 'remindDays') return t.ui.common.days(Number(v));
    return String(v);
  };
  const keys = Object.keys(p.after ?? p.before ?? {});
  return (
    <div className="grid gap-3 py-4 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <Head d={{ ...d, payload: { ...p, date: '' } }} />
        <p className="text-[13px] font-medium text-accent-text">{d.kind === 'modify' ? dr.proposalModify : dr.proposalDelete}</p>
        <p className="truncate text-[17px] font-semibold">{d.targetSubscription ? `${d.targetSubscription.name} · ${t.cycleLabel(d.targetSubscription.cycleEvery, d.targetSubscription.cycleUnit)} · ${formatMoney(d.targetSubscription.amount, d.targetSubscription.currency)}`
          : d.target ? `${d.target.merchantName} · ${mdw(d.target.date)} · ${formatMoney(d.target.amount, d.target.currency)}` : dr.targetGone}</p>
        {d.flags.conflict && <p className="mt-2 flex items-start gap-1.5 rounded-inner bg-warn-soft px-3 py-2 text-[14px] font-medium text-warn-text"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{d.blockers[0]?.message}</p>}
        <table className="mt-3 w-full max-w-[560px] text-[14px]">
          <thead><tr className="text-left text-text-2"><th className="py-1 pr-3 font-medium" /><th className="py-1 pr-3 font-medium">{d.kind === 'modify' ? dr.before : dr.toDelete}</th>{d.kind === 'modify' && <th className="py-1 font-medium">{dr.after}</th>}</tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-t border-sep">
                <th scope="row" className="py-1.5 pr-3 text-left font-medium text-text-2">{FIELD_LABEL[k] ?? k}</th>
                <td className="num py-1.5 pr-3">{show(k, p.before?.[k])}</td>
                {d.kind === 'modify' && <td className="num py-1.5 font-semibold text-accent-text">{show(k, p.after?.[k])}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {p.reason && <p className="mt-2 text-[14px] text-text-2">{dr.reason}：{p.reason}</p>}
        <Attachments items={d.attachments} className="mt-3" />
      </div>
      <div className="flex flex-wrap gap-2 sm:w-[200px] sm:flex-col">
        {/* 与普通草稿一致：主操作在前，丢弃在后；删除提议按危险操作处理：红色按钮，经二次确认才删除 */}
        {d.flags.conflict && !d.flags.conflict.deleted && <Button variant="secondary" size="sm" className={TAP} onClick={() => refresh.mutate(undefined)}><RefreshCw aria-hidden />{dr.refresh}</Button>}
        {!d.flags.conflict && (d.kind === 'delete'
          ? <Button variant="destructive" size="sm" className={TAP} onClick={() => setAsking(true)}>{dr.confirmDelete}</Button>
          : <Button size="sm" className={TAP} disabled={confirm.isPending} onClick={() => confirm.mutate(undefined)}><Check aria-hidden />{dr.confirmModify}</Button>)}
        <Button variant="secondary" size="sm" className={TAP} onClick={() => discard.mutate(undefined)}>{dr.discard}</Button>
      </div>
      {d.kind === 'delete' && (
        <ConfirmDialog open={asking} onOpenChange={setAsking} title={dr.deleteProposalTitle(d.target?.merchantName || d.title)} body={dr.deleteProposalBody} confirmLabel={dr.deleteProposalConfirm}
          busy={confirm.isPending} onConfirm={() => confirm.mutate(undefined, { onSettled: () => setAsking(false) })} />
      )}
    </div>
  );
}
