import { describe, expect, it } from 'vitest';
import { duesBetween, expectedFor, firstDueFrom, nextDue, perMonthFactor } from './cycle.ts';

const monthly = (startDate: string, every = 1) => ({ startDate, anchorDay: Number(startDate.slice(8)), cycle: { unit: 'month' as const, every } });

describe('订阅周期（锚定日）', () => {
  it('1 月 31 日开始的月付订阅，依次扣在 2 月 28 日、3 月 31 日、4 月 30 日', () => {
    const sub = monthly('2027-01-31');
    expect(duesBetween(sub, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });
  it('闰年 2 月扣在 29 日', () => {
    expect(duesBetween(monthly('2028-01-31'), '2028-02-01', '2028-03-31')).toEqual(['2028-02-29', '2028-03-31']);
  });
  it('年付按锚定日：2 月 29 日开始的年付，平年扣在 2 月 28 日', () => {
    const sub = { startDate: '2028-02-29', anchorDay: 29, cycle: { unit: 'year' as const, every: 1 } };
    expect(nextDue(sub, '2028-02-29')).toBe('2029-02-28');
    expect(nextDue(sub, '2031-02-28')).toBe('2032-02-29');
  });
  it('每 N 天 / 每 N 周', () => {
    expect(nextDue({ anchorDay: 1, cycle: { unit: 'day', every: 10 } }, '2026-12-25')).toBe('2027-01-04');
    expect(nextDue({ anchorDay: 1, cycle: { unit: 'week', every: 2 } }, '2026-12-25')).toBe('2027-01-08');
    expect(nextDue({ anchorDay: 15, cycle: { unit: 'month', every: 3 } }, '2026-11-15')).toBe('2027-02-15');
  });
  it('从某天起的第一期（含当天）', () => {
    expect(firstDueFrom(monthly('2025-03-06'), '2026-12-05')).toBe('2026-12-06');
    expect(firstDueFrom(monthly('2025-03-06'), '2026-12-06')).toBe('2026-12-06');
    expect(firstDueFrom(monthly('2027-01-10'), '2026-12-05')).toBe('2027-01-10');
  });
  it('月均系数：月付 1、年付 1/12、每 2 月 1/2、周付 52/12', () => {
    expect(perMonthFactor({ unit: 'month', every: 1 })).toBe(1);
    expect(perMonthFactor({ unit: 'year', every: 1 })).toBeCloseTo(1 / 12);
    expect(perMonthFactor({ unit: 'month', every: 2 })).toBe(0.5);
    expect(perMonthFactor({ unit: 'week', every: 1 })).toBeCloseTo(52 / 12);
  });
  it('试用结束日之前的期按试用价，之后按正价', () => {
    const sub = { trialEnd: '2026-12-28', trialAmount: 0, amount: 1000 };
    expect(expectedFor(sub, '2026-11-28')).toEqual({ amount: 0, trial: true });
    expect(expectedFor(sub, '2026-12-28')).toEqual({ amount: 1000, trial: false });
    expect(expectedFor({ trialEnd: null, trialAmount: 0, amount: 1000 }, '2026-11-28')).toEqual({ amount: 1000, trial: false });
  });
});
