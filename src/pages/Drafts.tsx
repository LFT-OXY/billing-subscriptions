import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ArrowRight, Bot, Check, CheckCircle2, Copy, CreditCard, Download, FileText, RefreshCw, RotateCcw } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Card, CategoryOptions, ConfirmDialog, ErrorState, Money, PageHeader, Segmented, Select, SkeletonRows, SubIcon, md, mdw } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { flyToTransactions } from '@/lib/fly';
import { formatMoney, t } from '@/lib/i18n';
import { EASE_OUT } from '@/lib/motion';
import { useAccounts, useCategories, useDrafts, useLedgerAction } from '@/lib/queries';
import type { Account, Category, Draft } from '@/lib/types';

const dr = t.ui.drafts;
type Filter = 'all' | 'problems' | 'import' | 'ai';
const SRC_ICON = { alipay: FileText, wechat: FileText, ai: Bot, manual: FileText } as const;
/** 手机上把 32px 高的小按钮点击区扩到 44px，视觉大小不变；伪元素按内边距盒定位（按钮有 1px 边框），所以上下各扩 7px */
const TAP = "relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[7px] max-md:after:content-['']";
const EXIT = { opacity: 0, height: 0, transition: { duration: 0.24, ease: EASE_OUT } };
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
  const confirmAll = useLedgerAction(() => api.post<Result>('/api/drafts/confirm-all'), {
    onDone: (r) => { if (r.ok) flyToTransactions(listRef.current?.querySelector('li') ?? null); },
  });
  const counts = q.data?.counts;
  const clean = q.data?.summary.clean ?? 0;
  const accs = accounts.data?.items ?? [];
  return (
    <>
      <PageHeader title={dr.title} subtitle={counts ? dr.lead(counts.all) : ' '}
        actions={<>
          <Link to="/import" className={buttonVariants({ variant: 'secondary' })}><Download aria-hidden />{dr.importBill}</Link>
          <Button disabled={!clean || confirmAll.isPending} onClick={() => confirmAll.mutate(undefined)}><Check aria-hidden />{dr.confirmAll(clean)}</Button>
        </>} />
      <Segmented<Filter> label={dr.title} value={filter} onChange={(f) => setParams(f === 'all' ? {} : { filter: f }, { replace: true })} className="mb-4 max-w-full overflow-x-auto"
        options={(['all', 'problems', 'import', 'ai'] as const).map((k) => ({ value: k, label: <>{dr.filters[k]} <span className="ml-1 font-medium text-text-2">{counts?.[k] ?? ''}</span></> }))} />
      {q.data && q.data.unmapped.length > 0 && <UnmappedBanner items={q.data.unmapped} accounts={accs} />}
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={5} /></Card> : !q.data.items.length ? (
        <Card className="flex flex-col items-center py-12 text-center">
          <motion.span initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.24, ease: EASE_OUT }} className="mb-3 grid size-14 place-items-center rounded-full bg-ok-soft text-ok-text"><CheckCircle2 className="size-7" aria-hidden /></motion.span>
          {counts?.all ? <p className="text-[17px] font-semibold">{dr.emptyFilter}</p> : <><p className="text-[17px] font-semibold">{dr.doneTitle}</p><p className="mt-1 max-w-[40ch] text-[15px] text-text-2">{dr.doneLead}</p>
            <Link to="/import" className={buttonVariants({ variant: 'secondary', className: 'mt-4' })}><Download aria-hidden />{dr.importBill}</Link></>}
        </Card>
      ) : (
        <Card className="px-5 py-1">
          <ul ref={listRef}>
            <AnimatePresence initial={false}>
              {groupByBatch(q.data.items).map((g) => 'items' in g ? (
                <motion.li key={`batch-${g.batchId}`} layout="position" exit={EXIT} className="-mx-3 overflow-hidden border-t border-sep py-3 first:border-t-0">
                  {/* 同批草稿放在浅底分组里，批次行在组顶；负外边距放在 li 上，免得浅底被 li 的 overflow-hidden 裁掉 */}
                  <div className="rounded-inner bg-fill/60 px-3">
                    <AiBatchHead d={g.items[0]} />
                    <ul>
                      <AnimatePresence initial={false}>
                        {g.items.map((d) => (
                          <motion.li key={d.id} layout="position" exit={EXIT} className="overflow-hidden border-t border-sep">
                            <DraftRow d={d} accounts={accs} cats={cats.data?.items ?? []} />
                          </motion.li>
                        ))}
                      </AnimatePresence>
                    </ul>
                  </div>
                </motion.li>
              ) : (
                <motion.li key={g.id} layout="position" exit={EXIT} className="overflow-hidden border-t border-sep first:border-t-0">
                  <DraftRow d={g} accounts={accs} cats={cats.data?.items ?? []} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </Card>
      )}
    </>
  );
}

