import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';

export const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;
export const SPRING_POP = { type: 'spring', stiffness: 380, damping: 30 } as const;

/** 数字滚动：只在值真的变化时从旧值滚到新值，首次出现不从 0 数起 */
export function useRolling(value: number) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current === value) return;
    const from = prev.current;
    prev.current = value;
    if (reduce || document.documentElement.classList.contains('rm')) {
      setShown(value);
      return;
    }
    const c = animate(from, value, { duration: 0.5, ease: EASE_OUT, onUpdate: (v) => setShown(Math.round(v)) });
    return () => c.stop();
  }, [value, reduce]);
  return shown;
}
