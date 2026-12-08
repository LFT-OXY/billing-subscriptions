// 开发用承载页：只在 vite 开发服务器里打开（/dev/glass-card.html），不进生产构建。
// 用于给共用组件 GlassCard 的大卡档截图取证（开场卡在工单 02 才接进应用）；?state=dark 切深色，&tint=blue|warm 切色调。
// 背后的光斑只为让折射有内容可弯，仿原型「卡片交互游乐场」的舞台，不是组件的一部分。
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { GlassCard } from '@/components/GlassCard';

const q = new URLSearchParams(location.search);
const dark = q.get('state') === 'dark';
document.documentElement.classList.toggle('dark', dark);
document.documentElement.dataset.glassTint = q.get('tint') ?? 'clear';

// 颜色取自原型 styles.css 的 --blob-1..4（浅 / 深）
const BLOBS = dark
  ? ['rgba(10,132,255,.64)', 'rgba(50,173,230,.42)', 'rgba(94,92,230,.52)', 'rgba(0,80,190,.56)']
  : ['rgba(10,132,255,.36)', 'rgba(100,210,255,.34)', 'rgba(175,130,255,.24)', 'rgba(10,132,255,.22)'];
const POS = [[58, 2, -18], [46, 54, 26], [40, 26, 50], [32, 64, -10]];

createRoot(document.getElementById('root')!).render(
  <main className="p-6">
    <div className="lg-stage relative h-[440px] w-full max-w-[752px] overflow-hidden">
      {POS.map(([s, x, y], i) => (
        <i key={i} className="absolute block aspect-square rounded-full" style={{ width: `${s}%`, left: `${x}%`, top: `${y}%`, background: `radial-gradient(circle closest-side, ${BLOBS[i]}, transparent)` }} />
      ))}
      <GlassCard size="hero" className="z-[1]" />
    </div>
  </main>,
);
