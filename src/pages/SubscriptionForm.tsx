import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, Select } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { CURRENCIES, CURRENCY_CODES, t, toMajor, toMinor, type Currency } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMe } from '@/lib/queries';
import type { Subscription } from '@/lib/types';

const f = t.ui.subForm;
type Unit = 'day' | 'week' | 'month' | 'year';

export function SubscriptionFormDialog({ open, onOpenChange, edit }: { open: boolean; onOpenChange: (o: boolean) => void; edit?: Subscription }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-[600px]">{open && <SubForm edit={edit} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function SubForm({ edit, onDone }: { edit?: Subscription; onDone: () => void }) {
  const me = useMe();
  const accounts = useAccounts();
  const cats = useCategories();
  const navigate = useNavigate();
  const accs = accounts.data?.items ?? [];
  const [name, setName] = useState(edit?.name ?? '');
  const [currency, setCurrency] = useState<Currency>(edit?.currency ?? 'CNY');
  const [amount, setAmount] = useState(edit ? String(toMajor(edit.amount, edit.currency)) : '');
  const [every, setEvery] = useState(String(edit?.cycle.every ?? 1));
  const [unit, setUnit] = useState<Unit>(edit?.cycle.unit ?? 'month');
  const [accountId, setAccountId] = useState(edit?.accountId ?? '');
  const [startDate, setStartDate] = useState(edit?.startDate ?? me.data?.today ?? '');
  const [categoryId, setCategoryId] = useState(edit?.categoryId ?? '');
  const [trialEnd, setTrialEnd] = useState(edit?.trialEnd ?? '');
  const [trialAmount, setTrialAmount] = useState(edit && edit.trialEnd ? String(toMajor(edit.trialAmount, edit.currency)) : '');
  const [keywords, setKeywords] = useState(edit?.keywords.join('，') ?? '');
  const [adv, setAdv] = useState({ tolerancePct: String(edit?.tolerancePct ?? 7.5), earlyDays: String(edit?.earlyDays ?? 2), lateDays: String(edit?.lateDays ?? 7), graceDays: String(edit?.graceDays ?? 3), remindDays: String(edit?.remindDays ?? 1) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!accountId && accs[0]) setAccountId(accs[0].id);
  }, [accs, accountId]);
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  const body = () => ({
    name, amount: Number.isFinite(num(amount)) ? toMinor(num(amount), currency) : 0, currency, accountId, startDate, cycle: { unit, every: num(every) },
    categoryId: categoryId || null, trialEnd: trialEnd || null, trialAmount: trialEnd && trialAmount ? toMinor(num(trialAmount), currency) : 0,
    keywords: keywords.split(/[,，、\s]+/).filter(Boolean), tolerancePct: num(adv.tolerancePct), earlyDays: num(adv.earlyDays), lateDays: num(adv.lateDays), graceDays: num(adv.graceDays), remindDays: num(adv.remindDays),
  });
  const save = useLedgerAction(() => (edit ? api.put<Result>(`/api/subscriptions/${edit.id}`, { changes: body(), version: edit.version }) : api.post<Result>('/api/subscriptions', body())), { onDone: onDone });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!name.trim()) local.name = t.rule.nameRequired;
    if (!(num(amount) > 0)) local.amount = t.rule.amountPositive;
    if (!(Number.isInteger(num(every)) && num(every) > 0)) local.cycleEvery = t.rule.cycleEveryPositive;
    setErrors(local);
    if (Object.keys(local).length) return;
    save.mutate(undefined, { onError: (err) => err instanceof ApiError && err.field && setErrors({ [err.field]: err.message }) });
  };
  const err = (k: string) => errors[k];
  if (accounts.isSuccess && !accs.length) {
    return (
      <div className="grid gap-4">
        <DialogTitle className="text-[19px] font-semibold">{f.titleAdd}</DialogTitle>
        <p className="text-text-2">{f.noAccount}</p>
        <Button onClick={() => { onDone(); navigate('/accounts?add=1'); }}>{t.ui.quickAdd.addAccount}</Button>
      </div>
    );
  }
  const expenseCats = (cats.data?.items ?? []).filter((c) => c.kind === 'expense');
  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogTitle className="pr-10 text-[19px] font-semibold">{edit ? f.titleEdit : f.titleAdd}</DialogTitle>
      <Field label={f.name} required error={err('name')} htmlFor="sf-name">
        <Input id="sf-name" autoFocus placeholder={f.namePh} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => !name.trim() && setErrors((x) => ({ ...x, name: t.rule.nameRequired }))} aria-invalid={!!err('name')} />
      </Field>
      <div className="grid grid-cols-[1fr_120px] gap-3">
        <Field label={f.amount} required error={err('amount')} htmlFor="sf-amount">
          <Input id="sf-amount" inputMode="decimal" className="num" placeholder={CURRENCIES[currency].digits ? '0.00' : '0'} value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!err('amount')} />
        </Field>
        <Field label={f.currency} error={err('currency')} htmlFor="sf-cur">
          <Select id="sf-cur" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
            {CURRENCY_CODES.map((c) => <option key={c} value={c}>{c} {t.currency[c]}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[100px_1fr_1.4fr]">
        <Field label={f.every} required error={err('cycleEvery')} htmlFor="sf-every">
          <Input id="sf-every" inputMode="numeric" className="num" value={every} onChange={(e) => setEvery(e.target.value)} aria-invalid={!!err('cycleEvery')} />
        </Field>
        <Field label={f.unit} htmlFor="sf-unit">
          <Select id="sf-unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
            {(['day', 'week', 'month', 'year'] as const).map((u) => <option key={u} value={u}>{t.cycleUnit[u]}</option>)}
          </Select>
        </Field>
        <Field label={f.start} required error={err('startDate')} className="col-span-2 sm:col-span-1" htmlFor="sf-start">
          <Input id="sf-start" type="date" className="num" value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-invalid={!!err('startDate')} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={f.account} required error={err('accountId')} htmlFor="sf-acc">
          <Select id="sf-acc" value={accountId} onChange={(e) => setAccountId(e.target.value)} invalid={!!err('accountId')}>
            {accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label={f.category} htmlFor="sf-cat">
          <Select id="sf-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{f.noCategory}</option>
            {expenseCats.filter((c) => !c.parentId).map((p) => (
              <optgroup key={p.id} label={p.name}>
                <option value={p.id}>{p.name}</option>
                {expenseCats.filter((c) => c.parentId === p.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={f.trialEnd} error={err('trialEnd')} hint={f.trialHint} htmlFor="sf-trial">
          <Input id="sf-trial" type="date" className="num" value={trialEnd} onChange={(e) => setTrialEnd(e.target.value)} />
        </Field>
        <Field label={f.trialAmount} error={err('trialAmount')} htmlFor="sf-tamt">
          <Input id="sf-tamt" inputMode="decimal" className="num" placeholder="0" disabled={!trialEnd} value={trialAmount} onChange={(e) => setTrialAmount(e.target.value)} />
        </Field>
      </div>
      <Field label={f.keywords} hint={f.keywordsHint} htmlFor="sf-kw">
        <Input id="sf-kw" placeholder={name} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
      </Field>
      <details className="rounded-inner bg-inset px-4 py-3">
        <summary className="cursor-pointer text-[15px] font-semibold">{f.advanced}</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {([['tolerancePct', f.tolerance], ['earlyDays', f.early], ['lateDays', f.late], ['graceDays', f.grace], ['remindDays', f.remind]] as const).map(([k, label]) => (
            <Field key={k} label={label} htmlFor={`sf-${k}`}>
              <Input id={`sf-${k}`} inputMode="decimal" className="num" value={adv[k]} onChange={(e) => setAdv({ ...adv, [k]: e.target.value })} />
            </Field>
          ))}
        </div>
      </details>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>{t.ui.common.cancel}</Button>
        <Button type="submit" disabled={save.isPending}>{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}
