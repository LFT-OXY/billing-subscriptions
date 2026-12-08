import { EASE_OUT } from '@/lib/motion';

export const reduced = () => document.documentElement.classList.contains('rm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** 设计规范「页面反馈动效 → 草稿箱批量确认」：金额小胶囊沿弧线飞 620ms，用这条专门的曲线 */
const FLY_EASE = 'cubic-bezier(.45,0,.25,1)';
export const EASE_OUT_CSS = `cubic-bezier(${EASE_OUT.join(',')})`;

/** 草稿确认后：一枚金额小胶囊从行里的金额处沿弧线飞向目标（页头计数胶囊），落地时回调；动画被取消时只移除小胶囊、不回调 */
export function flyChip(from: DOMRect, text: string, to: Element, delay: number, onLand: () => void) {
  const chip = document.createElement('div');
  chip.setAttribute('aria-hidden', 'true');
  chip.dataset.flyChip = '';
  chip.className = 'num';
  chip.textContent = text;
  Object.assign(chip.style, { position: 'fixed', left: '0', top: '0', zIndex: '200', pointerEvents: 'none', padding: '4px 10px', borderRadius: '999px', background: 'var(--accent-strong)', color: '#fff', fontSize: '13px', fontWeight: '600', lineHeight: '1.4', whiteSpace: 'nowrap', boxShadow: '0 6px 16px -6px rgba(0,113,227,.6)', opacity: '0' });
  document.body.appendChild(chip);
  const b = to.getBoundingClientRect();
  const [w, h] = [chip.offsetWidth, chip.offsetHeight];
  const [x0, y0] = [from.right - w, from.top + from.height / 2 - h / 2];
  const [x1, y1] = [b.left + b.width / 2 - w / 2, b.top + b.height / 2 - h / 2];
  const [mx, my] = [(x0 + x1) / 2, Math.min(y0, y1) - 60];
  const anim = chip.animate(
    [
      { transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 0 },
      { transform: `translate(${x0}px, ${y0 - 8}px) scale(1)`, opacity: 1, offset: 0.12 },
      { transform: `translate(${mx}px, ${my}px) scale(.85)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${x1}px, ${y1}px) scale(.45)`, opacity: 0.2 },
    ],
    { duration: 620, delay, easing: FLY_EASE, fill: 'both' },
  );
  anim.onfinish = () => {
    chip.remove();
    onLand();
  };
  anim.oncancel = () => chip.remove();
  return anim;
}
