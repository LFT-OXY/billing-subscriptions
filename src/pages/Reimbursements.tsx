import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Check, MoreHorizontal, Pencil, Plus, ReceiptText, Search, Trash2, Undo2 } from 'lucide-react';
import { REIMBURSEMENT_PURPOSES, reimbursementInputSchema, type Reimbursement, type ReimbursementInput } from '@shared/reimbursements.ts';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Card, ConfirmDialog, EmptyState, ErrorState, Field, Money, PageHeader, Segmented, SkeletonRows, StatusTag } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { t, toMajor, toMinor } from '@/lib/i18n';
import { useLedgerAction, useMe } from '@/lib/queries';
import { useReimbursements } from '@/lib/reimbursements';

const r = t.ui.reimbursements;
const PURPOSE_ITEMS = REIMBURSEMENT_PURPOSES.map((value) => ({ value, label: r.purposes[value] }));
type Status = 'pending' | 'paid' | 'all';
type Editor = { kind: 'new' } | { kind: 'edit'; item: Reimbursement };

export function Reimbursements() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<Reimbursement | null>(null);
  const status: Status = params.get('status') === 'paid' ? 'paid' : params.get('status') === 'all' ? 'all' : 'pending';
  const purpose = REIMBURSEMENT_PURPOSES.find((value) => value === params.get('purpose')) ?? '';
  const keyword = params.get('keyword') ?? '';
  const filters = new URLSearchParams();
  if (status !== 'all') filters.set('status', status);
  if (purpose) filters.set('purpose', purpose);
  if (keyword.trim()) filters.set('keyword', keyword.trim());
  const q = useReimbursements(filters.toString());
  const items = q.data?.pages.flatMap((page) => page.items) ?? [];
  const summary = q.data?.pages[0]?.summary;
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const mark = useLedgerAction((item: Reimbursement) => api.post<Result<Reimbursement>>(`/api/reimbursements/${item.id}/${item.paidOn ? 'pending' : 'paid'}`, { version: item.version }), { queryKey: ['reimbursements'] });
  const remove = useLedgerAction((item: Reimbursement) => api.del<Result>(`/api/reimbursements/${item.id}?version=${item.version}`), { queryKey: ['reimbursements'], onDone: () => setDeleting(null) });
  const clearFilters = () => setParams({ status: 'all' }, { replace: true });
  const hasRecords = summary && summary.pendingCount + summary.paidCount > 0;

  return (
    <>
      <PageHeader title={r.title} subtitle={r.lead} actions={<Button onClick={() => setEditor({ kind: 'new' })}><Plus aria-hidden />{r.add}</Button>} />
      {summary && (
        <section aria-label={r.summary} className="mb-5 border-y border-sep py-4">
          <dl className="grid grid-cols-1 gap-5 sm:max-w-[600px] sm:grid-cols-2 sm:gap-12">
            <div>
              <dt className="text-[14px] text-text-2">{r.pendingAmount}</dt>
              <dd className="mt-1 break-words text-[clamp(20px,5vw,30px)] leading-tight font-semibold"><Money value={summary.pendingAmount} /></dd>
              <dd className="num mt-1 text-[13px] text-text-2">{r.count(summary.pendingCount)}</dd>
            </div>
            <div>
              <dt className="text-[14px] text-text-2">{r.paidAmount}</dt>
              <dd className="mt-1 break-words text-[clamp(20px,5vw,30px)] leading-tight font-semibold"><Money value={summary.paidAmount} /></dd>
              <dd className="num mt-1 text-[13px] text-text-2">{r.count(summary.paidCount)}</dd>
            </div>
          </dl>
        </section>
      )}
      <div className="mb-4 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label={r.statusFilter} value={status} onChange={(value) => update({ status: value })} options={[{ value: 'pending', label: r.pending }, { value: 'paid', label: r.paid }, { value: 'all', label: r.all }]} />
          <Select aria-label={r.purpose} className="w-auto min-w-[140px]" value={purpose} onValueChange={(value) => update({ purpose: value })} items={[{ value: '', label: r.allPurposes }, ...PURPOSE_ITEMS]} />
        </div>
        <div className="relative max-w-[440px]">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-text-2" aria-hidden />
          <Input type="search" aria-label={r.search} placeholder={r.searchPlaceholder} maxLength={200} className="pl-10" value={keyword} onChange={(event) => update({ keyword: event.target.value })} />
        </div>
      </div>
      {q.isError && !q.data ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={4} /></Card> : !items.length ? (
        <Card><EmptyState icon={hasRecords ? Search : ReceiptText} title={hasRecords ? r.noMatch : r.emptyTitle} lead={hasRecords ? r.noMatchLead : r.emptyLead}
          action={hasRecords ? <Button variant="secondary" onClick={clearFilters}>{r.clearFilters}</Button> : <Button onClick={() => setEditor({ kind: 'new' })}><Plus aria-hidden />{r.add}</Button>} /></Card>
      ) : (
        <>
          <Card className="px-4 py-1 md:px-5">
            <ul aria-label={r.title}>
              {items.map((item) => (
                <li key={item.id} className="grid grid-cols-1 items-start gap-x-3 gap-y-3 border-t border-sep py-4 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_auto_auto] md:gap-x-6" data-reimbursement={item.id}>
                  <div className="min-w-0">
                    <button type="button" onClick={() => setEditor({ kind: 'edit', item })} aria-label={r.editRecord(item.title)} className="max-w-full rounded-sm text-left text-[16px] font-semibold [overflow-wrap:anywhere] outline-none hover:text-accent-text focus-visible:ring-3 focus-visible:ring-ring/50">{item.title}</button>
                    <p className="num mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-text-2"><span>{r.purposes[item.purpose]}</span><span>{r.submitted(item.submittedOn)}</span></p>
                    {item.note && <p className="mt-2 text-[14px] whitespace-pre-wrap text-text-2 [overflow-wrap:anywhere]">{item.note}</p>}
                  </div>
                  <div className="grid justify-items-start gap-1.5 sm:justify-items-end">
                    <Money value={item.amount} className="text-[18px] font-semibold" />
                    <StatusTag tone={item.paidOn ? 'success' : 'neutral'} label={item.paidOn ? r.paid : r.pending} status={item.paidOn ? 'paid' : 'expired'} />
                  </div>
                  <div className="flex items-center justify-end gap-1.5 sm:col-span-2 md:col-span-1 md:pt-0.5">
                    {item.paidOn ? <span className="num text-[12px] text-text-2">{r.markedOn(item.paidOn)}</span> : <Button variant="secondary" className="max-md:min-h-11" disabled={mark.isPending || q.isFetching} aria-label={r.markPaidFor(item.title)} onClick={() => mark.mutate(item)}><Check aria-hidden />{r.markPaid}</Button>}
                    <DropdownMenu>
                      <DropdownMenuTrigger aria-label={r.more(item.title)} className="grid size-11 shrink-0 place-items-center rounded-full text-text-2 outline-none hover:bg-fill hover:text-text focus-visible:ring-3 focus-visible:ring-ring/50">
                        <MoreHorizontal className="size-[18px]" aria-hidden />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setEditor({ kind: 'edit', item })}><Pencil aria-hidden />{t.ui.common.edit}</DropdownMenuItem>
                        {item.paidOn && <DropdownMenuItem disabled={mark.isPending || q.isFetching} onClick={() => mark.mutate(item)}><Undo2 aria-hidden />{r.undoPaid}</DropdownMenuItem>}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setDeleting(item)}><Trash2 aria-hidden />{t.ui.common.delete}</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 px-1">
            <p className="num text-[13px] text-text-2">{r.shown(items.length)}</p>
            {q.hasNextPage && <Button variant="secondary" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>{q.isFetchingNextPage ? r.loadingMore : r.loadMore}</Button>}
          </div>
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        </>
      )}
      <Dialog open={!!editor} onOpenChange={(open) => !open && setEditor(null)}>
        <DialogContent>{editor && me.data && <ReimbursementForm key={editor.kind === 'edit' ? editor.item.id : 'new'} editor={editor} today={me.data.today} onClose={() => setEditor(null)} />}</DialogContent>
      </Dialog>
      <ConfirmDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)} title={r.deleteTitle} body={r.deleteBody(deleting?.title ?? '')} confirmLabel={t.ui.common.delete} busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting, { onError: (error) => { if (error instanceof ApiError && error.status === 409) setDeleting(null); } })} />
    </>
  );
}

