import { addDays, diffDays } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { firstDueFrom } from './cycle.ts';
import type { PeriodFacts, PeriodStatusView, SubscriptionRule } from './types.ts';

export interface PriceChangeFact {
  from: number;
  to: number;
}
// 判定顺序来自原型逻辑模块，原样保留
export function periodStatus(
  p: PeriodFacts,
  sub: Pick<SubscriptionRule, 'startDate' | 'anchorDay' | 'cycle' | 'trialEnd' | 'graceDays' | 'remindDays'>,
  today: string,
  priceChange: PriceChangeFact | null,
): PeriodStatusView {
  if (p.state === 'trial') return { status: 'trial', label: t.period.trial, tone: 'neutral' };
  if (p.state === 'skipped') return { status: 'skipped', label: t.period.skipped, tone: 'neutral' };
  if (p.state === 'paid') {
    if (priceChange) return { status: 'changed', label: t.period.changed(priceChange.from, priceChange.to), tone: 'warning' };
    const label = p.matchedBy === 'auto-post' ? t.period.autoPosted : p.matchedBy === 'manual' ? t.period.manual : t.period.matched;
    return { status: 'matched', label, tone: 'success' };
  }
  const days = diffDays(p.due, today);
  const converts = !!sub.trialEnd && p.due === firstDueFrom(sub, sub.trialEnd);
  if (days > 0) {
    const label = days === 1 ? t.period.tomorrow : converts ? t.period.trialConvertsIn(days) : t.period.inDays(days);
    return { status: 'upcoming', label, tone: days <= sub.remindDays || converts ? 'accent' : 'neutral', daysUntil: days, convertsFromTrial: converts };
  }
  if (days === 0) return { status: 'due', label: t.period.today, tone: 'accent', daysUntil: 0 };
  const late = -days;
  if (late <= sub.graceDays) return { status: 'grace', label: t.period.grace(late), tone: 'warning', daysLate: late };
  return { status: 'missed', label: t.period.missed(late), tone: 'danger', daysLate: late };
}
export function exceedsTolerance(expectedCNY: number, actualCNY: number, tolerancePct: number): boolean {
  if (!expectedCNY) return false;
  return (Math.abs(actualCNY - expectedCNY) / expectedCNY) * 100 > tolerancePct;
}
export function matchWindow(due: string, sub: Pick<SubscriptionRule, 'earlyDays' | 'graceDays' | 'lateDays'>) {
  return { from: addDays(due, -sub.earlyDays), to: addDays(due, sub.graceDays + sub.lateDays) };
}
export function keywordHit(keywords: string[], text: string): boolean {
  const s = text.toLowerCase();
  return keywords.some((k) => k.trim() && s.includes(k.trim().toLowerCase()));
}
export interface MatchCandidate {
  kind: string;
  accountId: string;
  date: string;
  merchantName: string;
  note: string | null;
}
/** 一笔交易能否对上某期扣费：支出、同一扣款账户、在匹配窗口内、命中订阅关键词 */
export function fitsPeriod(
  tx: MatchCandidate,
  due: string,
  sub: Pick<SubscriptionRule, 'earlyDays' | 'graceDays' | 'lateDays' | 'keywords'> & { accountId: string },
): boolean {
  const w = matchWindow(due, sub);
  return tx.kind === 'expense' && tx.accountId === sub.accountId && tx.date >= w.from && tx.date <= w.to && keywordHit(sub.keywords, `${tx.merchantName} ${tx.note ?? ''}`);
}
