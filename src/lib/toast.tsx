import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DUR_M, EASE_OUT, RM_FADE_MS, reduced } from '@/lib/motion';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { Tone } from './types';

interface ToastItem { id: number; message: string; tone: Tone; action?: { label: string; run: () => void } }
let items: ToastItem[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export function toast(message: string, tone: Tone = 'success', action?: ToastItem['action'], ms = 4000) {
  const id = ++seq;
  items = [...items.slice(-2), { id, message, tone, action }];
  emit();
  setTimeout(() => dismiss(id), action ? 6500 : ms);
}
const dismiss = (id: number) => {
  items = items.filter((x) => x.id !== id);
  emit();
};
const ICON = { success: CheckCircle2, warning: AlertTriangle, danger: XCircle, accent: Info, neutral: Info };
const COLOR = { success: 'text-ok-text', warning: 'text-warn-text', danger: 'text-danger-text', accent: 'text-accent-text', neutral: 'text-text-2' };

export function Toaster() {
  const list = useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => items);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[100] flex flex-col items-center gap-2 px-4 md:bottom-8">
      <AnimatePresence initial={false}>
        {list.map((x) => {
          const Icon = ICON[x.tone];
          return (
            <motion.div key={x.id} layout initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: (reduced() ? RM_FADE_MS : DUR_M) / 1000, ease: EASE_OUT }}
              className="glass glass-pop pointer-events-auto flex max-w-[560px] items-start gap-2.5 rounded-2xl px-4 py-3 text-[15px] shadow-pop hairline" role={x.tone === 'danger' || x.tone === 'warning' ? 'alert' : 'status'}>
              <Icon className={`mt-0.5 size-[18px] shrink-0 ${COLOR[x.tone]}`} aria-hidden />
              <span className="min-w-0 flex-1">{x.message}</span>
              {x.action && (
                <button className="shrink-0 font-semibold text-accent-text" onClick={() => { x.action!.run(); dismiss(x.id); }}>{x.action.label}</button>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