function ReimbursementForm({ editor, today, onClose }: { editor: Editor; today: string; onClose: () => void }) {
  const initial = editor.kind === 'edit' ? editor.item : null;
  const [title, setTitle] = useState(initial?.title ?? '');
  const [purpose, setPurpose] = useState(initial?.purpose ?? 'taxi');
  const [amount, setAmount] = useState(initial ? String(toMajor(initial.amount)) : '');
  const [submittedOn, setSubmittedOn] = useState(initial?.submittedOn ?? today);
  const [note, setNote] = useState(initial?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useLedgerAction((input: ReimbursementInput) => initial
    ? api.put<Result<Reimbursement>>(`/api/reimbursements/${initial.id}`, { ...input, version: initial.version })
    : api.post<Result<Reimbursement>>('/api/reimbursements', input), { queryKey: ['reimbursements'], onDone: onClose, fieldErrors: ['title', 'purpose', 'amount', 'submittedOn', 'note'] });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount.trim())) return setErrors({ amount: r.amountInvalid });
    const parsed = reimbursementInputSchema.safeParse({ title, purpose, amount: toMinor(Number(amount)), submittedOn, note });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (typeof field === 'string' && !next[field]) next[field] = issue.message;
      }
      return setErrors(next);
    }
    setErrors({});
    save.mutate(parsed.data, { onError: (error) => {
      if (error instanceof ApiError && error.field) setErrors({ [error.field]: error.message });
      if (error instanceof ApiError && error.status === 409) onClose();
    } });
  };
  return (
    <form className="grid gap-4" noValidate onSubmit={submit}>
      <DialogTitle className="pr-10 text-[19px] font-semibold">{initial ? r.edit : r.add}</DialogTitle>
      <Field label={r.titleLabel} required error={errors.title} htmlFor="reimbursement-title"><Input id="reimbursement-title" autoFocus maxLength={120} autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={r.titlePlaceholder} aria-invalid={!!errors.title} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={r.purpose} required error={errors.purpose} htmlFor="reimbursement-purpose">
          <Select id="reimbursement-purpose" value={purpose} invalid={!!errors.purpose} onValueChange={(value) => { const selected = REIMBURSEMENT_PURPOSES.find((item) => item === value); if (selected) setPurpose(selected); }} items={PURPOSE_ITEMS} />
        </Field>
        <Field label={r.amount} required error={errors.amount} htmlFor="reimbursement-amount"><Input id="reimbursement-amount" inputMode="decimal" autoComplete="off" className="num" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" aria-invalid={!!errors.amount} /></Field>
      </div>
      <Field label={r.submittedOn} required error={errors.submittedOn} htmlFor="reimbursement-submitted"><DatePicker id="reimbursement-submitted" value={submittedOn} onChange={setSubmittedOn} invalid={!!errors.submittedOn} /></Field>
      <Field label={r.note} error={errors.note} htmlFor="reimbursement-note">
        <textarea id="reimbursement-note" rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} placeholder={r.notePlaceholder} aria-invalid={!!errors.note}
          className="min-h-24 w-full resize-y rounded-ctl border border-input bg-card px-3 py-2 text-base outline-none placeholder:text-text-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-warn" />
      </Field>
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={save.isPending} onClick={onClose}>{t.ui.common.cancel}</Button>
        <Button type="submit" disabled={save.isPending}>{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}
