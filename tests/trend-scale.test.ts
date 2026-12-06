// 统计页月度收支柱状图的纵轴（工单 12-06-billing-p2-reports #15）：退款大于支出时纵轴含负值，负的支出画在零线以下
import { describe, expect, it } from 'vitest';
import { tickLabel, trendScale } from '@/lib/trend-scale';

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
    expect(trendScale([-5_000, 0], TOP, H).ticks).toEqual([-6_000, -4_000, -2_000, 0]);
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
