import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Archive, ArchiveRestore, Banknote, CreditCard, Landmark, Pencil, Plus, Scale, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Card, EmptyState, ErrorState, Field, Money, PageHeader, Select, SkeletonRows, StatusTag } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { CURRENCIES, CURRENCY_CODES, formatMoney, t, toMajor, toMinor, type Currency } from '@/lib/i18n';
import { useAccounts, useLedgerAction, useMe } from '@/lib/queries';
import type { Account } from '@/lib/types';

const a = t.ui.accounts;
const GROUP: Record<Account['type'], string> = { credit: 'credit', credit_line: 'credit', debit: 'debit', platform: 'platform', cash: 'cash' };
const ICON = { credit: CreditCard, debit: Landmark, platform: Wallet, cash: Banknote } as const;

export function Accounts() {
  const q = useAccounts(true);
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<{ edit?: Account } | null>(params.get('add') ? {} : null);
  const [cal, setCal] = useState<Account | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const archive = useLedgerAction((x: { id: string; restore?: boolean }) => api.post<Result>(`/api/accounts/${x.id}/${x.restore ? 'unarchive' : 'archive'}`));
  useEffect(() => {
    if (params.get('add')) setParams({}, { replace: true });
  }, [params, setParams]);
  const items = q.data?.items ?? [];
  const live = items.filter((x) => !x.archived);
  const archived = items.filter((x) => x.archived);
  return (
    <>
      <PageHeader title={a.title} subtitle={a.lead} actions={<Button onClick={() => setForm({})}><Plus aria-hidden />{a.add}</Button>} />
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isPending ? <Card><SkeletonRows rows={5} /></Card> : !items.length ? (
        <Card><EmptyState icon={Wallet} title={a.emptyTitle} lead={a.emptyLead} action={<Button onClick={() => setForm({})}><Plus aria-hidden />{a.add}</Button>} /></Card>
      ) : (
        <>
          <Card className="mb-5"><p className="text-[14px] text-text-2">{a.netWorth}</p><Money value={q.data.netWorth} rolling className="text-[clamp(28px,2.6vw,36px)] font-bold" /></Card>
          {(['credit', 'debit', 'platform', 'cash'] as const).map((g) => {
            const list = live.filter((x) => GROUP[x.type] === g);
            if (!list.length) return null;
            const Icon = ICON[g];
            return (
              <section key={g} className="mb-5">
                <h2 className="mb-2 px-1 text-[15px] font-semibold text-text-2">{a.groups[g]}</h2>
                <Card className="px-5 py-1">
                  <ul>
                    {list.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center gap-3 border-t border-sep py-3.5 first:border-t-0">
                        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-fill text-text-2"><Icon className="size-5" aria-hidden /></span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[16px] font-medium">{x.name}</p>
                          <p className="num flex flex-wrap gap-x-2 text-[14px] text-text-2">
                            <span>{x.typeLabel}</span>{x.last4 && <span>{a.last4(x.last4)}</span>}{x.repaymentDay && <span>{a.repayment(x.repaymentDay)}</span>}{x.currency !== 'CNY' && <span>{x.currency}</span>}
                          </p>
                        </div>
                        {x.noBillImport && <StatusTag tone="neutral" label={a.noBill} />}
                        <div className="text-right">
                          <Money value={x.balance} currency={x.currency} className="block text-[17px] font-semibold" />
                          {x.currency !== 'CNY' && <span className="num text-[13px] text-text-2">≈ {formatMoney(x.balanceCNY)}</span>}
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setCal(x)}><Scale aria-hidden />{a.calibrate}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setForm({ edit: x })}><Pencil aria-hidden />{t.ui.common.edit}</Button>
                          <Button size="sm" variant="ghost" onClick={() => archive.mutate({ id: x.id })}><Archive aria-hidden />{a.archive}</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            );
          })}
          {archived.length > 0 && (
            <section>
              <button className="mb-2 px-1 text-[15px] font-semibold text-accent-text" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>{a.showArchived(archived.length)}</button>
              {showArchived && (
                <Card className="px-5 py-1">
                  <ul>{archived.map((x) => (
                    <li key={x.id} className="flex items-center gap-3 border-t border-sep py-3 first:border-t-0 text-text-2">
                      <span className="min-w-0 flex-1 truncate">{x.name}</span><Money value={x.balance} currency={x.currency} />
                      <Button size="sm" variant="secondary" onClick={() => archive.mutate({ id: x.id, restore: true })}><ArchiveRestore aria-hidden />{a.unarchive}</Button>
                    </li>
                  ))}</ul>
                </Card>
              )}
            </section>
          )}
        </>
      )}
      <AccountFormDialog state={form} onClose={() => setForm(null)} />
      <CalibrateDialog acc={cal} onClose={() => setCal(null)} />
    </>
  );
}

