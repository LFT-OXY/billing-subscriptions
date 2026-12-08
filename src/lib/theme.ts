import { useEffect, useSyncExternalStore } from 'react';
import type { GlassTint } from '@shared/settings.ts';

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const rmq = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const subscribe = (q: MediaQueryList | null) => (f: () => void) => {
  q?.addEventListener('change', f);
  return () => q?.removeEventListener('change', f);
};
/** 应用主题、「减少动效」与液态玻璃色调到 <html>；返回实际是否减少动效 */
export function useApplyTheme(theme: 'light' | 'dark' | 'system' = 'system', reduceMotion = false, glassTint: GlassTint = 'clear') {
  const sysDark = useSyncExternalStore(subscribe(mq), () => !!mq?.matches, () => false);
  const sysReduce = useSyncExternalStore(subscribe(rmq), () => !!rmq?.matches, () => false);
  const dark = theme === 'dark' || (theme === 'system' && sysDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('rm', reduceMotion);
    document.documentElement.dataset.glassTint = glassTint;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
  }, [dark, reduceMotion, glassTint]);
  return reduceMotion || sysReduce;
}
