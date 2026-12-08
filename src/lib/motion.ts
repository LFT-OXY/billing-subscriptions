import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { animate } from 'motion/react';

// 动效曲线只在这里定义，各处一律引用（design-system.md「动效令牌」）
/** --ease-out；EASE_OUT 给 motion 用，*_CSS 给 Web Animations 用 */
export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
export const EASE_OUT_CSS = `cubic-bezier(${EASE_OUT.join(',')})`;
/** --ease-spring 弹性（开场升起、品牌位落定、印章落下） */
export const EASE_SPRING_CSS = 'cubic-bezier(.34,1.4,.64,1)';
/** 加速离场（翻面前半程转到侧面、开场卡面飞走前淡出），取自原型 app.js */
export const EASE_IN_CSS = 'cubic-bezier(.4,0,1,1)';
/** 开场高光扫过，取自原型 app.js */
export const EASE_SWEEP_CSS = 'cubic-bezier(.4,0,.2,1)';
/** 开场卡片飞进品牌位，取自原型 app.js */
export const EASE_INTRO_FLY_CSS = 'cubic-bezier(.55,0,.2,1)';
/** 草稿箱金额小胶囊沿弧线飞行（「页面反馈动效 → 草稿箱批量确认」） */
export const EASE_CHIP_FLY_CSS = 'cubic-bezier(.45,0,.25,1)';
/** 浏览器内置的 ease-out 关键字（记一笔刷卡高光、小票文字淡入），取自原型 app.js */
export const EASE_OUT_KEYWORD = 'ease-out';

// 时长令牌（毫秒，同 --dur-s / --dur-m / --dur-l）；motion 的 transition 用秒，写成 DUR_M / 1000
export const DUR_S = 160;
export const DUR_M = 240;
export const DUR_L = 320;
/** 减少动效时淡入淡出的上限（「页面反馈动效」统一要求 ≤200ms） */
export const RM_FADE_MS = 200;
/** 减少动效时 Animate UI 组件（对话框、遮罩、下拉、弹层、悬停提示）的时长倍数：最长的令牌 0.5s 乘 0.4 后为 200ms */
export const RM_TEMPO = 0.4;
/** 数字滚动时长（统计图表金额、导入统计格） */
export const ROLL_MS = 500;

/** 系统「减少动态效果」或应用内开关（html.rm）是否打开 */
export const reduced = () => document.documentElement.classList.contains('rm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 首次进入视口时回调一次；返回停止观察的函数 */
export function onceInView(el: Element, cb: () => void) {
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
 * 传入 appear（数字所在元素）时，首帧前先换成 0，首次进入视口再从 0 滚到目标值（统计图表的金额）；服务端渲染仍是目标值。
 * 屏幕外的数字会一直是 0，读屏要的最终值由调用方另放（见 Money 的 'appear'）。
 */
export function useRolling(value: number, appear?: RefObject<Element | null>) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  const run = useRef<ReturnType<typeof animate>>(undefined);
  const roll = (from: number, to: number) => {
    run.current?.stop();
    run.current = animate(from, to, { duration: ROLL_MS / 1000, ease: EASE_OUT, onUpdate: (v) => setShown(Math.round(v)) });
  };
  // 等待进入视口期间为 true：这时值变了只记下，进入视口后直接滚到最新值
  const waiting = useRef(false);
  useLayoutEffect(() => {
    const el = appear?.current;
    if (!el || !prev.current || reduced()) return;
    waiting.current = true;
    setShown(0);
    const stop = onceInView(el, () => {
      waiting.current = false;
      roll(0, prev.current);
    });
    return () => {
      stop();
      run.current?.stop();
      waiting.current = false;
    };
    // 只在挂载时从 0 滚一次，之后的变化由下面的 effect 处理
  }, []);
  useEffect(() => {
    if (prev.current === value) return;
    const from = prev.current;
    prev.current = value;
    if (waiting.current) return;
    if (reduced()) {
      run.current?.stop();
      setShown(value);
      return;
    }
    roll(from, value);
    return () => run.current?.stop();
  }, [value]);
  return shown;
}

/** 长度动效的起始缩放：首次出现（prev 为 null）从 0 长出，长度变化时从旧长度与新长度之比起；长度不变或新长度为 0 时不做动效 */
export function growFrom(prev: number | null, next: number): number | null {
  if (next === 0 || prev === next) return null;
  return prev == null ? 0 : prev / next;
}

/** 条形、柱子的长度时长与换位时长、月度柱依次错开（数值取自动效原型） */
export const GROW_MS = 640;
export const SWAP_S = 0.46;
export const BAR_STAGGER_MS = 50;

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
    // 长度为 0 时元素不渲染（例如柱子），记成「没出现过」，之后再出现时从 0 长出而不是从消失前的长度过渡
    if (!el) {
      prev.current = null;
      return;
    }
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
