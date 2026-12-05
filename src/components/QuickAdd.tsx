import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Check } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, Segmented, Select } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { CURRENCIES, t, toMinor, type Currency } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMe } from '@/lib/queries';

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
export const useQuickAdd = () => useContext(Ctx);

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open: () => setOpen(true) }), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="md:max-w-[540px]">{open && <QuickAddForm onDone={() => setOpen(false)} />}</DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

type Kind = 'expense' | 'income' | 'transfer';
const q = t.ui.quickAdd;
const parse = (s: string, cur: Currency) => (s.trim() === '' ? NaN : toMinor(Number(s.replace(/,/g, '')), cur));

function QuickAddForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const accounts = useAccounts();
  const cats = useCategories();
  const navigate = useNavigate();
  const accs = accounts.data?.items ?? [];
  const [kind, setKind] = useState<Kind>('expense');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [toAmount, setToAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(me.data?.today ?? '');
  const [note, setNote] = useState('');
  const [foreign, setForeign] = useState<{ amount: string; currency: Currency } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!accountId && accs[0]) setAccountId(accs[0].id);
  }, [accs, accountId]);
  useEffect(() => {
    if (!date && me.data?.today) setDate(me.data.today);
  }, [me.data?.today, date]);
  const acc = accs.find((a) => a.id === accountId);
  const toAcc = accs.find((a) => a.id === toAccountId);
  const cur = acc?.currency ?? 'CNY';
  const crossCurrency = kind === 'transfer' && acc && toAcc && acc.currency !== toAcc.currency;
  const catOptions = (cats.data?.items ?? []).filter((c) => c.kind === (kind === 'income' ? 'income' : 'expense'));
  const parents = catOptions.filter((c) => !c.parentId);

  const save = useLedgerAction(
    () => api.post<Result>('/api/transactions', {
      kind, amount: parse(amount, cur), accountId, date,
      ...(kind === 'transfer' ? { toAccountId, toAmount: crossCurrency ? parse(toAmount, toAcc!.currency) : undefined } : { merchantName: merchant, categoryId: categoryId || null }),
      note, original: foreign && foreign.amount ? { amount: parse(foreign.amount, foreign.currency), currency: foreign.currency } : undefined,
    }),
    { onDone: () => onDone() },
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    save.mutate(undefined, {
      onError: (err) => {
        if (err instanceof ApiError && err.field) setErrors({ [err.field === 'originalAmount' ? 'foreign' : err.field]: err.message });
      },
    });
  };
  const err = (k: string) => errors[k];

  if (accounts.isSuccess && !accs.length) {
    return (
      <div className="grid gap-4">
        <DialogTitle className="text-[19px] font-semibold">{q.title}</DialogTitle>
        <p className="text-text-2">{q.noAccount}</p>
        <Button onClick={() => { onDone(); navigate('/accounts?add=1'); }}>{q.addAccount}</Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogTitle className="pr-10 text-[19px] font-semibold">{q.title}</DialogTitle>
      <Segmented<Kind> label={q.title} value={kind} onChange={(k) => { setKind(k); setErrors({}); }} className="w-full"
        options={[{ value: 'expense', label: q.expense }, { value: 'income', label: q.income }, { value: 'transfer', label: q.transfer }]} />
      <Field label={q.amount} required error={err('amount')} htmlFor="qa-amount">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-[20px] text-text-2">{CURRENCIES[cur].symbol}</span>
          <Input id="qa-amount" autoFocus inputMode="decimal" placeholder={CURRENCIES[cur].digits ? '0.00' : '0'} value={amount} onChange={(e) => setAmount(e.target.value)}
            aria-invalid={!!err('amount')} className="num h-14 text-[26px] font-semibold" style={{ paddingLeft: `${28 + CURRENCIES[cur].symbol.length * 13}px` }} />
        </div>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={kind === 'transfer' ? q.fromAccount : kind === 'income' ? q.inAccount : q.payAccount} required error={err('accountId')} htmlFor="qa-acc">
          <Select id="qa-acc" value={accountId} onChange={(e) => setAccountId(e.target.value)} invalid={!!err('accountId')}>
            {accs.map((a) => <option key={a.id} value={a.id}>{a.name}{a.currency !== 'CNY' ? ` · ${a.currency}` : ''}</option>)}
          </Select>
        </Field>
        {kind === 'transfer' ? (
          <Field label={q.toAccount} required error={err('toAccountId')} htmlFor="qa-to">
            <Select id="qa-to" value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} invalid={!!err('toAccountId')}>
              <option value="">{t.ui.drafts.selectAccount}</option>
              {accs.map((a) => <option key={a.id} value={a.id}>{a.name}{a.currency !== 'CNY' ? ` · ${a.currency}` : ''}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label={q.merchant} htmlFor="qa-m">
            <Input id="qa-m" placeholder={q.merchantPh} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </Field>
        )}
      </div>
      {crossCurrency && (
        <Field label={`${q.toAmount}（${t.currency[toAcc!.currency]}）`} required error={err('toAmount')} htmlFor="qa-toamt">
          <Input id="qa-toamt" inputMode="decimal" className="num" value={toAmount} onChange={(e) => setToAmount(e.target.value)} aria-invalid={!!err('toAmount')} />
        </Field>
      )}
      {kind !== 'transfer' && (
        <Field label={q.category} htmlFor="qa-cat">
          <Select id="qa-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{q.autoCategory}</option>
            {parents.map((p) => (
              <optgroup key={p.id} label={p.name}>
                <option value={p.id}>{p.name}</option>
                {catOptions.filter((c) => c.parentId === p.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <Field label={q.date} error={err('date')} htmlFor="qa-date">
          <Input id="qa-date" type="date" className="num" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={q.note} htmlFor="qa-note">
          <Input id="qa-note" placeholder={q.notePh} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {kind === 'expense' && cur === 'CNY' && (
        foreign ? (
          <Field label={q.originalAmount} hint={q.foreignHint} error={err('foreign')}>
            <div className="flex gap-2">
              <Select aria-label={t.ui.subForm.currency} className="w-28" value={foreign.currency} onChange={(e) => setForeign({ ...foreign, currency: e.target.value as Currency })}>
                {(['USD', 'JPY'] as const).map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Input inputMode="decimal" className="num" value={foreign.amount} onChange={(e) => setForeign({ ...foreign, amount: e.target.value })} aria-label={q.originalAmount} />
            </div>
          </Field>
        ) : (
          <button type="button" className="justify-self-start text-[14px] font-medium text-accent-text" onClick={() => setForeign({ amount: '', currency: 'USD' })}>＋ {q.foreign}</button>
        )
      )}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>{t.ui.common.cancel}</Button>
        <Button type="submit" disabled={save.isPending}><Check aria-hidden />{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}
