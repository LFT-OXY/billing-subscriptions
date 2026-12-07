import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, Download, FileText, Info, PenLine, RotateCcw, Search, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/components/ui/button';
import { Attachments } from '@/components/Attachments';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Card, categoryItems, ConfirmDialog, EmptyState, ErrorState, Field, Money, PageHeader, SkeletonRows, StatusTag, mdw } from '@/components/common';
import { FilterTags, SourcePicker, ToggleChips, type SourceGroup } from '@/components/filters';
import { Select } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/calendar';
import { useQuickAdd } from '@/components/QuickAdd';
import { api, ApiError, type Result } from '@/lib/api';
import { formatMoney, t, toMajor, toMinor } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMe, useMerchants, useTransactions } from '@/lib/queries';
import type { Account, Attachment, Tx } from '@/lib/types';
import { addDays, addMonths, monthEnd } from '@shared/dates.ts';

const x = t.ui.tx;
const KIND_ICON = { expense: ArrowUp, income: ArrowDown, refund: RotateCcw };
const KINDS = ['expense', 'income', 'refund'] as const;
type Kind = (typeof KINDS)[number];
// 网址里的条件：来源 accountId、类型 kind 可重复出现（多选）；金额按元写，查询时换成分
const SINGLE_KEYS = ['keyword', 'from', 'to', 'categoryId', 'merchantId', 'min', 'max'] as const;
const MULTI_KEYS = ['accountId', 'kind'] as const;
// 面板里的条件：这些才显示为可删标签、计入「筛选」按钮上的数量
const PANEL_KEYS = ['accountId', 'kind', 'categoryId', 'merchantId', 'min', 'max'] as const;
const PAGE = 100;
// 来源分组顺序与设计稿一致：信用卡、花呗 / 白条、储蓄卡、支付平台、现金
const SOURCE_ORDER: Account['type'][] = ['credit', 'credit_line', 'debit', 'platform', 'cash'];

type Preset = 'all' | 'month' | 'last' | 'last3' | 'last30' | 'year';
const PRESETS: Preset[] = ['all', 'month', 'last', 'last3', 'last30', 'year'];
/** 常用日期范围的起止；「本月」「今年」与统计页一样含今天以后的日子 */
function presetRange(p: Preset, today: string): [string, string] {
  const ym = today.slice(0, 7);
  if (p === 'month') return [`${ym}-01`, monthEnd(ym)];
  if (p === 'last') return [`${addMonths(ym, -1)}-01`, monthEnd(addMonths(ym, -1))];
  if (p === 'last3') return [`${addMonths(ym, -2)}-01`, monthEnd(ym)];
  if (p === 'last30') return [addDays(today, -29), today];
  if (p === 'year') return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
  return ['', ''];
}

const DESKTOP = '(min-width: 768px)';
/** 桌面用弹层、手机用底部抽屉：跟随视口宽度切换 */
function useDesktop() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(DESKTOP); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(DESKTOP).matches,
  );
}

