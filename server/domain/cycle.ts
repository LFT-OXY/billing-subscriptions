import { addDays, addMonthsAnchored } from '../../shared/dates.ts';
import type { Cycle, SubscriptionRule } from './types.ts';

type CycleSub = Pick<SubscriptionRule, 'cycle' | 'anchorDay'>;

export function nextDue(sub: CycleSub, due: string): string {
  const { unit, every } = sub.cycle;
  if (unit === 'day') return addDays(due, every);
  if (unit === 'week') return addDays(due, 7 * every);
  if (unit === 'month') return addMonthsAnchored(due, every, sub.anchorDay);
  return addMonthsAnchored(due, 12 * every, sub.anchorDay);
}
export function firstDueFrom(sub: CycleSub & { startDate: string }, from: string): string {
  let due = sub.startDate;
  while (due < from) due = nextDue(sub, due);
  return due;
}
/** [from, to] 区间内的所有扣费日 */
export function duesBetween(sub: CycleSub & { startDate: string }, from: string, to: string): string[] {
  const out: string[] = [];
  for (let due = firstDueFrom(sub, from); due <= to; due = nextDue(sub, due)) out.push(due);
  return out;
}
export function perMonthFactor(cycle: Cycle): number {
  const e = cycle.every;
  return { day: 365 / 12 / e, week: 52 / 12 / e, month: 1 / e, year: 1 / 12 / e }[cycle.unit];
}
export function expectedFor(sub: Pick<SubscriptionRule, 'trialEnd' | 'trialAmount' | 'amount'>, due: string) {
  const trial = !!sub.trialEnd && due < sub.trialEnd;
  return { amount: trial ? sub.trialAmount : sub.amount, trial };
}
