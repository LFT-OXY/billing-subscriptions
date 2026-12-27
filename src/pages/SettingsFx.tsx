import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardTitle, ConfirmDialog, ErrorState, Field, Segmented, SkeletonRows, StatusTag } from '@/components/common';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/calendar';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useLedgerAction } from '@/lib/queries';
import type { FxDay } from '@/lib/types';
import { parseRatePaste, splitBatchError, type BatchErrorBody } from '@/lib/fx-paste';
import { addMonths } from '@shared/dates.ts';

const st = t.ui.settings;

type FxCur = 'USD' | 'JPY';
const FX_MAX = 366;
const FX_TONE = { auto: 'neutral', manual: 'accent', missing: 'warning' } as const;

export function Fx({ today }: { today: string }) {
  const q = useQuery({ queryKey: ['ledger', 'fx'], queryFn: () => api.get<{ date: string; rates: { currency: string; rate: number | null; rateDate: string | null; fallback: boolean }[] }>('/api/fx') });
  const [currency, setCurrency] = useState<FxCur>('USD');
  return (
    <Card>
      <CardTitle>{st.fx}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{st.fxLead}</p>
      {/* 当前汇率单独取数；失败只影响这一块，月视图与批量填写用 /api/me 的今天照常可用 */}
      <div className="mb-4" data-fx-current>
        {q.isLoading ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState error={q.error} title={st.fxCurrentFailed} retryLabel={st.fxCurrentRetry} onRetry={() => void q.refetch()} /> : q.data && (
          <ul>
            <li className="pb-1 text-[13px] text-text-2">{st.fxToday(q.data.date)}</li>
            {q.data.rates.map((r) => (
              <li key={r.currency} className="num flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-sep py-2.5 text-[15px] first:border-t-0">
                <span className="whitespace-nowrap">1 {r.currency} = {r.rate ?? '—'} CNY</span>
                {r.rateDate ? <StatusTag tone={r.fallback ? 'warning' : 'neutral'} label={r.fallback ? `${t.ui.tx.fxFallback} · ${st.fxFrom(r.rateDate)}` : st.fxFrom(r.rateDate)} /> : <span className="text-[13px] text-text-2">{st.fxNone}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sep pt-4">
        <p className="text-[16px] font-medium">{st.fxHistory}</p>
        <Segmented label={st.fxCurrency} value={currency} onChange={setCurrency} options={(['USD', 'JPY'] as const).map((c) => ({ value: c, label: `${c} · ${t.currency[c]}` }))} />
      </div>
      <FxMonth key={currency} currency={currency} today={today} />
      <FxBatch currency={currency} />
    </Card>
  );
}

/** 月视图：每天的汇率与来源；手动的可勾选批量删除，每天都可单独改 */
function FxMonth({ currency, today }: { currency: FxCur; today: string }) {
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({ queryKey: ['ledger', 'fx-month', currency, month], queryFn: () => api.get<{ days: FxDay[]; lastManual: string | null }>(`/api/fx/month?${new URLSearchParams({ currency, month })}`) });
  // 翻页上限：当月与最晚一条手动汇率所在月中较晚的
  const lastManualMonth = q.data?.lastManual?.slice(0, 7) ?? '';
  const maxMonth = lastManualMonth > thisMonth ? lastManualMonth : thisMonth;
  // 今天之后的日子只显示填过手动汇率的，免得当月一长串「缺失」
  const days = (q.data?.days ?? []).filter((d) => d.date <= today || d.source === 'manual');
  const manual = days.filter((d) => d.source === 'manual').map((d) => d.date);
  const [picked, setPicked] = useState<string[]>([]);
  const sel = picked.filter((d) => manual.includes(d));
  const [confirm, setConfirm] = useState(false);
  const del = useLedgerAction(() => api.post<Result>('/api/fx/batch-delete', { currency, dates: sel }), { onDone: () => { setPicked([]); setConfirm(false); } });
  const [editing, setEditing] = useState<string | null>(null);
  const go = (n: number) => { setMonth(addMonths(month, n)); setPicked([]); setEditing(null); };
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <Button size="icon-sm" variant="ghost" aria-label={st.fxPrevMonth} onClick={() => go(-1)}><ChevronLeft aria-hidden /></Button>
        <p className="num text-[15px] font-semibold" aria-live="polite">{t.date.ym(month)}</p>
        <Button size="icon-sm" variant="ghost" aria-label={st.fxNextMonth} disabled={month >= maxMonth} onClick={() => go(1)}><ChevronRight aria-hidden /></Button>
      </div>
      {manual.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-inner bg-inset px-3 py-2">
          <label className="flex min-h-11 items-center gap-2 text-[14px]">
            <Checkbox checked={sel.length === manual.length} onCheckedChange={(on) => setPicked(on ? manual : [])} />
            {sel.length ? st.fxSelected(sel.length) : st.fxSelectAll}
          </label>
          <Button size="sm" variant="destructive" disabled={!sel.length} onClick={() => setConfirm(true)}><Trash2 aria-hidden />{st.fxDeleteSelected}</Button>
        </div>
      )}
      {q.isLoading ? <SkeletonRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <ul className="mt-1" data-fx-month={month}>
          {days.map((d) => editing === d.date
            ? <FxEditRow key={d.date} currency={currency} day={d} onClose={() => setEditing(null)} />
            : (
              <li key={d.date} data-fx-day={d.date} className="flex min-h-11 items-center gap-2 border-t border-sep text-[14px] first:border-t-0">
                {/* 勾选框外包 44px 点击区 */}
                <label className="-ml-2 flex size-11 shrink-0 items-center justify-center">
                  {d.source === 'manual' && <Checkbox aria-label={st.fxSelect(d.date)} checked={sel.includes(d.date)} onCheckedChange={() => setPicked(sel.includes(d.date) ? sel.filter((x) => x !== d.date) : [...sel, d.date])} />}
                </label>
                <span className="num w-[4.5rem] shrink-0">{t.date.md(d.date)}</span>
                {/* 汇率数字不截断，只让「自动 x」让位；手机上缺失标签只写「用 某日」，给汇率留出位置 */}
                <span className="num flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0">{d.rate ?? '—'}</span>
                  {d.source === 'manual' && d.autoRate != null && <span className="min-w-0 truncate text-[13px] text-text-2">{st.fxAutoWas(d.autoRate)}</span>}
                </span>
                {d.source === 'missing' && d.rateDate ? (
                  <>
                    <StatusTag tone={FX_TONE.missing} label={`${st.fxSource.missing} · ${st.fxUsing(t.date.md(d.rateDate))}`} className="max-md:hidden" />
                    <StatusTag tone={FX_TONE.missing} label={st.fxUsing(t.date.md(d.rateDate))} className="md:hidden" />
                  </>
                ) : <StatusTag tone={FX_TONE[d.source]} label={st.fxSource[d.source]} />}
                <Button size="icon-sm" variant="ghost" aria-label={st.fxEdit(d.date)} className="-mr-2 size-11" onClick={() => setEditing(d.date)}><Pencil aria-hidden /></Button>
              </li>
            ))}
        </ul>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={st.fxDeleteManyTitle(sel.length)} body={st.fxDeleteManyBody} confirmLabel={t.ui.common.delete} busy={del.isPending} onConfirm={() => del.mutate(undefined)} />
    </div>
  );
}

function FxEditRow({ currency, day, onClose }: { currency: FxCur; day: FxDay; onClose: () => void }) {
  const [rate, setRate] = useState(day.source === 'missing' ? '' : String(day.rate ?? ''));
  const [err, setErr] = useState('');
  const save = useLedgerAction(() => api.put<Result>('/api/fx', { date: day.date, currency, rate: Number(rate) }), { fieldErrors: true, onDone: onClose });
  const id = `fx-edit-${day.date}`;
  return (
    <li className="border-t border-sep py-2 first:border-t-0">
      <form className="flex flex-wrap items-start gap-2" onSubmit={(e) => { e.preventDefault(); setErr(''); save.mutate(undefined, { onError: (x) => { if (x instanceof ApiError && x.field) setErr(x.message); } }); }}>
        <Field label={`${t.date.md(day.date)} · ${st.fxRateOf(currency)}`} error={err} htmlFor={id} className="min-w-0 flex-1 basis-40">
          <Input id={id} inputMode="decimal" className="num" autoFocus value={rate} aria-invalid={!!err || undefined} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <div className="flex gap-2 pt-[26px]">
          <Button type="submit" size="sm" disabled={!rate || save.isPending}>{t.ui.common.save}</Button>
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
        </div>
      </form>
    </li>
  );
}

/** 批量填写：日期范围填同一汇率，或粘贴「日期,汇率」两列先预览再保存 */
function FxBatch({ currency }: { currency: FxCur }) {
  const [mode, setMode] = useState<'range' | 'paste'>('range');
  const [range, setRange] = useState({ from: '', to: '', rate: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [rowErr, setRowErr] = useState<Record<number, string>>({});
  const rows = parseRatePaste(text);
  const valid = rows.filter((r) => !r.error);
  const bad = rows.length - valid.length;
  const [general, setGeneral] = useState<string | null>(null);
  const onError = (formFields: string[]) => (x: Error) => {
    if (!(x instanceof ApiError)) return;
    const b = (x.body as { error?: BatchErrorBody } | undefined)?.error ?? { message: x.message, field: x.field };
    const r = splitBatchError(b, formFields, valid.map((v) => v.line));
    setErr(r.fields);
    setRowErr(r.rows);
    setGeneral(r.general);
  };
  const reset = () => { setErr({}); setRowErr({}); setGeneral(null); };
  const generalMsg = general && <p className="text-[13px] font-medium text-warn-text" role="alert">{general}</p>;
  const fill = useLedgerAction(() => api.post<Result>('/api/fx/batch', { currency, from: range.from, to: range.to, rate: Number(range.rate) }), { fieldErrors: true, onDone: () => setRange({ ...range, rate: '' }) });
  const savePaste = useLedgerAction(() => api.post<Result>('/api/fx/batch', { currency, items: valid.map((r) => ({ date: r.date, rate: r.rate })) }), { fieldErrors: true, onDone: () => setText('') });
  return (
    <div className="mt-4 grid gap-3 border-t border-sep pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[16px] font-medium">{st.fxBatch} · {currency}</p>
        <Segmented label={st.fxBatch} value={mode} onChange={(v) => { setMode(v); reset(); }} options={(['range', 'paste'] as const).map((k) => ({ value: k, label: st.fxModes[k] }))} />
      </div>
      {mode === 'range' ? (
        <form className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); reset(); fill.mutate(undefined, { onError: onError(['from', 'to', 'rate']) }); }}>
          <Field label={st.fxRangeFrom} error={err.from} htmlFor="fx-from"><DatePicker id="fx-from" invalid={!!err.from} value={range.from} onChange={(v) => setRange({ ...range, from: v, to: range.to || v })} /></Field>
          <Field label={st.fxRangeTo} error={err.to} htmlFor="fx-to"><DatePicker id="fx-to" invalid={!!err.to} value={range.to} onChange={(v) => setRange({ ...range, to: v })} /></Field>
          <Field label={st.fxRateOf(currency)} error={err.rate} htmlFor="fx-rate" className="col-span-2 sm:col-span-1"><Input id="fx-rate" inputMode="decimal" className="num" aria-invalid={!!err.rate || undefined} value={range.rate} onChange={(e) => setRange({ ...range, rate: e.target.value })} /></Field>
          <Button type="submit" variant="secondary" className="col-span-2 sm:col-span-1 sm:mt-[26px]" disabled={!range.from || !range.to || !range.rate || fill.isPending}>{st.fxFill}</Button>
          {generalMsg && <div className="col-span-full">{generalMsg}</div>}
        </form>
      ) : (
        <div className="grid gap-2">
          <Field label={st.fxPasteLabel} htmlFor="fx-paste">
            <textarea id="fx-paste" rows={4} placeholder={st.fxPastePlaceholder} value={text} onChange={(e) => { setText(e.target.value); reset(); }}
              className="num w-full rounded-ctl border border-input bg-card px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
          </Field>
          {rows.length > 0 && (
            <div className="grid gap-1" aria-live="polite">
              <p className="text-[13px] text-text-2">{st.fxPreview(valid.length, bad)}</p>
              <ul className="max-h-64 overflow-y-auto rounded-inner bg-inset px-3" data-fx-preview>
                {rows.map((r) => {
                  const e = r.error ?? rowErr[r.line];
                  return (
                    <li key={r.line} data-invalid={e ? '' : undefined} className="num flex items-start gap-2 border-t border-sep py-1.5 text-[14px] first:border-t-0">
                      <span className="w-6 shrink-0 text-text-2">{r.line}</span>
                      {e
                        ? <span className="min-w-0 flex-1 text-warn-text"><span className="break-all">{r.raw.trim()}</span> · <span className="font-medium">{e}</span></span>
                        : <span className="min-w-0 flex-1">{r.date} · 1 {currency} = {r.rate} CNY</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {(bad > 0 || valid.length > FX_MAX) && <p className="text-[13px] font-medium text-warn-text">{bad > 0 ? st.fxPasteFix : st.fxPasteTooMany(FX_MAX)}</p>}
          <Button variant="secondary" className="justify-self-start" disabled={!valid.length || bad > 0 || valid.length > FX_MAX || savePaste.isPending} onClick={() => { reset(); savePaste.mutate(undefined, { onError: onError([]) }); }}>{st.fxPasteSave(valid.length)}</Button>
          {generalMsg}
        </div>
      )}
    </div>
  );
}
