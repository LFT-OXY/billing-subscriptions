import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';

export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
export const EASE_OUT_CSS = `cubic-bezier(${EASE_OUT.join(',')})`;
/** 系统「减少动态效果」或应用内开关（html.rm）是否打开 */
export const reduced = () => document.documentElement.classList.contains('rm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 首次进入视口时回调一次；返回停止观察的函数 */
function onceInView(el: Element, cb: () => void) {
  const io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    cb();
  });
  io.observe(el);
  return () => io.disconnect();
}

/**
 * 数字滚动：只在值真的变化时从旧值滚到新值。默认首次出现不从 0 数起；
 * fromZero 时首次出现从 0 滚到目标值（统计图表的金额）。换成 0 发生在首帧前的 layout effect 里，服务端渲染仍是目标值。
 * 不等进入视口：屏幕外的金额也要很快变成真实值，读屏和按文字查找的地方不会读到 0。
 */
export function useRolling(value: number, fromZero = false) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  const run = useRef<ReturnType<typeof animate>>(undefined);
  const roll = (from: number, to: number) => {
    run.current?.stop();
    run.current = animate(from, to, { duration: 0.5, ease: EASE_OUT, onUpdate: (v) => setShown(Math.round(v)) });
  };
  useLayoutEffect(() => {
    if (!fromZero || !prev.current || reduced()) return;
    setShown(0);
    roll(0, prev.current);
    return () => run.current?.stop();
    // 只在挂载时从 0 滚一次，之后的变化由下面的 effect 处理
  }, []);
  useEffect(() => {
    if (prev.current === value) return;
    const from = prev.current;
    prev.current = value;
    if (reduce || document.documentElement.classList.contains('rm')) {
      run.current?.stop();
      setShown(value);
      return;
    }
    roll(from, value);
    return () => run.current?.stop();
  }, [value, reduce]);
  return shown;
}

/** 长度动效的起始缩放：首次出现（prev 为 null）从 0 长出，长度变化时从旧长度与新长度之比起；长度不变或新长度为 0 时不做动效 */
export function growFrom(prev: number | null, next: number): number | null {
  if (next === 0 || prev === next) return null;
  return prev == null ? 0 : prev / next;
}

/** 条形、柱子的长度时长与换位时长（数值取自动效原型） */
export const GROW_MS = 640;
export const SWAP_S = 0.46;

/**
 * 条形 / 柱子的长度动效，只改 transform（scaleX / scaleY），不对宽高做过渡：
 * 首次进入视口时从 0 长出，之后长度变化时从旧长度过渡到新长度。
 * 起点由元素的 transform-origin 决定：条形在左端，柱子在零线，负值柱因此从零线向下长。
 * len 为当前长度（可带符号，作依赖用）；HTML 元素按实际布局宽度算比例，含最短长度。减少动效时直接显示最终长度。
 */
export function useGrow<T extends HTMLElement | SVGElement>(axis: 'x' | 'y', len: number, delay = 0) {
  const ref = useRef<T>(null);
  const prev = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = axis === 'x' && el instanceof HTMLElement ? el.offsetWidth : len;
    const from = growFrom(prev.current, now);
    prev.current = now;
    if (from == null || reduced()) return;
    const scale = (s: number) => (axis === 'x' ? `scaleX(${s})` : `scaleY(${s})`);
    const run = () => el.animate([{ transform: scale(from) }, { transform: 'none' }], { duration: GROW_MS, delay, easing: EASE_OUT_CSS, fill: 'backwards' });
    if (from !== 0 || !('IntersectionObserver' in window)) {
      run();
      return;
    }
    // 首次出现：进入视口前先收成 0，进入后再长出；没等到就卸载或长度又变时恢复原样，下次照样等进入视口
    el.style.transform = scale(0);
    let started = false;
    const stop = onceInView(el, () => {
      started = true;
      el.style.transform = '';
      run();
    });
    return () => {
      stop();
      if (started) return;
      el.style.transform = '';
      prev.current = null;
    };
  }, [axis, len, delay]);
  return ref;
}
