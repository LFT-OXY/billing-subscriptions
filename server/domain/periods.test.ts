import { describe, expect, it } from 'vitest';
import { exceedsTolerance, fitsPeriod, keywordHit, matchWindow, periodStatus } from './periods.ts';
import type { PeriodFacts } from './types.ts';

const sub = { startDate: '2025-03-06', anchorDay: 6, cycle: { unit: 'month' as const, every: 1 }, trialEnd: null, graceDays: 3, remindDays: 1 };
const p = (due: string, state: PeriodFacts['state'] = 'scheduled', matchedBy: PeriodFacts['matchedBy'] = null): PeriodFacts => ({ due, state, matchedBy });

describe('一期扣费的派生状态（按原型判定顺序）', () => {
  it('试用中、已跳过', () => {
    expect(periodStatus(p('2026-11-28', 'trial'), sub, '2026-12-05', null)).toMatchObject({ status: 'trial', label: '试用中' });
    expect(periodStatus(p('2026-12-06', 'skipped'), sub, '2026-12-20', null)).toMatchObject({ status: 'skipped', label: '已跳过' });
  });
  it('已付：金额变化优先，其次按匹配方式', () => {
    expect(periodStatus(p('2026-12-02', 'paid', 'auto'), sub, '2026-12-05', { from: 1500, to: 2500 })).toMatchObject({ status: 'changed', label: '金额变化 ¥15.00 → ¥25.00', tone: 'warning' });
    expect(periodStatus(p('2026-12-01', 'paid', 'auto'), sub, '2026-12-05', null)).toMatchObject({ status: 'matched', label: '已对上', tone: 'success' });
    expect(periodStatus(p('2026-12-18', 'paid', 'auto-post'), sub, '2026-12-20', null)).toMatchObject({ label: '已自动记账' });
    expect(periodStatus(p('2026-12-18', 'paid', 'manual'), sub, '2026-12-20', null)).toMatchObject({ label: '已手动关联' });
  });
  it('未到期：明天扣费、N 天后、试用转正那期', () => {
    expect(periodStatus(p('2026-12-06'), sub, '2026-12-05', null)).toMatchObject({ status: 'upcoming', label: '明天扣费', tone: 'accent', daysUntil: 1 });
    expect(periodStatus(p('2026-12-08'), sub, '2026-12-05', null)).toMatchObject({ label: '3 天后', tone: 'neutral' });
    const trialSub = { ...sub, startDate: '2026-11-28', anchorDay: 28, trialEnd: '2026-12-28' };
    expect(periodStatus(p('2026-12-28'), trialSub, '2026-12-05', null)).toMatchObject({ label: '23 天后试用转正', convertsFromTrial: true });
  });
  it('今天扣费；过了扣费日：宽限期内与可能漏扣', () => {
    expect(periodStatus(p('2026-12-05'), sub, '2026-12-05', null)).toMatchObject({ status: 'due', label: '今天扣费' });
    expect(periodStatus(p('2026-12-03'), sub, '2026-12-05', null)).toMatchObject({ status: 'grace', label: '宽限期中，已过 2 天', tone: 'warning' });
    expect(periodStatus(p('2026-12-03'), sub, '2026-12-06', null)).toMatchObject({ status: 'grace', label: '宽限期中，已过 3 天' });
    expect(periodStatus(p('2026-12-03'), sub, '2026-12-07', null)).toMatchObject({ status: 'missed', label: '可能漏扣，已过 4 天', tone: 'danger', daysLate: 4 });
  });
});

describe('自动匹配参数', () => {
  it('金额误差默认 7.5%：超出才算金额变化', () => {
    expect(exceedsTolerance(1500, 1600, 7.5)).toBe(false);
    expect(exceedsTolerance(1500, 2500, 7.5)).toBe(true);
    expect(exceedsTolerance(2000, 1800, 7.5)).toBe(true);
    expect(exceedsTolerance(0, 100, 7.5)).toBe(false);
  });
  it('日期窗口：可提前 earlyDays，延后 宽限 + lateDays', () => {
    expect(matchWindow('2026-11-26', { earlyDays: 2, graceDays: 3, lateDays: 7 })).toEqual({ from: '2026-11-24', to: '2026-12-06' });
  });
  it('关键词不区分大小写，按包含匹配', () => {
    expect(keywordHit(['icloud'], 'iCloud+ 200GB 扣费')).toBe(true);
    expect(keywordHit(['哔哩哔哩', 'bilibili'], 'Bilibili 大会员')).toBe(true);
    expect(keywordHit(['腾讯视频'], '美团外卖')).toBe(false);
  });
});

describe('一笔交易能否对上某期扣费', () => {
  // 窗口：11-24 ~ 12-06（提前 2 天，延后宽限 3 + 7 天）
  const s = { accountId: 'acc-1', earlyDays: 2, graceDays: 3, lateDays: 7, keywords: ['icloud'] };
  const tx = { kind: 'expense', accountId: 'acc-1', date: '2026-11-27', merchantName: 'Apple', note: 'iCloud+ 200GB' };
  it('条件全满足时匹配，窗口两端都算在内', () => {
    expect(fitsPeriod(tx, '2026-11-26', s)).toBe(true);
    expect(fitsPeriod({ ...tx, date: '2026-11-24' }, '2026-11-26', s)).toBe(true);
    expect(fitsPeriod({ ...tx, date: '2026-12-06' }, '2026-11-26', s)).toBe(true);
  });
  it('不是支出不匹配', () => {
    expect(fitsPeriod({ ...tx, kind: 'income' }, '2026-11-26', s)).toBe(false);
  });
  it('账户不同不匹配', () => {
    expect(fitsPeriod({ ...tx, accountId: 'acc-2' }, '2026-11-26', s)).toBe(false);
  });
  it('日期在窗口外不匹配', () => {
    expect(fitsPeriod({ ...tx, date: '2026-11-23' }, '2026-11-26', s)).toBe(false);
    expect(fitsPeriod({ ...tx, date: '2026-12-07' }, '2026-11-26', s)).toBe(false);
  });
  it('关键词不命中不匹配；商户名或备注任一命中都算', () => {
    expect(fitsPeriod({ ...tx, merchantName: '美团', note: null }, '2026-11-26', s)).toBe(false);
    expect(fitsPeriod({ ...tx, merchantName: 'ICLOUD', note: null }, '2026-11-26', s)).toBe(true);
  });
});