function DraftRow({ d, accounts, cats }: { d: Draft; accounts: Account[]; cats: Category[] }) {
  return d.kind === 'transaction' ? <TxDraft d={d} accounts={accounts} cats={cats} /> : d.kind === 'subscription' ? <SubDraft d={d} /> : <ProposalDraft d={d} accounts={accounts} cats={cats} />;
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
            <Select className="h-10 w-auto min-w-[200px]" value="" onChange={(e) => e.target.value && map.mutate({ platform: u.platform, raw: u.raw, accountId: e.target.value })}>
              <option value="">{dr.selectAccount}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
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
    <Select aria-label={dr.category} className="h-9 w-auto min-w-[150px] text-base md:text-[15px]" value={value} onChange={(e) => onChange(e.target.value)} invalid={invalid}>
      <option value="">{dr.pickCategory}</option>
      <CategoryOptions cats={list} selected={value} placeholder={dr.pickCategory} />
    </Select>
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
function AiBatchHead({ d }: { d: Draft }) {
  const [asking, setAsking] = useState(false);
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/batches/${d.batchId}/confirm`));
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/batches/${d.batchId}/discard`), { onDone: () => setAsking(false) });
  return (
    <div data-ai-batch={d.batchId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <p className="min-w-0 text-[13px] text-text-2">
        <SourceTag d={d} extra={<span className="num font-medium text-text">{dr.batchCount(d.batchPending)}</span>} />
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" className={TAP} disabled={discard.isPending} onClick={() => setAsking(true)}>{dr.discardBatch}</Button>
        <Button variant="secondary" size="sm" className={TAP} disabled={!d.batchClean || confirm.isPending} onClick={() => confirm.mutate(undefined)}><Check aria-hidden />{dr.confirmBatch(d.batchClean)}</Button>
      </div>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title={dr.discardBatchTitle(d.batchPending)} body={dr.discardBatchBody} confirmLabel={dr.discardBatchConfirm(d.batchPending)}
        busy={discard.isPending} onConfirm={() => discard.mutate(undefined)} />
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

function TxDraft({ d, accounts, cats }: { d: Draft; accounts: Account[]; cats: Category[] }) {
  const p = d.payload;
  const rowRef = useRef<HTMLDivElement>(null);
  const [categoryId, setCategoryId] = useState(p.categoryId ?? '');
  const [categoryError, setCategoryError] = useState('');
  const update = useLedgerAction((edits: Record<string, unknown>) => api.put<Result>(`/api/drafts/${d.id}`, edits), { silent: true });
  // 付款方式还没对应时，行内选账户等同于记住对应：同批与以后导入的同名付款方式都会对上
  const map = useLedgerAction((x: { raw: string; accountId: string }) => api.post<Result>('/api/pay-methods', { platform: p.platform, ...x }));
  const pickAccount = (field: 'accountId' | 'toAccountId', accountId: string) => {
    const raw = field === 'accountId' ? d.flags.unmappedPayMethod : d.flags.unmappedCounterpart;
    if (raw && p.platform && accountId) map.mutate({ raw, accountId });
    else update.mutate({ [field]: accountId });
  };
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/confirm`, { edits: categoryId !== (p.categoryId ?? '') ? { categoryId: categoryId || null } : {} }), {
    fieldErrors: ['categoryId'],
    onDone: (r) => r.ok && flyToTransactions(rowRef.current),
  });
  // 服务端以 categoryId 拒绝（分类已删除、收支类型对不上）时，原因显示在分类下拉下方
  const confirmTx = () => confirm.mutate(undefined, { onError: (e) => { if (e instanceof ApiError && e.field === 'categoryId') setCategoryError(e.message); } });
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/discard`));
  const dup = useLedgerAction((decision: 'keep' | 'discard') => api.post<Result>(`/api/drafts/${d.id}/duplicate`, { decision }));
  const sign = p.kind === 'expense' ? -p.amount : p.amount;
  const unresolvedDup = d.flags.suspectedDuplicateOf && !d.flags.duplicateResolved;
  return (
    <div ref={rowRef} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto_148px] sm:gap-5">
      <div className="min-w-0">
        <Head d={d} />
        <div className="flex items-baseline justify-between gap-3">
          <p className="truncate text-[17px] font-semibold">{p.merchantName || t.kind[p.kind]}</p>
          <Money value={sign} currency={p.currency} sign={p.kind !== 'expense' && p.kind !== 'transfer'} className="text-[17px] font-semibold sm:hidden" />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[14px] text-text-2">
          {d.flags.needsManual && (
            <Select aria-label={dr.kind} className="h-9 w-auto text-base md:text-[15px]" value="" onChange={(e) => e.target.value && update.mutate({ kind: e.target.value })}>
              <option value="">{dr.needsManual}：{t.kind[p.kind]}?</option>
              {(['expense', 'income', 'transfer', 'refund'] as const).map((k) => <option key={k} value={k}>{t.kind[k]}</option>)}
            </Select>
          )}
          <span className="inline-flex items-center gap-1.5"><CreditCard className="size-4" aria-hidden />
            <Select aria-label={dr.account} className="h-9 w-auto min-w-[140px] text-base md:text-[15px]" value={p.accountId ?? ''} invalid={!p.accountId} onChange={(e) => pickAccount('accountId', e.target.value)}>
              {!p.accountId && <option value="">{d.flags.unmappedPayMethod ? `「${d.flags.unmappedPayMethod}」→ ${dr.selectAccount}` : dr.selectAccount}</option>}
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </span>
          {p.kind === 'transfer' ? (
            <span className="inline-flex items-center gap-1.5"><ArrowRight className="size-4" aria-hidden />
              <Select aria-label={dr.toAccount} className="h-9 w-auto min-w-[140px] text-base md:text-[15px]" value={p.toAccountId ?? ''} invalid={!p.toAccountId} onChange={(e) => pickAccount('toAccountId', e.target.value)}>
                {!p.toAccountId && <option value="">{d.flags.unmappedCounterpart ? `「${d.flags.unmappedCounterpart}」→ ${dr.selectAccount}` : dr.selectAccount}</option>}
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">{dr.category}<CategorySelect value={categoryId} onChange={(v) => { setCategoryId(v); setCategoryError(''); }} cats={cats} kind={p.kind === 'income' ? 'income' : 'expense'} invalid={!!categoryError || (!!d.flags.unknownMerchant && !categoryId) || (categoryId === (p.categoryId ?? '') && d.blockers.some((b) => b.code === 'categoryInvalid'))} /></span>
          )}
        </div>
        {categoryError && <p className="mt-1.5 text-[13px] font-medium text-warn-text" role="alert">{categoryError}</p>}
        {p.note && <p className="mt-2 text-[14px] text-text-2">{p.note}</p>}
        {d.duplicateOf && <p className="num mt-2 flex items-center gap-1.5 text-[14px] text-text-2"><Copy className="size-4" aria-hidden />{dr.existing(`${mdw(d.duplicateOf.date)} ${d.duplicateOf.merchantName} ${formatMoney(d.duplicateOf.amount, d.duplicateOf.currency)} · ${d.duplicateOf.sourceLabel}`)}</p>}
        {p.kind === 'refund' && <p className="num mt-2 flex items-center gap-1.5 text-[14px] text-text-2"><RotateCcw className="size-4" aria-hidden />{d.refundTarget ? dr.refundOf(`${md(d.refundTarget.date)} ${d.refundTarget.merchantName} ${formatMoney(d.refundTarget.amount)}`) : dr.refundUnlinked}</p>}
        {/* 行内已改了分类时，未知商户与分类问题两条阻止项按新选择不再显示，确认时由服务端再判 */}
        <Blockers d={{ ...d, blockers: d.blockers.filter((b) => !(b.code === 'unknownMerchant' && categoryId) && !(b.code === 'categoryInvalid' && (categoryId !== (p.categoryId ?? '') || categoryError))) }} />
        <Attachments items={d.attachments} className="mt-3" />
      </div>
      <Money value={sign} currency={p.currency} sign={p.kind !== 'expense' && p.kind !== 'transfer'} className="hidden pt-6 text-right text-[17px] font-semibold sm:block" />
      <div className="flex flex-wrap items-start gap-2 sm:flex-col sm:items-stretch">
        {unresolvedDup ? (
          <>
            <Button variant="secondary" size="sm" className={TAP} onClick={() => dup.mutate('keep')}>{dr.keepBoth}</Button>
            <Button variant="destructive" size="sm" className={TAP} onClick={() => dup.mutate('discard')}>{dr.discardThis}</Button>
            <Button size="sm" className={TAP} disabled={confirm.isPending || !!categoryError} onClick={confirmTx}><Check aria-hidden />{dr.confirm}</Button>
          </>
        ) : (
          <>
            <Button size="sm" className={TAP} disabled={confirm.isPending || !!categoryError} onClick={confirmTx}><Check aria-hidden />{dr.confirm}</Button>
            <Button variant="secondary" size="sm" className={TAP} onClick={() => discard.mutate(undefined)}>{dr.discard}</Button>
          </>
        )}
      </div>
    </div>
  );
}