export function Transactions() {
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const quick = useQuickAdd();
  const [open, setOpen] = useState<Tx | null>(null);
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of SINGLE_KEYS) {
      const v = params.get(k);
      if (!v) continue;
      p.set(k, k === 'min' || k === 'max' ? String(toMinor(Number(v))) : v);
    }
    for (const k of MULTI_KEYS) for (const v of params.getAll(k)) if (v) p.append(k, v);
    p.set('limit', String(limit));
    return p.toString();
  }, [params, limit]);
  const q = useTransactions(qs);
  const filtered = [...SINGLE_KEYS, ...MULTI_KEYS].some((k) => params.get(k));
  /** 改一组网址参数：数组写成重复的同名参数，空值删掉 */
  const update = (changes: Record<string, string | string[]>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      next.delete(k);
      for (const one of Array.isArray(v) ? v : [v]) if (one) next.append(k, one);
    }
    setParams(next, { replace: true });
    setLimit(PAGE);
  };
  const groups = useMemo(() => {
    const m = new Map<string, Tx[]>();
    for (const tx of q.data?.items ?? []) m.set(tx.date, [...(m.get(tx.date) ?? []), tx]);
    return [...m];
  }, [q.data]);
  return (
    <>
      <PageHeader title={x.title} subtitle={x.lead} actions={<a href="/api/export/transactions.csv" className={buttonVariants({ variant: 'secondary' })}><Download aria-hidden />{x.export}</a>} />
      <FilterBar params={params} update={update} />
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

type Update = (changes: Record<string, string | string[]>) => void;

/** 顶部一行：搜索框、日期按钮、「筛选」按钮；下面是已选条件的可删标签 */
function FilterBar({ params, update }: { params: URLSearchParams; update: Update }) {
  const accounts = useAccounts(true);
  const cats = useCategories();
  const merchants = useMerchants();
  const accList = accounts.data?.items ?? [];
  const catList = cats.data?.items ?? [];
  const sources = params.getAll('accountId').filter(Boolean);
  const kinds = params.getAll('kind').filter((k): k is Kind => (KINDS as readonly string[]).includes(k));
  const min = params.get('min') ?? '';
  const max = params.get('max') ?? '';
  const catName = (id: string) => {
    const c = catList.find((v) => v.id === id);
    const parent = c?.parentId ? catList.find((v) => v.id === c.parentId) : null;
    return c ? (parent ? `${parent.name} / ${c.name}` : c.name) : t.ui.common.unknown;
  };
  const tags = [
    sources.length && { key: 'accountId', label: x.tag(x.account, sources.length === 1 ? accList.find((a) => a.id === sources[0])?.name ?? t.ui.common.unknown : x.nSources(sources.length)), onRemove: () => update({ accountId: [] }) },
    kinds.length && { key: 'kind', label: x.tag(x.kinds, kinds.map((k) => t.kind[k]).join(x.kindSep)), onRemove: () => update({ kind: [] }) },
    params.get('categoryId') && { key: 'categoryId', label: x.tag(x.category, catName(params.get('categoryId')!)), onRemove: () => update({ categoryId: '' }) },
    params.get('merchantId') && { key: 'merchantId', label: x.tag(x.merchant, merchants.data?.items.find((m) => m.id === params.get('merchantId'))?.name ?? t.ui.common.unknown), onRemove: () => update({ merchantId: '' }) },
    (min || max) && { key: 'amount', label: x.tag(x.amountShort, `${min || x.unbounded}${x.rangeSep}${max || x.unbounded}`), onRemove: () => update({ min: '', max: '' }) },
  ].filter((v): v is { key: string; label: string; onRemove: () => void } => !!v);
  const clearPanel = () => update(Object.fromEntries(PANEL_KEYS.map((k) => [k, ''])));
  const sourceGroups: SourceGroup[] = SOURCE_ORDER.map((type) => ({
    label: t.accountType[type],
    items: accList.filter((a) => a.type === type).map((a) => ({ id: a.id, name: a.name, last4: a.last4 })),
  })).filter((g) => g.items.length);
  const panel = (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{x.account}</p>
        <SourcePicker label={x.account} groups={sourceGroups} value={sources} onChange={(ids) => update({ accountId: ids })} />
      </div>
      <div className="grid gap-2">
        <p className="text-[14px] font-medium text-text-2">{x.kinds}</p>
        <ToggleChips multiple label={x.kinds} value={kinds} onChange={(v) => update({ kind: v })} options={KINDS.map((k) => ({ value: k, label: t.kind[k] }))} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={x.category} htmlFor="f-cat">
          <Select id="f-cat" value={params.get('categoryId') ?? ''} onValueChange={(v) => update({ categoryId: v })} items={[{ value: '', label: x.allCategories }, ...categoryItems(catList)]} />
        </Field>
        <Field label={x.merchant} htmlFor="f-m">
          <Select id="f-m" value={params.get('merchantId') ?? ''} onValueChange={(v) => update({ merchantId: v })}
            items={[{ value: '', label: x.allMerchants }, ...(merchants.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))]} />
        </Field>
      </div>
      <Field label={x.amount}>
        <div className="flex items-center gap-1.5">
          <Input key={`min-${min}`} inputMode="decimal" aria-label={x.min} placeholder={x.min} className="num" defaultValue={min} onBlur={(e) => update({ min: e.target.value.trim() })} />
          <span className="text-text-2">–</span>
          <Input key={`max-${max}`} inputMode="decimal" aria-label={x.max} placeholder={x.max} className="num" defaultValue={max} onBlur={(e) => update({ max: e.target.value.trim() })} />
        </div>
      </Field>
    </div>
  );
  return (
    <div className="mb-4 grid gap-3">
      <div className="grid grid-cols-2 gap-2.5 md:flex">
        <div className="relative col-span-2 md:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-2" aria-hidden />
          <Input type="search" aria-label={x.keyword} key={`kw-${params.get('keyword') ?? ''}`} className="pl-9" placeholder={x.searchPh} defaultValue={params.get('keyword') ?? ''}
            onKeyDown={(e) => e.key === 'Enter' && update({ keyword: (e.target as HTMLInputElement).value.trim() })} onBlur={(e) => update({ keyword: e.target.value.trim() })} />
        </div>
        <DateButton from={params.get('from') ?? ''} to={params.get('to') ?? ''} onChange={(from, to) => update({ from, to })} />
        <FilterPanel count={tags.length} onClear={clearPanel}>{panel}</FilterPanel>
      </div>
      <FilterTags tags={tags} onClearAll={clearPanel} />
    </div>
  );
}

