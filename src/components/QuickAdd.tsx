import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Check } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { categoryItems, Field, Segmented } from '@/components/common';
import { Select } from '@/components/ui/select';
import { GlassCard } from '@/components/GlassCard';
import { DatePicker } from '@/components/ui/calendar';
import { api, ApiError, type Result } from '@/lib/api';
import { CURRENCIES, t, toMinor, type Currency } from '@/lib/i18n';
import { useAccounts, useCategories, useLedgerAction, useMe } from '@/lib/queries';
import { DUR_M, DUR_S, EASE_OUT_CSS, EASE_OUT_KEYWORD, reduced } from '@/lib/motion';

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

type Kind = 'expense' | 'income';
const q = t.ui.quickAdd;
const parse = (s: string, cur: Currency) => (s.trim() === '' ? NaN : toMinor(Number(s.replace(/,/g, '')), cur));
// 名称淡出取自原型 app.js；刷卡时长取自 design-system.md「页面反馈动效 → 记一笔保存」
const NAME_OUT_MS = 120, SWIPE_MS = 300;

/**
 * 来源迷你玻璃卡（design-system.md「页面反馈动效 → 记一笔保存」，数值取自原型 app.js）：
 * 换来源时名称淡出 120ms 再上浮淡入 240ms；swipe() 刷卡 300ms（向右滑过并回位，带一道高光），减少动效时只做 160ms 透明度变化。
 */
function useSourceCard(name: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(name);
  const nameOut = useRef<Animation | null>(null);
  const swipeAnims = useRef<Animation[]>([]);
  const nameEl = () => ref.current?.querySelector('.lg-name') ?? null;
  useEffect(() => {
    if (name === shown) return;
    const el = nameEl();
    if (!el || !shown || reduced()) return setShown(name);
    const a = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: NAME_OUT_MS, fill: 'forwards' });
    nameOut.current = a;
    a.finished.then(() => setShown(name), (e: unknown) => {
      // 来源连换或对话框关闭时淡出被取消，finished 以 AbortError 拒绝，属预期；其他异常照常抛出
      if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
    });
    return () => a.cancel();
  }, [name, shown]);
  // 新名字渲染出来、绘制之前：撤掉停在透明的淡出，接着上浮淡入
  useLayoutEffect(() => {
    const out = nameOut.current, el = nameEl();
    if (!out || !el) return;
    nameOut.current = null;
    out.cancel();
    el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: DUR_M, easing: EASE_OUT_CSS });
  }, [shown]);
  const swipe = () => {
    const card = ref.current;
    if (!card) return;
    swipeAnims.current.forEach((a) => a.cancel());
    if (reduced()) {
      swipeAnims.current = [card.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: DUR_S })];
      return;
    }
    // 桌面卡宽 248 时滑 72px（原型值），手机小卡按比例缩短，避免整张滑出卡片区
    const dx = Math.round(Math.min(72, card.offsetWidth * 0.29));
    swipeAnims.current = [card.animate([
      { transform: 'none' },
      { transform: `translateX(${dx}px) rotate(1.5deg)`, offset: 0.42 },
      { transform: 'none' },
    ], { duration: SWIPE_MS, easing: EASE_OUT_CSS })];
    const sweep = card.querySelector('.lg-sweep');
    if (sweep) {
      swipeAnims.current.push(sweep.animate([
        { transform: 'translateX(-160%) skewX(-18deg)', opacity: 0 },
        { opacity: 1, offset: 0.25 },
        { transform: 'translateX(330%) skewX(-18deg)', opacity: 0 },
      ], { duration: SWIPE_MS, easing: EASE_OUT_KEYWORD }));
    }
  };
  return { ref, shown, swipe };
}

function QuickAddForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const accounts = useAccounts();
  const cats = useCategories();
  const navigate = useNavigate();
  const accs = accounts.data?.items ?? [];
  const accItems = accs.map((a) => ({ value: a.id, label: `${a.name}${a.currency !== 'CNY' ? ` · ${a.currency}` : ''}` }));
  const [kind, setKind] = useState<Kind>('expense');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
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
  const cur = acc?.currency ?? 'CNY';
  // 还没有来源时 name 为 undefined，卡面回退到 GlassCard 的默认名称
  const card = useSourceCard(acc?.name);
  const catOptions = (cats.data?.items ?? []).filter((c) => c.kind === (kind === 'income' ? 'income' : 'expense'));

  const save = useLedgerAction(
    () => api.post<Result>('/api/transactions', {
      kind, amount: parse(amount, cur), accountId, date,
      merchantName: merchant, categoryId: categoryId || null,
      note, original: foreign && foreign.amount ? { amount: parse(foreign.amount, foreign.currency), currency: foreign.currency } : undefined,
    }),
    { fieldErrors: ['categoryId'], onDone: () => onDone() },
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    // 刷卡与请求并行：成功照常立即关闭对话框，失败时动画自己回到原位
    card.swipe();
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
        options={[{ value: 'expense', label: q.expense }, { value: 'income', label: q.income }]} />
      <Field label={q.amount} required error={err('amount')} htmlFor="qa-amount">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-[20px] text-text-2">{CURRENCIES[cur].symbol}</span>
          <Input id="qa-amount" autoFocus inputMode="decimal" placeholder={CURRENCIES[cur].digits ? '0.00' : '0'} value={amount} onChange={(e) => setAmount(e.target.value)}
            aria-invalid={!!err('amount')} className="num h-14 text-[26px] font-semibold" style={{ paddingLeft: `${28 + CURRENCIES[cur].symbol.length * 13}px` }} />
        </div>
      </Field>
      {/* 手机：卡片缩小放在来源与商户左边，卡片区约 100px 高，「保存」「取消」留在首屏；桌面卡片区整行在上 */}
      <div className="grid gap-4 max-md:grid-cols-[156px_1fr] max-md:items-start max-md:gap-3">
        <div className="lg-stage lg-halo py-4 max-md:h-[100px] max-md:py-0">
          <div ref={card.ref} data-source-card className="w-[248px] max-md:w-[136px]"><GlassCard size="mini" name={card.shown} caption={kind === 'income' ? q.inAccount : q.payAccount} /></div>
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label={kind === 'income' ? q.inAccount : q.payAccount} required error={err('accountId')} htmlFor="qa-acc">
            <Select id="qa-acc" value={accountId} onValueChange={setAccountId} invalid={!!err('accountId')} items={accItems} />
          </Field>
          <Field label={q.merchant} htmlFor="qa-m">
            <Input id="qa-m" placeholder={q.merchantPh} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </Field>
        </div>
      </div>
      <Field label={q.category} error={err('categoryId')} htmlFor="qa-cat">
        <Select id="qa-cat" value={categoryId} onValueChange={(v) => { setCategoryId(v); setErrors(({ categoryId: _, ...rest }) => rest); }} invalid={!!err('categoryId')}
          items={[{ value: '', label: q.autoCategory }, ...categoryItems(catOptions, { selected: categoryId })]} />
      </Field>
      <div className="grid grid-cols-2 items-start gap-3 sm:gap-4">
        <Field label={q.date} error={err('date')} htmlFor="qa-date">
          <DatePicker id="qa-date" value={date} onChange={setDate} />
        </Field>
        <Field label={q.note} htmlFor="qa-note">
          <Input id="qa-note" placeholder={q.notePh} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {kind === 'expense' && cur === 'CNY' && (
        foreign ? (
          <Field label={q.originalAmount} hint={q.foreignHint} error={err('foreign')}>
            <div className="flex gap-2">
              <Select aria-label={t.ui.subForm.currency} className="w-28" value={foreign.currency} onValueChange={(v) => setForeign({ ...foreign, currency: v as Currency })}
                items={(['USD', 'JPY'] as const).map((c) => ({ value: c, label: c }))} />
              <Input inputMode="decimal" className="num" value={foreign.amount} onChange={(e) => setForeign({ ...foreign, amount: e.target.value })} aria-label={q.originalAmount} />
            </div>
          </Field>
        ) : (
          <button type="button" className="justify-self-start text-[14px] font-medium text-accent-text" onClick={() => setForeign({ amount: '', currency: 'USD' })}>＋ {q.foreign}</button>
        )
      )}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>{t.ui.common.cancel}</Button>
        <Button type="submit" disabled={save.isPending || !!err('categoryId')}><Check aria-hidden />{save.isPending ? t.ui.common.saving : t.ui.common.save}</Button>
      </DialogFooter>
    </form>
  );
}
