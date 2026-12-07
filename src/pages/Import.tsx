import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Check, CheckCircle2, Download, FileSpreadsheet, FileText, Lightbulb, RefreshCw, Undo2, Upload } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, PageHeader, SkeletonRows, StatusTag, dateTime } from '@/components/common';
import { Select } from '@/components/ui/select';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useAccounts, useBatches, useDrafts, useLedgerAction } from '@/lib/queries';
import type { Batch } from '@/lib/types';

const im = t.ui.import;
interface Preview { platform: string; format: string; platformLabel: string; formatLabel: string; rowCount: number; toDrafts: number; skippedClosed: number; skippedNonConsumption: number; skippedDuplicate: number; needsManual: number; skippedMalformed: number; unmappedPayMethods: string[] }

export function Import() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ message: string; draftCount: number } | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const form = (f: File) => {
    const fd = new FormData();
    fd.append('file', f, f.name);
    return fd;
  };
  const choose = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setPreview(null);
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      setPreview(await api.post<Preview>('/api/imports/preview', form(f)));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.post<Result<{ draftCount: number }>>('/api/imports', form(file));
      toast(r.message, 'success');
      setDone({ message: r.message, draftCount: r.data?.draftCount ?? 0 });
      await qc.invalidateQueries({ queryKey: ['ledger'] });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'warning');
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setFile(null);
    setPreview(null);
    setError(null);
    setDone(null);
    if (input.current) input.current.value = '';
  };
  const step = done ? 3 : preview ? 2 : 1;
  return (
    <>
      <PageHeader title={im.title} subtitle={im.lead} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <ol className="mb-4 flex flex-wrap gap-2 text-[14px] font-medium">
            {[im.step1, im.step2, im.step3].map((s, i) => (
              <li key={s} aria-current={step === i + 1 ? 'step' : undefined} className={cn('inline-flex h-7 items-center gap-1.5 rounded-full px-3', step === i + 1 ? 'bg-accent-soft text-accent-text' : step > i + 1 ? 'bg-ok-soft text-ok-text' : 'bg-fill text-text-2')}>
                {step > i + 1 ? <><Check className="size-3.5" strokeWidth={3} aria-hidden /><span className="sr-only">{im.stepDone}</span></> : <span className="num">{i + 1}</span>}{s}
              </li>
            ))}
          </ol>
          {!preview && !done && (
            <label
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); void choose(e.dataTransfer.files[0]); }}
              className={cn('flex cursor-pointer flex-col items-center rounded-[16px] border-2 border-dashed px-6 py-10 text-center transition-colors', drag ? 'border-accent-c bg-accent-soft' : 'border-sep-strong bg-inset hover:bg-fill')}
            >
              <Upload className="mb-3 size-8 text-accent-text" aria-hidden />
              <span className="text-[17px] font-semibold">{busy ? t.ui.common.loading : im.drop}</span>
              <span className="mt-1 text-[14px] text-text-2">{im.formats}</span>
              <input ref={input} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(e) => void choose(e.target.files?.[0])} />
            </label>
          )}
          {error && <p role="alert" className="mt-3 rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] font-medium text-warn-text">{error}</p>}
          {preview && !done && (
            <div className="grid gap-4">
              <p className="flex items-center gap-2 text-[15px]"><FileSpreadsheet className="size-5 text-accent-text" aria-hidden /><span className="min-w-0 truncate font-medium">{file?.name}</span></p>
              <p className="text-[14px] text-text-2">{im.detected(preview.platformLabel, preview.formatLabel)}</p>
              <dl className="num grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[[im.toDrafts, preview.toDrafts, 'text-accent-text'], [im.closed, preview.skippedClosed, ''], [im.nonConsumption, preview.skippedNonConsumption, ''], [im.dup, preview.skippedDuplicate, ''], [im.malformedCount, preview.skippedMalformed, preview.skippedMalformed ? 'text-warn-text' : ''], [im.manual, preview.needsManual, preview.needsManual ? 'text-warn-text' : '']].map(([label, n, cls]) => (
                  <div key={label as string} className="rounded-inner bg-inset px-4 py-3"><dt className="text-[13px] text-text-2">{label}</dt><dd className={cn('text-[26px] font-bold', cls as string)}>{n}</dd></div>
                ))}
              </dl>
              {(preview.skippedNonConsumption > 0 || preview.toDrafts === 0) && (
                <p className="text-[14px] text-text-2">{preview.toDrafts === 0 && <span className="font-medium text-text">{im.allSkipped}</span>}{preview.skippedNonConsumption > 0 && im.nonConsumptionHint}</p>
              )}
              <p className="num text-[13px] text-text-2">{im.rows} {preview.rowCount}{preview.unmappedPayMethods.length ? ` · ${im.unmapped}：${preview.unmappedPayMethods.join('、')}` : ''}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={reset}>{im.again}</Button>
                {/* 整份都是非消费流水时也能完成导入：不进草稿箱，只留下导入记录与跳过计数 */}
                <Button disabled={busy || (preview.toDrafts === 0 && preview.skippedNonConsumption === 0)} onClick={submit}>{preview.toDrafts ? im.submit(preview.toDrafts) : im.submitNone}</Button>
              </div>
            </div>
          )}
          {done && <AfterImport result={done.message} draftCount={done.draftCount} onAgain={reset} />}
        </Card>
        <Card>
          <CardTitle as="h2">{im.how}</CardTitle>
          <ul className="grid gap-3 text-[14px] text-text-2">
            <li className="flex gap-2"><FileText className="mt-0.5 size-4 shrink-0" aria-hidden />{im.howAlipay}</li>
            <li className="flex gap-2"><FileText className="mt-0.5 size-4 shrink-0" aria-hidden />{im.howWechat}</li>
          </ul>
          <p className="mt-4 flex gap-2 rounded-inner bg-inset px-3 py-2.5 text-[14px]"><Lightbulb className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />{im.advice}</p>
        </Card>
      </div>
      <Batches />
    </>
  );
}

