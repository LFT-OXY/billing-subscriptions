import { useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { GlassCard } from '@/components/GlassCard';
import { t } from '@/lib/i18n';
import { setIntroPhase } from '@/lib/intro';

// 时间线取自 design-system.md「液态玻璃卡 → 开场」（原型 app.js）
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const SPRING = 'cubic-bezier(.34,1.4,.64,1)';
const EASE_IN = 'cubic-bezier(.4,0,1,1)';
const FLY = 'cubic-bezier(.55,0,.2,1)';
const RISE_AT = 140, SWEEP_AT = 740, CHARS_AT = 880, CHAR_STEP = 70, FLY_DUR = 560, RM_DUR = 200;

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
      for (const el of [back, layer]) A(el, [{ opacity: 1 }, { opacity: 0 }], { duration: RM_DUR, fill: 'forwards' });
      timers.push(window.setTimeout(finish, RM_DUR));
    } else {
      const sweep = wrap.querySelector('.lg-sweep');
      const front = wrap.querySelector('.lg-front');
      const caption = wrap.querySelector('.lg-caption');
      const chars = [...wrap.querySelectorAll('.lg-char')];
      // 在动画开始前量好静止位置，飞行终点直接算出
      const c = wrap.getBoundingClientRect();
      const flyAt = CHARS_AT + chars.length * CHAR_STEP + 600;
      // ① 光斑淡入
      A(back, [{ opacity: 0 }, { opacity: 1 }], { duration: 480, easing: EASE, fill: 'backwards' });
      // ② 卡片带 3D 角度弹性升起
      A(wrap, [{ transform: 'translateY(380px) rotateX(38deg) rotateZ(-6deg) scale(.9)' }, { transform: 'none' }], { duration: 760, delay: RISE_AT, easing: SPRING, fill: 'backwards' });
      // ③ 高光扫过
      if (sweep) {
        A(sweep, [
          { transform: 'translateX(-160%) skewX(-18deg)', opacity: 0 },
          { opacity: 1, offset: 0.2 },
          { opacity: 1, offset: 0.7 },
          { transform: 'translateX(330%) skewX(-18deg)', opacity: 0 },
        ], { duration: 680, delay: SWEEP_AT, easing: 'cubic-bezier(.4,0,.2,1)' });
      }
      // ④ 名称逐字浮现（只动 transform / opacity，不用原型里的 blur 滤镜）
      chars.forEach((ch, i) => A(ch, [{ opacity: 0, transform: 'translateY(.35em)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: CHARS_AT + i * CHAR_STEP, easing: EASE, fill: 'backwards' }));
      if (caption) A(caption, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: CHARS_AT + chars.length * CHAR_STEP + 80, easing: EASE, fill: 'backwards' });
      // ⑤ 桌面飞进品牌位，手机缩小淡出；光斑退场，页面内容升起
      if (target) {
        const b = target.getBoundingClientRect();
        const dx = b.left + b.width / 2 - (c.left + c.width / 2);
        const dy = b.top + b.height / 2 - (c.top + c.height / 2);
        A(wrap, [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${b.width / c.width})` }], { duration: FLY_DUR, delay: flyAt, easing: FLY, fill: 'forwards' });
        if (front) A(front, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: flyAt, easing: EASE_IN, fill: 'forwards' });
        A(wrap, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: flyAt + 420, fill: 'forwards' });
        A(target, [{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: flyAt + 440, easing: SPRING, fill: 'both' });
      } else {
        A(wrap, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.6)', opacity: 0 }], { duration: FLY_DUR, delay: flyAt, easing: FLY, fill: 'forwards' });
      }
      A(back, [{ opacity: 1 }, { opacity: 0 }], { duration: FLY_DUR, delay: flyAt, easing: EASE, fill: 'forwards' });
      timers.push(window.setTimeout(() => setIntroPhase('land'), flyAt));
      timers.push(window.setTimeout(finish, flyAt + 700));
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
