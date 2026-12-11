import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { categoryItems, Field } from '@/components/common';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { DatePicker } from '@/components/ui/calendar';
import { api, ApiError, type Result } from '@/lib/api';
import { CURRENCIES, CURRENCY_CODES, t, toMajor, toMinor, type Currency } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMe } from '@/lib/queries';
import type { Subscription } from '@/lib/types';
import { SUB_DEFAULTS } from '@shared/subscription.ts';
import { SubscriptionIconPicker, useSubIconState } from '@/components/SubscriptionIconPicker';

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
  const [autoPost, setAutoPost] = useState<boolean>(edit?.autoPost ?? SUB_DEFAULTS.autoPost);
  const [remindDays, setRemindDays] = useState(String(edit?.remindDays ?? SUB_DEFAULTS.remindDays));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const iconState = useSubIconState(edit?.icon);
  const [iconUploading, setIconUploading] = useState(false);
  useEffect(() => {
    if (!accountId && accs[0]) setAccountId(accs[0].id);
  }, [accs, accountId]);
  // 换了图标就清掉上次保存时服务端给的图标错误
  useEffect(() => setErrors(({ icon: _, ...rest }) => rest), [iconState.icon]);
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  const body = () => ({
    name, amount: Number.isFinite(num(amount)) ? toMinor(num(amount), currency) : 0, currency, accountId, startDate, cycle: { unit, every: num(every) },
    categoryId: categoryId || null, trialEnd: trialEnd || null, trialAmount: trialEnd && trialAmount ? toMinor(num(trialAmount), currency) : 0,
    autoPost, remindDays: num(remindDays), icon: iconState.icon,
  });
  const save = useLedgerAction(() => (edit ? api.put<Result>(`/api/subscriptions/${edit.id}`, { changes: body(), version: edit.version }) : api.post<Result>('/api/subscriptions', body())), { fieldErrors: ['categoryId', 'icon'], onDone: onDone });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!name.trim()) local.name = t.rule.nameRequired;
    if (!(num(amount) > 0)) local.amount = t.rule.amountPositive;
    if (!(Number.isInteger(num(every)) && num(every) > 0)) local.cycleEvery = t.rule.cycleEveryPositive;
    if (!(Number.isInteger(num(remindDays)) && num(remindDays) >= 0 && num(remindDays) <= 90)) local.remindDays = t.rule.remindDaysInvalid(90);
    if (iconState.mode === 'url' && iconState.urlError) local.icon = iconState.urlError;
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
      <div className="grid gap-1.5" data-field="icon">
        <span className="text-[14px] font-medium">{f.icon.label}</span>
        <SubscriptionIconPicker state={iconState} name={name.trim() || f.icon.auto} categoryName={expenseCats.find((c) => c.id === categoryId)?.name}
          error={iconState.mode === 'url' && iconState.urlError ? undefined : err('icon')} onUploading={setIconUploading} />
      </div>
      <div className="grid grid-cols-[1fr_120px] items-start gap-3">
        <Field label={f.amount} required error={err('amount')} htmlFor="sf-amount">
          <Input id="sf-amount" inputMode="decimal" className="num" placeholder={CURRENCIES[currency].digits ? '0.00' : '0'} value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!err('amount')} />
        </Field>
        <Field label={f.currency} error={err('currency')} htmlFor="sf-cur">
          <Select id="sf-cur" value={currency} onValueChange={(v) => setCurrency(v as Currency)} items={CURRENCY_CODES.map((c) => ({ value: c, label: `${c} ${t.currency[c]}` }))} />
        </Field>
      </div>
      <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[100px_1fr_1.4fr]">
        <Field label={f.every} required error={err('cycleEvery')} htmlFor="sf-every">
          <Input id="sf-every" inputMode="numeric" className="num" value={every} onChange={(e) => setEvery(e.target.value)} aria-invalid={!!err('cycleEvery')} />
        </Field>
        <Field label={f.unit} htmlFor="sf-unit">
          <Select id="sf-unit" value={unit} onValueChange={(v) => setUnit(v as Unit)} items={(['day', 'week', 'month', 'year'] as const).map((u) => ({ value: u, label: t.cycleUnit[u] }))} />
        </Field>
        <Field label={f.start} required error={err('startDate')} className="col-span-2 sm:col-span-1" htmlFor="sf-start">
          <DatePicker id="sf-start" value={startDate} onChange={setStartDate} invalid={!!err('startDate')} />
        </Field>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={f.account} required error={err('accountId')} htmlFor="sf-acc">
          <Select id="sf-acc" value={accountId} onValueChange={setAccountId} invalid={!!err('accountId')} items={accs.map((a) => ({ value: a.id, label: a.name }))} />
        </Field>
        <Field label={f.category} error={err('categoryId')} htmlFor="sf-cat">
          <Select id="sf-cat" value={categoryId} onValueChange={(v) => { setCategoryId(v); setErrors(({ categoryId: _, ...rest }) => rest); }} invalid={!!err('categoryId')}
            items={[{ value: '', label: f.noCategory }, ...categoryItems(expenseCats, { selected: categoryId })]} />
        </Field>
      </div>
      {/* 两项常用设置做成等高的两张同样的设置卡，桌面并排、手机各占一行 */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor="sf-auto" className="flex items-center justify-between gap-3 rounded-inner bg-inset px-4 py-3">
          <span><span className="block text-[15px] font-medium">{f.autoPost}</span><span className="block text-[13px] text-balance text-text-2">{f.autoPostHint}</span></span>
          <Switch id="sf-auto" checked={autoPost} onCheckedChange={setAutoPost} />
        </label>
        <div className="grid content-center gap-1 rounded-inner bg-inset px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="sf-remind"><span className="block text-[15px] font-medium">{f.remind}</span><span className="block text-[13px] text-text-2">{f.remindHint}</span></label>
            <Input id="sf-remind" inputMode="numeric" className="num w-20 shrink-0 text-center" value={remindDays} onChange={(e) => setRemindDays(e.target.value)} aria-invalid={!!err('remindDays')} />
          </div>
          {err('remindDays') && <p className="text-[13px] font-medium text-warn-text in-data-[slot=dialog-content]:text-[color-mix(in_srgb,var(--warn-text)_85%,var(--text))]" role="alert">{err('remindDays')}</p>}
        </div>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={f.trialEnd} error={err('trialEnd')} hint={f.trialHint} htmlFor="sf-trial">
          <DatePicker id="sf-trial" value={trialEnd} onChange={setTrialEnd} clearable />
        </Field>
        <Field label={f.trialAmount} error={err('trialAmount')} htmlFor="sf-tamt">
          <Input id="sf-tamt" inputMode="decimal" className="num" placeholder="0" disabled={!trialEnd} value={trialAmount} onChange={(e) => setTrialAmount(e.target.value)} />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>{t.ui.common.cancel}</Button>
        <Button type="submit" disabled={save.isPending || iconUploading || !!err('categoryId') || !!err('icon')}>{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}
