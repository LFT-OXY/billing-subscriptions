import { useState } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Download, Info, Repeat } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { AccountForm } from '@/pages/Accounts';
import { SubscriptionFormDialog } from '@/pages/SubscriptionForm';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { EASE_OUT } from '@/lib/motion';
import { toast } from '@/lib/toast';

/** 引导步骤切换的淡入平移（沿用原值，规范未写） */
const STEP_MS = 200;
const ob = t.ui.onboarding;
/** 首次登录的引导：欢迎 → 添加第一个来源 → 导入第一份账单或添加第一个订阅；随时可跳过，跳过后各页显示空状态 */
export function Onboarding({ hasAccounts }: { hasAccounts: boolean }) {
  const [step, setStep] = useState(1);
  const [sub, setSub] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const finish = async (to?: string) => {
    try {
      await api.post('/api/me/onboarded');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'warning');
      return;
    }
    await qc.invalidateQueries({ queryKey: ['me'] });
    if (to) navigate(to);
  };
  return (
    <section aria-labelledby="ob-title" className="card mx-auto mt-2 max-w-[600px] p-6">
      <ol className="mb-5 flex items-center gap-2 text-[13px] font-medium" aria-label={ob.steps.join(' · ')}>
        {ob.steps.map((label, i) => (
          <li key={label} className="flex items-center gap-2" aria-current={step === i + 1 ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className="h-px w-6 bg-sep" />}
            <span className={cn('num grid size-5 place-items-center rounded-full text-[11px] font-bold', step === i + 1 ? 'bg-accent-strong text-white' : step > i + 1 ? 'bg-ok-soft text-ok-text' : 'bg-fill text-text-2')}>{i + 1}</span>
            <span className={step === i + 1 ? 'text-text' : 'text-text-2'}>{label}</span>
          </li>
        ))}
      </ol>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: STEP_MS / 1000, ease: EASE_OUT }}>
          {step === 1 && (
            <>
              <h1 id="ob-title" className="text-[26px] leading-tight font-bold">{ob.welcomeTitle}</h1>
              <p className="mt-2 text-[15px] text-text-2">{ob.welcomeLead}</p>
              <p className="mt-4 flex items-start gap-2 rounded-inner bg-accent-soft px-3 py-2.5 text-[14px] text-accent-text"><Info className="mt-0.5 size-4 shrink-0" aria-hidden />{ob.welcomeNote}</p>
              <div className="mt-6 flex items-center justify-end gap-3">
                <button className="text-[15px] font-semibold text-accent-text" onClick={() => finish()}>{ob.browse}</button>
                <Button onClick={() => setStep(hasAccounts ? 3 : 2)}>{ob.start}<ChevronRight aria-hidden /></Button>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <h1 id="ob-title" className="text-[22px] font-bold">{ob.accountTitle}</h1>
              <p className="mt-1 mb-4 text-[15px] text-text-2">{ob.accountLead}</p>
              <AccountForm inline onDone={() => setStep(3)} onCancel={() => setStep(3)} />
            </>
          )}
          {step === 3 && (
            <>
              <h1 id="ob-title" className="text-[22px] font-bold">{ob.nextTitle}</h1>
              <p className="mt-1 mb-4 text-[15px] text-text-2">{ob.nextLead}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button className="flex items-center gap-3 rounded-inner bg-inset p-4 text-left hover:bg-fill" onClick={() => finish('/import')}>
                  <Download className="size-6 shrink-0 text-accent-text" aria-hidden /><span><span className="block font-semibold">{ob.importCta}</span><span className="block text-[14px] text-text-2">{ob.importHint}</span></span>
                </button>
                <button className="flex items-center gap-3 rounded-inner bg-inset p-4 text-left hover:bg-fill" onClick={() => setSub(true)}>
                  <Repeat className="size-6 shrink-0 text-accent-text" aria-hidden /><span><span className="block font-semibold">{ob.subCta}</span><span className="block text-[14px] text-text-2">{ob.subHint}</span></span>
                </button>
              </div>
              <div className="mt-5 text-right"><button className="text-[15px] font-semibold text-accent-text" onClick={() => finish()}>{ob.skip}</button></div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
      <SubscriptionFormDialog open={sub} onOpenChange={(o) => { setSub(o); if (!o) void finish('/subscriptions'); }} />
    </section>
  );
}
