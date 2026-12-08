import { useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { GlassCard } from '@/components/GlassCard';
import { t } from '@/lib/i18n';
import { setIntroPhase } from '@/lib/intro';
import { DUR_L, DUR_M, DUR_S, EASE_IN_CSS, EASE_INTRO_FLY_CSS, EASE_OUT_CSS, EASE_SPRING_CSS, EASE_SWEEP_CSS, RM_FADE_MS } from '@/lib/motion';

// 时间线（毫秒）取自 design-system.md「液态玻璃卡 → 开场」，规范未写的起点与收尾取自原型 app.js
const BACK_IN_MS = 480, RISE_AT = 140, RISE_MS = 760, SWEEP_AT = 740, SWEEP_MS = 680;
const CHARS_AT = 880, CHAR_STEP = 70, CHAR_MS = 420, CAPTION_AFTER = 80, HOLD_MS = 600;
const FLY_DUR = 560, FRONT_OUT_MS = 220, CARD_OUT_AFTER = 420, TARGET_IN_AFTER = 440, FINISH_AFTER = 700;

/**
 * 开场覆盖层：光斑淡入 → 玻璃卡带 3D 角度弹性升起 → 高光扫过 → 名称逐字浮现 →
 * 桌面飞进顶栏品牌位（data-intro-target）、手机缩小淡出，同时把阶段切到 land 让页面内容升起。
 * 两层都 pointer-events: none 且对读屏隐藏；任意处 pointerdown、Esc（捕获阶段，不拦截事件）或「跳过」立即结束。
 */
export function Intro({ reduce }: { reduce: boolean }) {
  const backRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const finishRef = useRef(() => setIntroPhase('off'));

  useLayoutEffect(() => {
    const back = backRef.current, layer = layerRef.current, wrap = cardRef.current;
    if (!back || !layer || !wrap) return;
    const anims: Animation[] = [];
    const timers: number[] = [];
    const A = (el: Element, kf: Keyframe[], o: KeyframeAnimationOptions) => anims.push(el.animate(kf, o));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setIntroPhase('off');
    };
    finishRef.current = finish;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); };
    window.addEventListener('pointerdown', finish, true);
    window.addEventListener('keydown', onKey, true);
    // 品牌位只在桌面顶栏可见；手机顶栏没有品牌，改为缩小淡出
    const target = [...document.querySelectorAll<HTMLElement>('[data-intro-target]')].find((el) => el.offsetParent !== null) ?? null;

    if (reduce) {
      setIntroPhase('land');
      for (const el of [back, layer]) A(el, [{ opacity: 1 }, { opacity: 0 }], { duration: RM_FADE_MS, fill: 'forwards' });
      timers.push(window.setTimeout(finish, RM_FADE_MS));
    } else {
      const sweep = wrap.querySelector('.lg-sweep');
      const front = wrap.querySelector('.lg-front');
      const caption = wrap.querySelector('.lg-caption');
      const chars = [...wrap.querySelectorAll('.lg-char')];
      // 在动画开始前量好静止位置，飞行终点直接算出
      const c = wrap.getBoundingClientRect();
      const flyAt = CHARS_AT + chars.length * CHAR_STEP + HOLD_MS;
      // ① 光斑淡入
      A(back, [{ opacity: 0 }, { opacity: 1 }], { duration: BACK_IN_MS, easing: EASE_OUT_CSS, fill: 'backwards' });
      // ② 卡片带 3D 角度弹性升起
      A(wrap, [{ transform: 'translateY(380px) rotateX(38deg) rotateZ(-6deg) scale(.9)' }, { transform: 'none' }], { duration: RISE_MS, delay: RISE_AT, easing: EASE_SPRING_CSS, fill: 'backwards' });
      // ③ 高光扫过
      if (sweep) {
        A(sweep, [
          { transform: 'translateX(-160%) skewX(-18deg)', opacity: 0 },
          { opacity: 1, offset: 0.2 },
          { opacity: 1, offset: 0.7 },
          { transform: 'translateX(330%) skewX(-18deg)', opacity: 0 },
        ], { duration: SWEEP_MS, delay: SWEEP_AT, easing: EASE_SWEEP_CSS });
      }
      // ④ 名称逐字浮现（只动 transform / opacity，不用原型里的 blur 滤镜）
      chars.forEach((ch, i) => A(ch, [{ opacity: 0, transform: 'translateY(.35em)' }, { opacity: 1, transform: 'none' }], { duration: CHAR_MS, delay: CHARS_AT + i * CHAR_STEP, easing: EASE_OUT_CSS, fill: 'backwards' }));
      if (caption) A(caption, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: DUR_L, delay: CHARS_AT + chars.length * CHAR_STEP + CAPTION_AFTER, easing: EASE_OUT_CSS, fill: 'backwards' });
      // ⑤ 桌面飞进品牌位，手机缩小淡出；光斑退场，页面内容升起
      if (target) {
        const b = target.getBoundingClientRect();
        const dx = b.left + b.width / 2 - (c.left + c.width / 2);
        const dy = b.top + b.height / 2 - (c.top + c.height / 2);
        A(wrap, [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${b.width / c.width})` }], { duration: FLY_DUR, delay: flyAt, easing: EASE_INTRO_FLY_CSS, fill: 'forwards' });
        if (front) A(front, [{ opacity: 1 }, { opacity: 0 }], { duration: FRONT_OUT_MS, delay: flyAt, easing: EASE_IN_CSS, fill: 'forwards' });
        A(wrap, [{ opacity: 1 }, { opacity: 0 }], { duration: DUR_S, delay: flyAt + CARD_OUT_AFTER, fill: 'forwards' });
        A(target, [{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: DUR_M, delay: flyAt + TARGET_IN_AFTER, easing: EASE_SPRING_CSS, fill: 'both' });
      } else {
        A(wrap, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.6)', opacity: 0 }], { duration: FLY_DUR, delay: flyAt, easing: EASE_INTRO_FLY_CSS, fill: 'forwards' });
      }
      A(back, [{ opacity: 1 }, { opacity: 0 }], { duration: FLY_DUR, delay: flyAt, easing: EASE_OUT_CSS, fill: 'forwards' });
      timers.push(window.setTimeout(() => setIntroPhase('land'), flyAt));
      timers.push(window.setTimeout(finish, flyAt + FINISH_AFTER));
    }
    return () => {
      window.removeEventListener('pointerdown', finish, true);
      window.removeEventListener('keydown', onKey, true);
      timers.forEach((x) => window.clearTimeout(x));
      anims.forEach((a) => a.cancel());
    };
  }, [reduce]);

  return (
    <>
      <div ref={backRef} aria-hidden className="intro-backdrop">
        <i className="intro-blob" /><i className="intro-blob" /><i className="intro-blob" /><i className="intro-blob" /><i className="intro-blob" />
      </div>
      <div ref={layerRef} data-intro aria-hidden className="intro-layer">
        <div ref={cardRef} className="w-[340px] max-md:w-[280px]"><GlassCard size="hero" split /></div>
        {/* 覆盖层对读屏隐藏、不抢焦点，所以按钮不进 Tab 顺序；键盘用 Esc 结束 */}
        <Button type="button" variant="secondary" tabIndex={-1} className="intro-skip" onClick={() => finishRef.current()}>{t.ui.common.skip}</Button>
      </div>
    </>
  );
}