export function AccountFormDialog({ state, onClose, onSaved }: { state: { edit?: Account } | null; onClose: () => void; onSaved?: () => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{state && <AccountForm edit={state.edit} onDone={() => { onClose(); onSaved?.(); }} onCancel={onClose} />}</DialogContent>
    </Dialog>
  );
}
export function AccountForm({ edit, onDone, onCancel, inline }: { edit?: Account; onDone: () => void; onCancel?: () => void; inline?: boolean }) {
  const me = useMe();
  const [name, setName] = useState(edit?.name ?? '');
  const [type, setType] = useState<Account['type']>(edit?.type ?? 'credit');
  const [currency, setCurrency] = useState<Currency>(edit?.currency ?? 'CNY');
  const [opening, setOpening] = useState(edit ? String(toMajor(edit.openingBalance, edit.currency)) : '0');
  const [openingDate, setOpeningDate] = useState(edit?.openingDate ?? me.data?.today ?? '');
  const [repaymentDay, setRepaymentDay] = useState(edit?.repaymentDay ? String(edit.repaymentDay) : '');
  const [last4, setLast4] = useState(edit?.last4 ?? '');
  const [noBill, setNoBill] = useState(edit?.noBillImport ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const credit = type === 'credit' || type === 'credit_line';
  const body = { name, type, currency, openingBalance: toMinor(Number(opening || 0), currency), openingDate, repaymentDay: credit && repaymentDay ? Number(repaymentDay) : null, last4: last4 || null, noBillImport: noBill };
  const save = useLedgerAction(() => (edit ? api.put<Result>(`/api/accounts/${edit.id}`, { changes: body, version: edit.version }) : api.post<Result>('/api/accounts', body)), { onDone });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErrors({ name: t.rule.nameRequired });
    setErrors({});
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && err.field && setErrors({ [err.field]: err.message }) });
  };
  return (
    <form className="grid gap-4" noValidate onSubmit={submit}>
      {!inline && <DialogTitle className="pr-10 text-[19px] font-semibold">{edit ? a.formEdit : a.formAdd}</DialogTitle>}
      <Field label={a.name} required error={errors.name} htmlFor="af-name"><Input id="af-name" autoFocus placeholder={a.namePh} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={a.type} htmlFor="af-type">
          <Select id="af-type" value={type} onChange={(e) => setType(e.target.value as Account['type'])}>
            {(['credit', 'credit_line', 'debit', 'platform', 'cash'] as const).map((k) => <option key={k} value={k}>{t.accountType[k]}</option>)}
          </Select>
        </Field>
        <Field label={a.currency} htmlFor="af-cur">
          <Select id="af-cur" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} disabled={!!edit}>
            {CURRENCY_CODES.map((c) => <option key={c} value={c}>{c} {t.currency[c]}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`${a.opening}（${CURRENCIES[currency].symbol}）`} hint={credit ? a.openingHint : undefined} error={errors.openingBalance} htmlFor="af-open">
          <Input id="af-open" inputMode="decimal" className="num" value={opening} onChange={(e) => setOpening(e.target.value)} />
        </Field>
        <Field label={a.openingDate} error={errors.openingDate} htmlFor="af-od"><Input id="af-od" type="date" className="num" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {credit && <Field label={a.repaymentDay} error={errors.repaymentDay} htmlFor="af-rd"><Input id="af-rd" inputMode="numeric" className="num" placeholder="1–28" value={repaymentDay} onChange={(e) => setRepaymentDay(e.target.value)} aria-invalid={!!errors.repaymentDay} /></Field>}
        <Field label={a.last4Label} htmlFor="af-l4"><Input id="af-l4" inputMode="numeric" maxLength={4} className="num" placeholder={t.ui.common.optional} value={last4} onChange={(e) => setLast4(e.target.value)} /></Field>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-inner bg-inset px-4 py-3">
        <span><span className="block text-[15px] font-medium">{a.noBill}</span><span className="block text-[13px] text-text-2">{a.noBillHint}</span></span>
        <Switch checked={noBill} onCheckedChange={setNoBill} />
      </label>
      <DialogFooter className={inline ? 'mx-0 mb-0 border-0 px-0 pb-0' : ''}>
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>{t.ui.common.cancel}</Button>}
        <Button type="submit" disabled={save.isPending}>{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}

function CalibrateDialog({ acc, onClose }: { acc: Account | null; onClose: () => void }) {
  const [actual, setActual] = useState('');
  useEffect(() => setActual(acc ? String(toMajor(acc.balance, acc.currency)) : ''), [acc]);
  const cal = useLedgerAction(() => api.post<Result>(`/api/accounts/${acc!.id}/calibrate`, { actual: toMinor(Number(actual), acc!.currency) }), { onDone: onClose });
  const diff = acc && actual.trim() !== '' && Number.isFinite(Number(actual)) ? toMinor(Number(actual), acc.currency) - acc.balance : null;
  return (
    <Dialog open={!!acc} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {acc && (
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); cal.mutate(undefined); }}>
            <DialogTitle className="pr-10 text-[19px] font-semibold">{a.calTitle(acc.name)}</DialogTitle>
            <Field label={`${a.calActual}（${CURRENCIES[acc.currency].symbol}）`} htmlFor="cal-v"><Input id="cal-v" autoFocus inputMode="decimal" className="num h-12 text-[20px] font-semibold" value={actual} onChange={(e) => setActual(e.target.value)} /></Field>
            <dl className="num grid grid-cols-2 gap-2 rounded-inner bg-inset px-4 py-3 text-[15px]">
              <dt className="text-text-2">{a.calCurrent}</dt><dd className="text-right">{formatMoney(acc.balance, acc.currency)}</dd>
              <dt className="text-text-2">{a.calDiff}</dt><dd className="text-right font-semibold">{diff == null ? '—' : formatMoney(diff, acc.currency, { sign: true })}</dd>
            </dl>
            <p className="text-[14px] text-text-2">{a.calNote}</p>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
              <Button type="submit" disabled={diff == null || cal.isPending}>{a.calSubmit}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
