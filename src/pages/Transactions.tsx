import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowLeftRight, ArrowUp, Download, FileText, Info, PenLine, RotateCcw, Scale, Search, Trash2, Undo2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button, buttonVariants } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Card, CategoryOptions, ConfirmDialog, EmptyState, ErrorState, Field, Money, PageHeader, Select, SkeletonRows, StatusTag, mdw } from '@/components/common';
import { useQuickAdd } from '@/components/QuickAdd';
import { api, ApiError, type Result } from '@/lib/api';
import { formatMoney, t, toMajor, toMinor } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMerchants, useTransactions } from '@/lib/queries';
import type { Attachment, Tx } from '@/lib/types';

const x = t.ui.tx;
const KIND_ICON = { expense: ArrowUp, income: ArrowDown, refund: RotateCcw, transfer: ArrowLeftRight, adjustment: Scale };
const FILTER_KEYS = ['keyword', 'from', 'to', 'accountId', 'categoryId', 'merchantId', 'min', 'max'] as const;
const PAGE = 100;

export function Transactions() {
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const accounts = useAccounts(true);
  const cats = useCategories();
  const merchants = useMerchants();
  const quick = useQuickAdd();
  const [open, setOpen] = useState<Tx | null>(null);
  // 筛选写在网址里；金额按元输入，查询时换成分
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (!v) continue;
      p.set(k, k === 'min' || k === 'max' ? String(toMinor(Number(v))) : v);
    }
    p.set('limit', String(limit));
    return p.toString();
  }, [params, limit]);
  const q = useTransactions(qs);
  const filtered = FILTER_KEYS.some((k) => params.get(k));
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };
  const groups = useMemo(() => {
    const m = new Map<string, Tx[]>();
    for (const tx of q.data?.items ?? []) m.set(tx.date, [...(m.get(tx.date) ?? []), tx]);
    return [...m];
  }, [q.data]);
  const catList = cats.data?.items ?? [];
  return (
    <>
      <PageHeader title={x.title} subtitle={x.lead} actions={<a href="/api/export/transactions.csv" className={buttonVariants({ variant: 'secondary' })}><Download aria-hidden />{x.export}</a>} />
      <Card className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1.6fr_1fr_1fr_1fr_1.2fr]">
          <Field label={x.keyword} htmlFor="f-kw">
            <div className="relative"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-2" aria-hidden />
              <Input id="f-kw" key={`kw-${params.get('keyword') ?? ''}`} className="pl-9" placeholder={x.keywordPh} defaultValue={params.get('keyword') ?? ''} onKeyDown={(e) => e.key === 'Enter' && set('keyword', (e.target as HTMLInputElement).value.trim())} onBlur={(e) => set('keyword', e.target.value.trim())} />
            </div>
          </Field>
          <Field label={x.date}>
            <div className="flex items-center gap-1.5">
              <Input type="date" aria-label={x.from} className="num px-2" value={params.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
              <span className="text-text-2">–</span>
              <Input type="date" aria-label={x.to} className="num px-2" value={params.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
            </div>
          </Field>
          <Field label={x.account} htmlFor="f-acc">
            <Select id="f-acc" value={params.get('accountId') ?? ''} onChange={(e) => set('accountId', e.target.value)}>
              <option value="">{x.allAccounts}</option>
              {(accounts.data?.items ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
          <Field label={x.category} htmlFor="f-cat">
            <Select id="f-cat" value={params.get('categoryId') ?? ''} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">{x.allCategories}</option>
              <CategoryOptions cats={catList} />
            </Select>
          </Field>
          <Field label={x.merchant} htmlFor="f-m">
            <Select id="f-m" value={params.get('merchantId') ?? ''} onChange={(e) => set('merchantId', e.target.value)}>
              <option value="">{x.allMerchants}</option>
              {(merchants.data?.items ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label={x.amount}>
            <div className="flex items-center gap-1.5">
              <Input key={`min-${params.get('min') ?? ''}`} inputMode="decimal" aria-label={x.min} placeholder={x.min} className="num" defaultValue={params.get('min') ?? ''} onBlur={(e) => set('min', e.target.value.trim())} />
              <span className="text-text-2">–</span>
              <Input key={`max-${params.get('max') ?? ''}`} inputMode="decimal" aria-label={x.max} placeholder={x.max} className="num" defaultValue={params.get('max') ?? ''} onBlur={(e) => set('max', e.target.value.trim())} />
            </div>
          </Field>
        </div>
        {filtered && <div className="mt-3 text-right"><button className="text-[14px] font-semibold text-accent-text" onClick={() => setParams({}, { replace: true })}>{t.ui.common.reset}</button></div>}
      </Card>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={6} /></Card> : !groups.length ? (
        <Card>{filtered ? <EmptyState icon={Search} title={x.noMatch} lead={x.noMatchLead} /> : <EmptyState icon={FileText} title={x.emptyTitle} lead={x.emptyLead} action={<Button onClick={quick.open}>{t.ui.nav.quickAdd}</Button>} />}</Card>
      ) : (
        <div className="grid gap-3">
          {groups.map(([date, list]) => (
            <Card key={date} className="px-5 pt-4 pb-1">
              <div className="flex justify-between text-[14px] font-semibold text-text-2"><span className="num">{mdw(date)}</span><span className="num">{x.dayCount(list.length)}</span></div>
              <ul>{list.map((tx) => <TxRow key={tx.id} tx={tx} onOpen={() => setOpen(tx)} />)}</ul>
            </Card>
          ))}
          {q.data?.hasMore && <Button variant="secondary" className="justify-self-center" onClick={() => setLimit((n) => n + PAGE)}>{x.loadMore}</Button>}
        </div>
      )}
      <TxDialog tx={open} onClose={() => setOpen(null)} />
    </>
  );
}

function TxRow({ tx, onOpen }: { tx: Tx; onOpen: () => void }) {
  const Icon = KIND_ICON[tx.kind];
  const sign = tx.kind === 'expense' || tx.kind === 'transfer' ? -tx.amount : tx.amount;
  return (
    <li className="border-t border-sep first:border-t-0">
      <button onClick={onOpen} className="flex w-full items-center gap-3 py-3 text-left">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-fill text-text-2"><Icon className="size-[18px]" aria-hidden /></span>
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-[16px] font-medium">{tx.kind === 'transfer' ? `${tx.accountName} → ${tx.toAccountName}` : tx.merchantName || tx.kindLabel}</span>
          <span className="num truncate text-[14px] text-text-2">{[tx.kind === 'transfer' ? tx.kindLabel : tx.categoryLabel, tx.refundCategoryLabel && x.byOriginal(tx.refundCategoryLabel), tx.kind !== 'transfer' && tx.accountName, tx.time, tx.note].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-1">
          <Money value={sign} currency={tx.currency} sign={tx.kind === 'income' || tx.kind === 'refund' || (tx.kind === 'adjustment' && tx.amount > 0)} className="text-[16px] font-semibold" />
          <span className="flex flex-wrap justify-end gap-1">
            {tx.originalCurrency && <StatusTag tone="neutral" label={x.original(formatMoney(tx.originalAmount!, tx.originalCurrency))} />}
            {tx.currency !== 'CNY' && <StatusTag tone={tx.fxFallback ? 'warning' : 'neutral'} label={`≈ ${formatMoney(tx.amountCNY)}${tx.fxFallback ? ` · ${x.fxFallback}` : ''}`} />}
            {tx.subscriptionName && <StatusTag tone="neutral" label={tx.subscriptionName} status="active" />}
            {tx.refundOfTx && <StatusTag tone="neutral" label={x.refundOf(t.date.md(tx.refundOfTx.date))} />}
            <span className="hidden sm:inline"><StatusTag tone="neutral" label={tx.sourceLabel} /></span>
          </span>
        </span>
      </button>
    </li>
  );
}

function TxDialog({ tx, onClose }: { tx: Tx | null; onClose: () => void }) {
  return (
    <Dialog open={!!tx} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{tx && <TxEditor tx={tx} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}
function TxEditor({ tx, onClose }: { tx: Tx; onClose: () => void }) {
  const cats = useCategories();
  const [date, setDate] = useState(tx.date);
  const [amount, setAmount] = useState(String(toMajor(Math.abs(tx.amount), tx.currency)));
  const [merchant, setMerchant] = useState(tx.merchantName);
  const [categoryId, setCategoryId] = useState(tx.categoryId ?? '');
  const [note, setNote] = useState(tx.note);
  // 跨币种转账：到账金额按到账币种单独填写；同币种由服务端跟着金额走
  const crossCurrency = tx.kind === 'transfer' && !!tx.toCurrency && tx.toCurrency !== tx.currency;
  const [toAmount, setToAmount] = useState(crossCurrency && tx.toAmount != null ? String(toMajor(tx.toAmount, tx.toCurrency!)) : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDel, setConfirmDel] = useState(false);
  // 附件单独取：没有附件或还没取到时不显示附件区
  const files = useQuery({ queryKey: ['ledger', 'tx-attachments', tx.id], queryFn: () => api.get<{ items: Attachment[] }>(`/api/transactions/${tx.id}/attachments`) });
  const save = useLedgerAction(() => api.put<Result>(`/api/transactions/${tx.id}`, {
    version: tx.version,
    changes: { date, amount: tx.kind === 'adjustment' ? Math.sign(tx.amount) * toMinor(Number(amount), tx.currency) : toMinor(Number(amount), tx.currency), note, ...(tx.kind !== 'transfer' ? { merchantName: merchant, categoryId: categoryId || null } : {}), ...(crossCurrency ? { toAmount: toAmount.trim() === '' ? null : toMinor(Number(toAmount), tx.toCurrency!) } : {}) },
  }), { fieldErrors: ['categoryId'], onDone: onClose });
  const del = useLedgerAction(() => api.del<Result>(`/api/transactions/${tx.id}?version=${tx.version}`), { onDone: onClose });
  const undoAuto = useLedgerAction(() => api.post<Result>(`/api/transactions/${tx.id}/undo-auto-post`), { onDone: onClose });
  const catList = (cats.data?.items ?? []).filter((c) => c.kind === (tx.kind === 'income' ? 'income' : 'expense'));
  const rows: [string, string | null][] = [
    [x.kind, tx.kindLabel], [x.source, tx.sourceLabel], [x.account, tx.toAccountName ? `${tx.accountName} → ${tx.toAccountName}` : tx.accountName],
    [x.platformTxId, tx.platformTxId], [x.merchantOrderId, tx.merchantOrderId], [x.counterparty, tx.counterparty], [x.payMethod, tx.payMethodRaw], [x.status, tx.statusRaw],
  ];
  return (
    <form className="grid gap-4" noValidate onSubmit={(e) => { e.preventDefault(); setErrors({}); save.mutate(undefined, { onError: (err) => err instanceof ApiError && err.field && setErrors({ [err.field]: err.message }) }); }}>
      <DialogTitle className="pr-10 text-[19px] font-semibold">{x.detail} <span className="num ml-1 text-[14px] font-normal text-text-2">{x.version(tx.version)}</span></DialogTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-inner bg-inset px-4 py-3 text-[14px]">
        {rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-text-2">{k}</dt><dd className="num min-w-0 break-all">{v}</dd></div>)}
      </dl>
      <Attachments items={files.data?.items ?? []} />
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={x.date} error={errors.date} htmlFor="te-date"><Input id="te-date" type="date" className="num" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={`${t.ui.quickAdd.amount}（${tx.currency}）`} error={errors.amount} htmlFor="te-amt"><Input id="te-amt" inputMode="decimal" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount} /></Field>
        {crossCurrency && (
          <Field className="sm:col-start-2" label={`${t.ui.quickAdd.toAmount}（${tx.toCurrency}）`} error={errors.toAmount} htmlFor="te-toamt">
            <Input id="te-toamt" inputMode="decimal" className="num" value={toAmount} onChange={(e) => setToAmount(e.target.value)} aria-invalid={!!errors.toAmount} />
          </Field>
        )}
      </div>
      {tx.kind !== 'transfer' && tx.kind !== 'adjustment' && (
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <Field label={x.merchant} htmlFor="te-m"><Input id="te-m" value={merchant} onChange={(e) => setMerchant(e.target.value)} /></Field>
          <Field label={x.category} error={errors.categoryId} htmlFor="te-c">
            <Select id="te-c" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setErrors(({ categoryId: _, ...rest }) => rest); }} invalid={!!errors.categoryId}>
              <option value="">{t.uncategorized}</option>
              <CategoryOptions cats={catList} selected={categoryId} />
            </Select>
          </Field>
        </div>
      )}
      <Field label={x.note} htmlFor="te-n"><Input id="te-n" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {tx.fxFallback && <p className="flex items-center gap-1.5 text-[13px] text-warn-text"><Info className="size-3.5" aria-hidden />{x.fxFallback}</p>}
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-2">
          <Button type="button" variant="destructive" onClick={() => setConfirmDel(true)}><Trash2 aria-hidden />{t.ui.common.delete}</Button>
          {tx.source === 'subscription-auto' && <Button type="button" variant="secondary" onClick={() => undoAuto.mutate(undefined)}><Undo2 aria-hidden />{x.undoAuto}</Button>}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
          <Button type="submit" disabled={save.isPending || !!errors.categoryId}><PenLine aria-hidden />{t.ui.common.save}</Button>
        </div>
      </DialogFooter>
      <ConfirmDialog open={confirmDel} onOpenChange={setConfirmDel} title={x.deleteTitle} body={x.deleteBody} confirmLabel={t.ui.common.delete} onConfirm={() => del.mutate(undefined)} />
    </form>
  );
}