function SubDraft({ d }: { d: Draft }) {
  const p = d.payload;
  const confirm = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/confirm`, {}));
  const discard = useLedgerAction(() => api.post<Result>(`/api/drafts/${d.id}/discard`));
  return (
    <div className="grid gap-3 py-4 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <Head d={{ ...d, payload: { ...p, date: '' } }} />
        <div className="flex items-center gap-3">
          <SubIcon name={p.name ?? ''} size={36} />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-accent-text">{dr.subDraft}</p>
            <p className="truncate text-[17px] font-semibold">{p.name}</p>
            <p className="num text-[14px] text-text-2">{p.cycle ? t.cycleLabel(p.cycle.every, p.cycle.unit) : ''} · {formatMoney(p.amount, p.currency)}{p.startDate ? ` · ${t.ui.subForm.start} ${md(p.startDate)}` : ''}</p>
          </div>
        </div>
        {p.note && <p className="mt-2 text-[14px] text-text-2">{p.note}</p>}
        <Attachments items={d.attachments} className="mt-3" />
      </div>
      <div className="flex gap-2 sm:w-[160px] sm:flex-col">
        <Button size="sm" className={TAP} onClick={() => confirm.mutate(undefined)}><Check aria-hidden />{dr.confirmSub}</Button>
        <Button variant="secondary" size="sm" className={TAP} onClick={() => discard.mutate(undefined)}>{dr.discard}</Button>
      </div>
    </div>
  );
}

const FIELD_LABEL: Record<string, string> = {
  date: t.ui.tx.date, amount: t.ui.quickAdd.amount, merchantName: t.ui.tx.merchant, categoryId: t.ui.tx.category, accountId: t.ui.tx.account, note: t.ui.tx.note,
  name: t.ui.subForm.name, cycleUnit: t.ui.subForm.unit, cycleEvery: t.ui.subForm.every, startDate: t.ui.subForm.start, trialEnd: t.ui.subForm.trialEnd,
};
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
        <Button variant="secondary" size="sm" className={TAP} onClick={() => discard.mutate(undefined)}>{dr.discard}</Button>
        {d.flags.conflict && !d.flags.conflict.deleted && <Button variant="secondary" size="sm" className={TAP} onClick={() => refresh.mutate(undefined)}><RefreshCw aria-hidden />{dr.refresh}</Button>}
        {/* 删除提议按危险操作处理：红色按钮，经二次确认才删除 */}
        {!d.flags.conflict && (d.kind === 'delete'
          ? <Button variant="destructive" size="sm" className={TAP} onClick={() => setAsking(true)}>{dr.confirmDelete}</Button>
          : <Button size="sm" className={TAP} disabled={confirm.isPending} onClick={() => confirm.mutate(undefined)}><Check aria-hidden />{dr.confirmModify}</Button>)}
      </div>
      {d.kind === 'delete' && (
        <ConfirmDialog open={asking} onOpenChange={setAsking} title={dr.deleteProposalTitle(d.target?.merchantName || d.title)} body={dr.deleteProposalBody} confirmLabel={dr.deleteProposalConfirm}
          busy={confirm.isPending} onConfirm={() => confirm.mutate(undefined, { onSettled: () => setAsking(false) })} />
      )}
    </div>
  );
}
