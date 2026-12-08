import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { GlassTint } from '@shared/settings.ts';

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const rmq = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const subscribe = (q: MediaQueryList | null) => (f: () => void) => {
  q?.addEventListener('change', f);
  return () => q?.removeEventListener('change', f);
};
// 「减少动效」是账号设置，要等 /api/me 返回；返回前先按本机上次的值，免得加载骨架等先播一段完整动效
const RM_KEY = 'bs.reduceMotion';
/** 应用主题、「减少动效」与液态玻璃色调到 <html>；返回实际是否减少动效 */
export function useApplyTheme(theme: 'light' | 'dark' | 'system' = 'system', setting?: boolean, glassTint: GlassTint = 'clear') {
  const reduceMotion = setting ?? (typeof window !== 'undefined' && localStorage.getItem(RM_KEY) === '1');
  const sysDark = useSyncExternalStore(subscribe(mq), () => !!mq?.matches, () => false);
  const sysReduce = useSyncExternalStore(subscribe(rmq), () => !!rmq?.matches, () => false);
  const dark = theme === 'dark' || (theme === 'system' && sysDark);
  // 绘制前就加上，首帧的动画已经按减少动效走
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('rm', reduceMotion);
    if (setting !== undefined) localStorage.setItem(RM_KEY, setting ? '1' : '0');
    document.documentElement.dataset.glassTint = glassTint;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
  }, [dark, reduceMotion, setting, glassTint]);
  return reduceMotion || sysReduce;
}
