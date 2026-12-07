import { diffDays } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { firstDueFrom } from './cycle.ts';
import type { PeriodFacts, PeriodStatusView, SubscriptionRule } from './types.ts';

/** 一期的显示状态：由存储状态与日期派生，不落库。扣费日已过、还没记账也没跳过的期为中性的「已到期」 */
export function periodStatus(
  p: PeriodFacts,
  sub: Pick<SubscriptionRule, 'startDate' | 'anchorDay' | 'cycle' | 'trialEnd' | 'remindDays'>,
  today: string,
): PeriodStatusView {
  if (p.state === 'trial') return { status: 'trial', label: t.period.trial, tone: 'neutral' };
  if (p.state === 'skipped') return { status: 'skipped', label: t.period.skipped, tone: 'neutral' };
  if (p.state === 'paid') return { status: 'paid', label: t.period.paid, tone: 'success' };
  const days = diffDays(p.due, today);
  const converts = !!sub.trialEnd && p.due === firstDueFrom(sub, sub.trialEnd);
  if (days > 0) {
    const label = days === 1 ? t.period.tomorrow : converts ? t.period.trialConvertsIn(days) : t.period.inDays(days);
    return { status: 'upcoming', label, tone: days <= sub.remindDays || converts ? 'accent' : 'neutral', daysUntil: days, convertsFromTrial: converts };
  }
  if (days === 0) return { status: 'due', label: t.period.today, tone: 'accent', daysUntil: 0 };
  return { status: 'expired', label: t.period.expired, tone: 'neutral' };
}
