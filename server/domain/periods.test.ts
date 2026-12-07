import { describe, expect, it } from 'vitest';
import { periodStatus } from './periods.ts';
import type { PeriodFacts } from './types.ts';

const sub = { startDate: '2025-03-06', anchorDay: 6, cycle: { unit: 'month' as const, every: 1 }, trialEnd: null, remindDays: 3 };
const p = (due: string, state: PeriodFacts['state'] = 'scheduled'): PeriodFacts => ({ due, state });

describe('一期的派生状态：只有未到期、今天扣费、已记账、已跳过、试用中、已到期', () => {
  it('试用中、已跳过、已记账', () => {
    expect(periodStatus(p('2026-11-28', 'trial'), sub, '2026-12-05')).toMatchObject({ status: 'trial', label: '试用中', tone: 'warning' });
    expect(periodStatus(p('2026-12-06', 'skipped'), sub, '2026-12-20')).toMatchObject({ status: 'skipped', label: '已跳过', tone: 'neutral' });
    expect(periodStatus(p('2026-12-01', 'paid'), sub, '2026-12-05')).toMatchObject({ status: 'paid', label: '已记账', tone: 'success' });
  });
  it('未到期：明天扣费、N 天后（提醒天数内高亮）、试用结束那期', () => {
    expect(periodStatus(p('2026-12-06'), sub, '2026-12-05')).toMatchObject({ status: 'upcoming', label: '明天扣费', tone: 'accent', daysUntil: 1 });
    expect(periodStatus(p('2026-12-08'), sub, '2026-12-05')).toMatchObject({ status: 'upcoming', label: '3 天后', tone: 'accent', daysUntil: 3 });
    expect(periodStatus(p('2026-12-09'), sub, '2026-12-05')).toMatchObject({ label: '4 天后', tone: 'neutral' });
    const trialSub = { ...sub, startDate: '2026-11-28', anchorDay: 28, trialEnd: '2026-12-28' };
    expect(periodStatus(p('2026-12-28'), trialSub, '2026-12-05')).toMatchObject({ label: '23 天后试用结束', tone: 'warning', endsTrial: true });
    // 试用状态一律用 --warn，与统计页「试用中 · 按正价」、试用结束提醒一致；提醒天数内也不变蓝
    expect(periodStatus(p('2026-12-28'), trialSub, '2026-12-26')).toMatchObject({ label: '2 天后试用结束', tone: 'warning' });
  });
  it('今天扣费；过了扣费日还没记账显示中性的「已到期」，不再有宽限期与可能漏扣', () => {
    expect(periodStatus(p('2026-12-05'), sub, '2026-12-05')).toMatchObject({ status: 'due', label: '今天扣费', tone: 'accent', daysUntil: 0 });
    expect(periodStatus(p('2026-12-03'), sub, '2026-12-05')).toMatchObject({ status: 'expired', label: '已到期', tone: 'neutral' });
    expect(periodStatus(p('2026-10-03'), sub, '2026-12-05')).toMatchObject({ status: 'expired', label: '已到期', tone: 'neutral' });
  });
});