function AfterImport({ result, draftCount, onAgain }: { result: string; draftCount: number; onAgain: () => void }) {
  const drafts = useDrafts('all');
  const accounts = useAccounts();
  const map = useLedgerAction((x: { platform: string; raw: string; accountId: string }) => api.post<Result>('/api/pay-methods', x));
  const unmapped = drafts.data?.unmapped ?? [];
  return (
    <div className="grid gap-4">
      <p role="status" className="num flex gap-2 text-[15px]"><CheckCircle2 className="mt-0.5 size-[18px] shrink-0 text-ok-text" aria-hidden /><span>{result}</span></p>
      {unmapped.length > 0 && (
        <div>
          <p className="text-[17px] font-semibold">{im.mapTitle}</p>
          <p className="mb-3 text-[14px] text-text-2">{im.mapLead}</p>
          <div className="grid gap-2">
            {unmapped.map((u) => (
              <label key={`${u.platform}|${u.raw}`} className="flex flex-wrap items-center gap-2 text-[15px]">
                <span>{t.platform[u.platform]}「{u.raw}」</span><ArrowRight className="size-4 text-text-2" aria-hidden />
                <Select className="h-10 w-auto min-w-[200px]" value="" onValueChange={(v) => v && map.mutate({ platform: u.platform, raw: u.raw, accountId: v })}
                  items={[{ value: '', label: t.ui.drafts.selectAccount }, ...(accounts.data?.items ?? []).map((a) => ({ value: a.id, label: a.name }))]} />
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onAgain}>{im.again}</Button>
        {draftCount > 0 && <Link to="/drafts" className={buttonVariants()}>{im.goDrafts}<ArrowRight aria-hidden /></Link>}
      </div>
    </div>
  );
}

function Batches() {
  const q = useBatches();
  const [undo, setUndo] = useState<Batch | null>(null);
  const act = useLedgerAction((x: { id: string; op: 'reparse' | 'undo' }) => api.post<Result>(`/api/imports/${x.id}/${x.op}`), { onDone: () => setUndo(null) });
  return (
    <Card className="mt-5">
      <CardTitle>{im.batches}</CardTitle>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isPending ? <SkeletonRows rows={3} /> : !q.data.items.length ? <EmptyState icon={FileText} title={im.batchesEmpty} className="py-6" /> : (
        <ul>
          {q.data.items.map((b) => (
            // 手机上正文占满一行，状态与按钮另起一行；桌面同一行靠右
            <li key={b.id} className="flex flex-col gap-2 border-t border-sep py-3 first:border-t-0 sm:flex-row sm:items-center sm:gap-3">
              <div className="flex min-w-0 flex-1 gap-3">
                <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-text-2" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium break-all sm:truncate">{b.fileName}</p>
                  <p className="num text-[13px] text-text-2">{b.platformLabel} · {b.formatLabel} · {dateTime(b.importedAt)}</p>
                  <p className="num text-[13px] text-text-2">{im.batchMeta(b.confirmed, b.pending)} · {im.skippedMeta(b.skippedClosed, b.skippedNonConsumption, b.skippedDuplicate, b.skippedMalformed)}</p>
                </div>
              </div>
              {b.status === 'undone' ? <span className="pl-8 sm:pl-0"><StatusTag tone="neutral" label={im.undone} /></span> : (
                <div className="flex flex-wrap items-center gap-1.5 pl-8 sm:pl-0">
                  <StatusTag tone="success" label={im.active} status="matched" />
                  {b.hasFile && <a href={`/api/imports/${b.id}/file`} className={buttonVariants({ variant: 'secondary', size: 'sm' })}><Download aria-hidden />{im.download}</a>}
                  {b.hasFile && <Button size="sm" variant="secondary" onClick={() => act.mutate({ id: b.id, op: 'reparse' })}><RefreshCw aria-hidden />{im.reparse}</Button>}
                  <Button size="sm" variant="destructive" onClick={() => setUndo(b)}><Undo2 aria-hidden />{im.undo}</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!undo} onOpenChange={(o) => !o && setUndo(null)} title={im.undoTitle} body={im.undoBody} confirmLabel={im.undo} busy={act.isPending} onConfirm={() => undo && act.mutate({ id: undo.id, op: 'undo' })} />
    </Card>
  );
}
