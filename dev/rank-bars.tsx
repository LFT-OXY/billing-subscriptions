// 开发用承载页：只在 vite 开发服务器里打开（/dev/rank-bars.html），不进生产构建。
// 用于给共用组件 RankBars 截图取证；?state=dark 切深色。
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import '@/index.css';
import { Card, CardTitle } from '@/components/common';
import { RankBars, type RankItem } from '@/components/RankBars';

if (new URLSearchParams(location.search).get('state') === 'dark') document.documentElement.classList.add('dark');

const CATS: RankItem[] = [
  { key: 'home', label: '居住', value: 4_200_000, children: [{ key: 'rent', label: '房租', value: 4_200_000 }] },
  { key: 'food', label: '餐饮', value: 2_189_520, children: [
    { key: 'meal', label: '三餐', value: 1_402_300 }, { key: 'takeout', label: '外卖', value: 512_820 }, { key: 'coffee', label: '咖啡饮品', value: 274_400 },
  ] },
  { key: 'traffic', label: '交通', value: 864_150, children: [{ key: 'metro', label: '地铁公交', value: 214_600 }, { key: 'taxi', label: '打车', value: 431_550 }, { key: 'train', label: '火车机票', value: 218_000 }] },
  { key: 'subs', label: '订阅与会员', value: 412_680 },
  { key: 'shop', label: '购物', value: 386_900 },
  { key: 'gift', label: '人情往来', value: 52_000 },
  { key: 'bank', label: '手续费', value: 1_200 },
];
const TOP: RankItem[] = [
  { key: 'm-rent', label: '居住 · 房租', value: 350_000, to: '/transactions' },
  { key: 'm-food', label: '餐饮', value: 182_460, to: '/transactions' },
  { key: 'm-traffic', label: '交通', value: 76_820, to: '/transactions' },
  { key: 'm-subs', label: '订阅与会员', value: 41_268, to: '/transactions' },
];

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <main className="mx-auto grid max-w-[720px] gap-5 p-4 md:p-8">
      <Card>
        <CardTitle>分类占比</CardTitle>
        <RankBars items={CATS} defaultExpanded={['food']} />
      </Card>
      <Card>
        <CardTitle>该月支出最多的分类</CardTitle>
        <RankBars items={TOP} showPercent={false} />
      </Card>
    </main>
  </MemoryRouter>,
);
