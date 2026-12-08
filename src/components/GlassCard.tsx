import { useEffect, useId, useRef, type ComponentProps } from 'react';
import { cn } from 'cn';
import { t } from '@/lib/i18n';

/** 尺寸档：开场大卡、记一笔里的来源迷你卡、设置页色调预览 */
export type GlassCardSize = 'hero' | 'mini' | 'preview';

// 边缘折射的位移强度（design-system.md「液态玻璃卡」：开场卡 52；迷你卡与预览取原型记一笔卡的 40）
const SCALE: Record<GlassCardSize, number> = { hero: 52, mini: 40, preview: 40 };
const FALLBACK = 'blur(20px) saturate(180%)';

// 只有 Chromium 真正渲染 backdrop-filter: url(#svg)；其余浏览器（Safari、Firefox）降级为模糊加饱和
const FULL_GLASS = typeof window !== 'undefined'
  && /Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent)
  && !!window.CSS?.supports?.('backdrop-filter', 'url(#x)');

/** 位移贴图：圆角矩形边缘一圈向内采样，模拟玻璃厚边的折射弯曲；中心保持中性 128（取自原型 app.js） */
function edgeMap(w: number, h: number, r: number, band: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const hw = w / 2, hh = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hw, py = y + 0.5 - hh;
      const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
      const out = Math.hypot(ox, oy);
      const dist = out + Math.min(Math.max(qx, qy), 0) - r;
      let nx: number, ny: number;
      if (qx > 0 && qy > 0 && out > 0) { nx = ox / out; ny = oy / out; }
      else if (qx > qy) { nx = 1; ny = 0; }
      else { nx = 0; ny = 1; }
      nx *= px < 0 ? -1 : 1;
      ny *= py < 0 ? -1 : 1;
      const e = -dist;
      let s = 0;
      if (e < band) { const k = 1 - Math.min(Math.max(e, 0), band) / band; s = k * k; }
      const i = (y * w + x) * 4;
      d[i] = 128 - nx * s * 127;
      d[i + 1] = 128 - ny * s * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

/**
 * 液态玻璃卡：折射、亮边、流动光泽、厚度与色调。色调只读 CSS 变量 --g-tint（由 <html data-glass-tint> 决定）。
 * 卡面只有名称、小号说明、芯片与几何标识；纯装饰，默认对读屏隐藏。
 */
export function GlassCard({ size, name = t.app.name, caption = t.ui.glass.caption, split = false, className, ...rest }: { size: GlassCardSize; name?: string; caption?: string; /** 名称逐字拆成 .lg-char，供开场逐字浮现 */ split?: boolean } & Omit<ComponentProps<'div'>, 'children'>) {
  const filterId = `lg${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const cardRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<SVGFilterElement>(null);
  const edgeRef = useRef<SVGFEImageElement>(null);
  const refractRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const card = cardRef.current, refract = refractRef.current;
    if (!card || !refract) return;
    const apply = (v: string) => {
      refract.style.backdropFilter = v;
      refract.style.setProperty('-webkit-backdrop-filter', v);
    };
    if (!FULL_GLASS) return apply(FALLBACK);
    let last = '';
    // 位移贴图按卡片实际像素尺寸生成，尺寸变了重画
    const build = () => {
      const w = Math.round(card.offsetWidth), h = Math.round(card.offsetHeight);
      if (!w || !h || `${w}x${h}` === last) return;
      last = `${w}x${h}`;
      const r = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 18;
      const map = edgeMap(w, h, r, Math.max(14, Math.min(w, h) * 0.13));
      if (!map || !filterRef.current || !edgeRef.current) return apply(FALLBACK);
      for (const el of [filterRef.current, edgeRef.current]) {
        el.setAttribute('width', String(w));
        el.setAttribute('height', String(h));
      }
      edgeRef.current.setAttribute('href', map);
      apply(`url(#${filterId}) blur(1.5px) saturate(165%) brightness(1.04)`);
    };
    build();
    const ro = new ResizeObserver(build);
    ro.observe(card);
    return () => ro.disconnect();
  }, [filterId]);

  return (
    <div ref={cardRef} aria-hidden {...rest} data-size={size} className={cn('lg-card', className)}>
      {FULL_GLASS && (
        <svg width="0" height="0" className="absolute" aria-hidden focusable="false">
          <filter ref={filterRef} id={filterId} x="0" y="0" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.010 0.014" numOctaves={2} seed={7} result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale={6} xChannelSelector="R" yChannelSelector="G" result="wob" />
            <feImage ref={edgeRef} x="0" y="0" preserveAspectRatio="none" result="edge" />
            <feDisplacementMap in="wob" in2="edge" scale={SCALE[size]} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
      <div className="lg-face">
        <div ref={refractRef} className="lg-refract" />
        <div className="lg-tint" />
        <div className="lg-sheen" />
        <div className="lg-spot" />
        <div className="lg-front">
          <svg className="lg-mark" viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray="40 14" strokeLinecap="round" transform="rotate(-60 12 12)" />
            <circle cx="12" cy="12" r="2.6" fill="currentColor" />
          </svg>
          <div className="lg-chip" />
          <div className="min-w-0">
            <p className="lg-name">{split ? [...name].map((ch, i) => <span key={i} className="lg-char">{ch}</span>) : name}</p>
            <span className="lg-caption">{caption}</span>
          </div>
          <svg className="lg-guilloche" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth=".8" aria-hidden>
            {[0, 30, 60, 90, 120, 150].map((a) => <ellipse key={a} cx="100" cy="100" rx="92" ry="38" transform={`rotate(${a} 100 100)`} />)}
            <circle cx="100" cy="100" r="30" />
            <circle cx="100" cy="100" r="60" />
          </svg>
        </div>
        <div className="lg-sweep" />
        <div className="lg-glow" />
        <div className="lg-rim" />
      </div>
    </div>
  );
}
