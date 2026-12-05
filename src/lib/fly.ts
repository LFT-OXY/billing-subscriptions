// 草稿确认后：一个小点从行里飞向导航里的「交易」，到达后「交易」轻跳一下。减少动效时不飞。
const reduced = () => document.documentElement.classList.contains('rm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function target() {
  const all = [...document.querySelectorAll<HTMLElement>('[data-nav="transactions"]')];
  return all.find((el) => el.offsetParent !== null) ?? null;
}
export function bumpNav(name: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-nav="${name}"]`)) {
    el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: reduced() ? 1 : 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}
export function flyToTransactions(from: Element | null) {
  const to = target();
  if (!from || !to || reduced()) {
    bumpNav('transactions');
    return;
  }
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const dot = document.createElement('div');
  dot.setAttribute('aria-hidden', 'true');
  Object.assign(dot.style, { position: 'fixed', left: `${a.left + a.width / 2 - 7}px`, top: `${a.top + a.height / 2 - 7}px`, width: '14px', height: '14px', borderRadius: '999px', background: 'var(--accent-c)', zIndex: '200', pointerEvents: 'none', boxShadow: '0 4px 12px rgba(10,132,255,.4)' });
  document.body.appendChild(dot);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const anim = dot.animate(
    [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(.9)`, opacity: 1, offset: 0.55 }, { transform: `translate(${dx}px, ${dy}px) scale(.5)`, opacity: 0.2 }],
    { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' },
  );
  anim.onfinish = () => {
    dot.remove();
    bumpNav('transactions');
  };
}
