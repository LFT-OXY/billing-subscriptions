// 数据图表地基（工单 12-06-billing-p2-reports #01）：图表系列色令牌与横向条形排行组件
/// <reference types="node" />
// 本文件导入前端组件，按 tsconfig.app.json 做类型检查（tsconfig.server.json 已排除）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { RankBar, RankBars, rankBarWidths, type RankItem } from '@/components/RankBars';
import { growFrom } from '@/lib/motion';

const css = readFileSync(path.resolve(import.meta.dirname, '../src/index.css'), 'utf8');
// 取某个选择器块里声明的变量值
function tokenIn(selector: string, name: string): string | undefined {
  const block = css.match(new RegExp(`(^|\\n)${selector.replace('.', '\\.')} \\{([\\s\\S]*?)\\n\\}`))?.[2] ?? '';
  return block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim().toLowerCase();
}
const light = (name: string) => tokenIn(':root', name);
const dark = (name: string) => tokenIn('.dark', name) ?? light(name);

describe('图表系列色是带名字的设计变量', () => {
  it('支出色浅深相同 #0A84FF', () => {
    expect(light('--chart-expense')).toBe('#0a84ff');
    expect(dark('--chart-expense')).toBe('#0a84ff');
  });
  it('收入色浅色 #1baf7a、深色 #199e70', () => {
    expect(light('--chart-income')).toBe('#1baf7a');
    expect(dark('--chart-income')).toBe('#199e70');
  });
  it('映射成 Tailwind 颜色，组件可用 bg-chart-expense / bg-chart-income', () => {
    expect(css).toMatch(/--color-chart-expense:\s*var\(--chart-expense\);/);
    expect(css).toMatch(/--color-chart-income:\s*var\(--chart-income\);/);
  });
});

describe('条长：按最大值等比，带最小可见长度', () => {
  it('最大值占满，其余按比例', () => {
    expect(rankBarWidths([200, 100, 50])).toEqual([100, 50, 25]);
  });
  it('很小但不为零的值也至少显示 2%', () => {
    expect(rankBarWidths([10_000, 1])).toEqual([100, 2]);
  });
  it('零值不画条；全为零时都不画', () => {
    expect(rankBarWidths([100, 0])).toEqual([100, 0]);
    expect(rankBarWidths([0, 0])).toEqual([0, 0]);
  });
});

const render = (props: Parameters<typeof RankBars>[0]) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(RankBars, props)));
const doc = (html: string) => {
  // 用正则读静态标记，足够断言属性与文字
  const rows = [...html.matchAll(/<(a|button|div)\b[^>]*data-rank-row="([^"]+)"[^>]*>/g)].map((m) => ({ tag: m[1], key: m[2], open: m[0] }));
  return { html, rows, row: (key: string) => rows.find((r) => r.key === key) };
};

const CATS: RankItem[] = [
  { key: 'food', label: 'Food', value: 60_000, children: [{ key: 'lunch', label: 'Lunch', value: 45_000 }, { key: 'snack', label: 'Snack', value: 15_000 }] },
  { key: 'rent', label: 'Rent', value: 30_000, to: '/transactions?cat=rent' },
  { key: 'misc', label: 'Misc', value: 10_000, onClick: () => {} },
];