/** 日期按钮：显示当前范围；弹层里是常用范围（2 列）与自选起止 */
function DateButton({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const today = me.data?.today ?? '';
  const preset = PRESETS.find((p) => { const [f, e] = presetRange(p, today); return f === from && e === to; });
  const label = preset ? x.presets[preset] : `${from || x.openEnd}${x.rangeSep}${to || x.openEnd}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={x.tag(x.dateRange, label)} className={cn(buttonVariants({ variant: 'secondary' }), 'h-11 min-w-0 justify-center md:w-auto')}>
        <CalendarDays aria-hidden />
        <span className="num truncate">{label}</span>
        <ChevronDown className="size-4 shrink-0 text-text-2" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="glass-pop w-[300px] gap-3 p-3">
        <ToggleChips label={x.dateRange} value={preset ?? ('' as Preset)} className="grid grid-cols-2 [&>button]:justify-center"
          options={PRESETS.map((p) => ({ value: p, label: x.presets[p] }))}
          onChange={(p) => { const [f, e] = presetRange(p, today); onChange(f, e); setOpen(false); }} />
        <p className="px-0.5 text-[13px] font-medium text-text-2">{x.custom}</p>
        <div className="flex items-center gap-1.5">
          <DatePicker aria-label={x.from} clearable value={from} onChange={(v) => onChange(v, to)} />
          <span className="text-text-2">–</span>
          <DatePicker aria-label={x.to} clearable value={to} onChange={(v) => onChange(from, v)} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** 「筛选」按钮与面板：桌面弹层（约 380px），手机底部抽屉；条件改了立刻生效，「完成」只是收起 */
function FilterPanel({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const trigger = (
    <>
      <SlidersHorizontal aria-hidden />
      {x.filter}
      {count > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-white/25 px-1.5 text-[13px] font-semibold">{count}</span>}
    </>
  );
  const triggerClass = cn(buttonVariants({ variant: count ? 'default' : 'secondary' }), 'h-11 min-w-0 justify-center');
  const label = count ? x.filterCount(count) : x.filter;
  const footer = (
    <div className="flex shrink-0 items-center justify-between border-t border-sep pt-3">
      <Button variant="ghost" onClick={onClear}>{x.clearFilters}</Button>
      <Button onClick={() => setOpen(false)}>{t.ui.common.done}</Button>
    </div>
  );
  // 条件区单独滚动，底部「清除条件」「完成」始终在面板里看得到（来源多时出现搜索框，内容会变长）
  const body = <div className="-mx-1 grid min-h-0 flex-1 gap-4 overflow-y-auto px-1 pb-1">{children}</div>;
  if (desktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label={label} className={triggerClass}>{trigger}</PopoverTrigger>
        <PopoverContent align="end" className="glass-pop max-h-[calc(100dvh-120px)] w-[380px] gap-4 overflow-hidden p-4">
          {body}
          {footer}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <>
      <button type="button" aria-label={label} aria-haspopup="dialog" className={triggerClass} onClick={() => setOpen(true)}>{trigger}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex flex-col overflow-hidden">
          <DialogTitle className="shrink-0 pr-10 text-[19px] font-semibold">{x.filter}</DialogTitle>
          {body}
          {footer}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TxRow({ tx, onOpen }: { tx: Tx; onOpen: () => void }) {
  const Icon = KIND_ICON[tx.kind];
  const sign = tx.kind === 'expense' ? -tx.amount : tx.amount;
  return (
    <li className="border-t border-sep first:border-t-0">
      <button onClick={onOpen} className="flex w-full items-center gap-3 py-3 text-left">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-fill text-text-2"><Icon className="size-[18px]" aria-hidden /></span>
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-[16px] font-medium">{tx.merchantName || tx.kindLabel}</span>
          <span className="num truncate text-[14px] text-text-2">{[tx.categoryLabel, tx.refundCategoryLabel && x.byOriginal(tx.refundCategoryLabel), tx.accountName, tx.time, tx.note].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-1">
          <Money value={sign} currency={tx.currency} sign={tx.kind !== 'expense'} className="text-[16px] font-semibold" />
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
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDel, setConfirmDel] = useState(false);
  // 附件单独取：没有附件或还没取到时不显示附件区
  const files = useQuery({ queryKey: ['ledger', 'tx-attachments', tx.id], queryFn: () => api.get<{ items: Attachment[] }>(`/api/transactions/${tx.id}/attachments`) });
  const save = useLedgerAction(() => api.put<Result>(`/api/transactions/${tx.id}`, {
    version: tx.version,
    changes: { date, amount: toMinor(Number(amount), tx.currency), note, merchantName: merchant, categoryId: categoryId || null },
  }), { fieldErrors: ['categoryId'], onDone: onClose });
  const del = useLedgerAction(() => api.del<Result>(`/api/transactions/${tx.id}?version=${tx.version}`), { onDone: onClose });
  const undoAuto = useLedgerAction(() => api.post<Result>(`/api/transactions/${tx.id}/undo-auto-post`), { onDone: onClose });
  const catList = (cats.data?.items ?? []).filter((c) => c.kind === (tx.kind === 'income' ? 'income' : 'expense'));
  const rows: [string, string | null][] = [
    [x.kind, tx.kindLabel], [x.source, tx.sourceLabel], [x.account, tx.accountName],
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
        <Field label={x.date} error={errors.date} htmlFor="te-date"><DatePicker id="te-date" value={date} onChange={setDate} /></Field>
        <Field label={`${t.ui.quickAdd.amount}（${tx.currency}）`} error={errors.amount} htmlFor="te-amt"><Input id="te-amt" inputMode="decimal" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!errors.amount} /></Field>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={x.merchant} htmlFor="te-m"><Input id="te-m" value={merchant} onChange={(e) => setMerchant(e.target.value)} /></Field>
        <Field label={x.category} error={errors.categoryId} htmlFor="te-c">
          <Select id="te-c" value={categoryId} onValueChange={(v) => { setCategoryId(v); setErrors(({ categoryId: _, ...rest }) => rest); }} invalid={!!errors.categoryId}
            items={[{ value: '', label: t.uncategorized }, ...categoryItems(catList, { selected: categoryId })]} />
        </Field>
      </div>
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
