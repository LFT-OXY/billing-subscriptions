// 统计页月度收支柱状图的纵轴（工单 12-06-billing-p2-reports #15）：退款大于支出时纵轴含负值，负的支出画在零线以下
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { barPath, TIP_W, tickLabel, tipLeft, trendScale } from '@/lib/trend-scale';
import { ChartTip, columnLabel, TrendTable } from '@/pages/Reports';
import type { Trend } from '@/lib/types';

const TOP = 12;
const H = 220;

describe('纵轴刻度', () => {
  it('没有负值时从 0 起，4 格，每格取整', () => {
    expect(trendScale([9_000, 3_000, 0], TOP, H).ticks).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
  });
  it('全为零时仍给出 0–100 元的刻度', () => {
    expect(trendScale([0, 0], TOP, H).ticks).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
  });
  it('某月支出为负（退款 ¥200 大于支出 ¥100）时刻度包含负值和 0', () => {
    expect(trendScale([-10_000, 300_000, 120_000], TOP, H).ticks).toEqual([-100_000, 0, 100_000, 200_000, 300_000]);
  });
  it('只有负值时刻度到 0 为止', () => {
    expect(trendScale([-5_000, 0], TOP, H).ticks).toEqual([-5_000, -2_500, 0]);
  });
});

describe('小金额时刻度不重复', () => {
  const labels = (values: number[]) => trendScale(values, TOP, H).ticks.map(tickLabel);
  it('只有 ¥1 的负支出时，刻度文字不重复', () => {
    const l = labels([-100, 0]);
    expect(new Set(l).size).toBe(l.length);
  });
  it('只有 ¥1 的收入时，刻度文字不重复', () => {
    const l = labels([100, 0]);
    expect(new Set(l).size).toBe(l.length);
  });
  it('负值分支与正值分支一样，每格至少 ¥25', () => {
    expect(trendScale([-100, 0], TOP, H).ticks).toEqual([-2_500, 0]);
    expect(trendScale([100, 0], TOP, H).ticks).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
  });
});

describe('纵坐标', () => {
  it('最大刻度在顶端，最小刻度在底端', () => {
    const s = trendScale([-10_000, 300_000], TOP, H);
    expect(s.y(300_000)).toBe(TOP);
    expect(s.y(-100_000)).toBe(TOP + H);
  });
  it('负的支出画在零线以下，正的在零线以上', () => {
    const s = trendScale([-10_000, 300_000], TOP, H);
    expect(s.y(-10_000)).toBeGreaterThan(s.y(0));
    expect(s.y(50_000)).toBeLessThan(s.y(0));
    expect(s.y(0)).toBe(TOP + H * 0.75);
  });
  it('没有负值时零线在底端', () => {
    expect(trendScale([9_000], TOP, H).y(0)).toBe(TOP + H);
  });
});

describe('刻度文字', () => {
  it('一万元以上用「万」简写，不足一万按元取整', () => {
    expect(tickLabel(2_000_000)).toBe('2万');
    expect(tickLabel(250_000)).toBe('2500');
    expect(tickLabel(0)).toBe('0');
  });
  it('负值带减号，与金额的写法一致', () => {
    expect(tickLabel(-1_500_000)).toBe('−1.5万');
    expect(tickLabel(-5_000)).toBe('−50');
  });
});

describe('柱子路径', () => {
  it('正值从零线向上画，顶端圆角', () => {
    expect(barPath(10, 100, 40, 10)).toBe('M10,100 V44 Q10,40 14,40 H16 Q20,40 20,44 V100 Z');
  });
  it('负值从零线向下画，底端圆角，整根柱子在零线以下', () => {
    const d = barPath(10, 100, 140, 10)!;
    expect(d).toBe('M10,100 V136 Q10,140 14,140 H16 Q20,140 20,136 V100 Z');
    const ys = [...d.matchAll(/[ ,V](\d+(?:\.\d+)?)(?= |$|Z)/g)].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(100);
  });
  it('为零时不画', () => {
    expect(barPath(10, 100, 100, 10)).toBeNull();
  });
});

describe('悬停提示不盖住该月的柱子', () => {
  const W = 1100;
  const SLOT = 1056 / 12;
  const overlaps = (cx: number) => {
    const left = tipLeft(cx, SLOT, W);
    return left < cx + SLOT / 2 && left + TIP_W > cx - SLOT / 2;
  };
  it('靠左的月份（1 月）提示放在右侧', () => {
    const cx = 44 + SLOT / 2;
    expect(overlaps(cx)).toBe(false);
    expect(tipLeft(cx, SLOT, W)).toBeGreaterThan(cx);
  });
  it('靠右的月份（11 月）提示放在左侧', () => {
    const cx = 44 + SLOT * 10 + SLOT / 2;
    expect(overlaps(cx)).toBe(false);
    expect(tipLeft(cx, SLOT, W)).toBeLessThan(cx);
  });
  it('提示不超出图表左右边缘', () => {
    for (let i = 0; i < 12; i++) {
      const left = tipLeft(44 + SLOT * i + SLOT / 2, SLOT, W);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + TIP_W).toBeLessThanOrEqual(W);
    }
  });
});

describe('含负支出月时，表格、悬停提示与读屏文字的金额一致', () => {
  // 11 月：支出 ¥420、退款 ¥6,999，已扣退款的支出为 −¥6,579；收入 ¥9,000
  const nov = { month: '2026-11', expense: -657_900, grossExpense: 42_000, refund: 699_900, income: 900_000, adjustment: 0, subscription: 0, fxFallback: false, byCategory: [], partial: false } as unknown as Trend['months'][number];
  it('表格支出列写 −¥6,579.00，退款冲减写 −¥6,999.00，结余写 ¥15,579.00', () => {
    const html = renderToStaticMarkup(createElement(TrendTable, { months: [nov], selected: '2026-11', onSelect: () => {} }));
    expect(html).toContain('−¥6,579.00');
    expect(html).toContain('−¥6,999.00');
    expect(html).toContain('¥15,579.00');
  });
  it('悬停提示的支出与结余和表格相同', () => {
    const html = renderToStaticMarkup(createElement(ChartTip, { m: nov, asOf: '2026-12-07', left: 0 }));
    expect(html).toContain('2026 年 11 月');
    expect(html).toContain('−¥6,579.00');
    expect(html).toContain('¥15,579.00');
  });
  it('读屏的整列说明写出负的支出', () => {
    expect(columnLabel(nov)).toBe('2026 年 11 月：支出 −¥6,579.00，收入 ¥9,000.00');
  });
});