describe('条形排行组件', () => {
  it('每行显示名称、占合计的百分比和金额', () => {
    const { html } = doc(render({ items: CATS }));
    expect(html).toContain('Food');
    expect(html).toContain('60.0%');
    expect(html).toContain('30.0%');
    expect(html).toContain('10.0%');
    expect(html).toContain('¥600.00');
    expect(html).toContain('¥300.00');
  });
  it('条长按最大值等比', () => {
    const { html } = doc(render({ items: CATS }));
    expect(html).toMatch(/data-rank-bar="food"[^>]*style="width:100%"/);
    expect(html).toMatch(/data-rank-bar="rent"[^>]*style="width:50%"/);
  });
  it('很小的条最短也有 20px，不会看成圆点；零值不画条', () => {
    const items: RankItem[] = [
      { key: 'big', label: 'Big', value: 1_000_000 },
      { key: 'tiny', label: 'Tiny', value: 1 },
      { key: 'zero', label: 'Zero', value: 0 },
    ];
    const { html } = doc(render({ items, showPercent: false }));
    expect(html).toMatch(/data-rank-bar="tiny"[^>]*class="[^"]*\bmin-w-5\b/);
    expect(html).not.toMatch(/data-rank-bar="zero"[^>]*class="[^"]*\bmin-w-5\b/);
  });
  it('可以不显示百分比列', () => {
    const { html } = doc(render({ items: CATS, showPercent: false }));
    expect(html).toContain('¥600.00');
    expect(html).not.toContain('60.0%');
  });
  it('不显示百分比时三列放得下，窄屏也保持名称、条、金额同一行；显示百分比时窄屏条换到下一行', () => {
    const rows = (html: string) => html.match(/<span class="([^"]*)"><span data-rank-bar="rent"/)?.[1] ?? '';
    expect(rows(render({ items: CATS, showPercent: false }))).not.toMatch(/max-md:order-last/);
    expect(rows(render({ items: CATS }))).toMatch(/max-md:order-last/);
  });
  it('小号名称（月度明细用）：14px 常规字重；默认仍是 15px 中粗', () => {
    const label = (html: string) => html.match(/<span class="([^"]*)">Rent<\/span>/)?.[1] ?? '';
    const small = label(render({ items: CATS, showPercent: false, labelSize: 'sm' }));
    expect(small).toMatch(/text-\[14px\]/);
    expect(small).not.toMatch(/font-medium/);
    expect(label(render({ items: CATS }))).toMatch(/text-\[15px\].*font-medium/);
  });
  it('有子项的行是带 aria-expanded 的按钮，默认收起、不渲染子项', () => {
    const d = doc(render({ items: CATS }));
    expect(d.row('food')?.tag).toBe('button');
    expect(d.row('food')?.open).toContain('aria-expanded="false"');
    expect(d.html).not.toContain('Lunch');
  });
  it('展开后显示子项：百分比相对所属大类，子项条用主色 55% 透明度', () => {
    const d = doc(render({ items: CATS, defaultExpanded: ['food'] }));
    expect(d.row('food')?.open).toContain('aria-expanded="true"');
    expect(d.html).toContain('Lunch');
    expect(d.html).toContain('75.0%');
    expect(d.html).toMatch(/data-rank-bar="lunch"[^>]*class="[^"]*bg-chart-expense\/55/);
    expect(d.html).toMatch(/data-rank-bar="food"[^>]*class="[^"]*bg-chart-expense(?!\/)/);
  });
  it('整行可作为链接或按钮；没有子项的行不带 aria-expanded', () => {
    const d = doc(render({ items: CATS }));
    expect(d.row('rent')?.tag).toBe('a');
    expect(d.row('rent')?.open).toContain('href="/transactions?cat=rent"');
    expect(d.row('misc')?.tag).toBe('button');
    expect(d.row('misc')?.open).not.toContain('aria-expanded');
  });
  it('占比大于 0 但不到 0.1% 时显示「<0.1%」，不显示 0.0%；零值仍是 0.0%', () => {
    const items: RankItem[] = [
      { key: 'big', label: 'Big', value: 1_000_000 },
      { key: 'tiny', label: 'Tiny', value: 400 },
      { key: 'zero', label: 'Zero', value: 0 },
    ];
    const { html } = doc(render({ items }));
    expect(html).toContain('&lt;0.1%');
    // 「100.0%」也含 0.0%，只数独立的那一格
    expect(html.match(/>0\.0%</g)).toHaveLength(1);
  });
  it('有子项的行展开后，末尾有跳到整个大类的链接；收起时不显示', () => {
    const items: RankItem[] = [{ ...CATS[0], allLink: { to: '/transactions?cat=food', label: 'All of Food' } }, CATS[1]];
    const open = render({ items, defaultExpanded: ['food'] });
    expect(open).toMatch(/<a\b[^>]*href="\/transactions\?cat=food"[^>]*data-rank-all="food"[^>]*>|<a\b[^>]*data-rank-all="food"[^>]*href="\/transactions\?cat=food"/);
    expect(open).toContain('All of Food');
    expect(render({ items })).not.toContain('All of Food');
  });
  it('文字与数值只用文字色令牌，不用系列色', () => {
    const { html } = doc(render({ items: CATS, defaultExpanded: ['food'] }));
    expect(html).not.toMatch(/text-chart-/);
    expect(html).toMatch(/text-text/);
  });
});

describe('单根条 RankBar（订阅成本这类自己排版的行复用条形与比例尺）', () => {
  const bar = (props: Parameters<typeof RankBar>[0]) => renderToStaticMarkup(createElement(RankBar, props));
  it('按最大值等比，主色，非零最短 20px', () => {
    expect(bar({ id: 'a', value: 50, max: 200 })).toMatch(/data-rank-bar="a"[^>]*class="[^"]*bg-chart-expense(?!\/)[^"]*\bmin-w-5\b[^"]*"[^>]*style="width:25%"/);
  });
  it('零值不画（条长 0、没有最短长度）', () => {
    const html = bar({ id: 'z', value: 0, max: 200 });
    expect(html).toMatch(/style="width:0%"/);
    expect(html).not.toMatch(/min-w-5/);
  });
  it('子项用主色 55% 透明度；排除时变淡', () => {
    expect(bar({ id: 's', value: 10, max: 20, tone: 'sub' })).toMatch(/bg-chart-expense\/55/);
    expect(bar({ id: 'd', value: 10, max: 20, dim: true })).toMatch(/\bopacity-30\b/);
    expect(bar({ id: 'n', value: 10, max: 20 })).not.toMatch(/opacity-30/);
  });
});

// 工单 12-08-ui-motion-liquid-glass #05：条形与柱子的长度动效只改 transform，起点按旧长度与新长度之比算
describe('长度动效的起始缩放', () => {
  it('首次出现从 0 长出', () => {
    expect(growFrom(null, 120)).toBe(0);
  });
  it('长度变化时从旧长度过渡：120 → 240 从一半起，240 → 120 从两倍起', () => {
    expect(growFrom(120, 240)).toBe(0.5);
    expect(growFrom(240, 120)).toBe(2);
  });
  it('负值柱从零线向下长：首次同样从 0 起；由正变负时起始缩放为负', () => {
    expect(growFrom(null, -40)).toBe(0);
    expect(growFrom(40, -80)).toBe(-0.5);
  });
  it('长度不变、新长度为 0 时不做动效', () => {
    expect(growFrom(80, 80)).toBeNull();
    expect(growFrom(80, 0)).toBeNull();
    expect(growFrom(null, 0)).toBeNull();
  });
});
