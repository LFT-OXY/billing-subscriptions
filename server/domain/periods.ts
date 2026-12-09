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
  if (p.state === 'trial') return { status: 'trial', label: t.period.trial, tone: 'warning' };
  if (p.state === 'skipped') return { status: 'skipped', label: t.period.skipped, tone: 'neutral' };
  if (p.state === 'paid') return { status: 'paid', label: t.period.paid, tone: 'success' };
  const days = diffDays(p.due, today);
  const endsTrial = !!sub.trialEnd && p.due === firstDueFrom(sub, sub.trialEnd);
  if (days > 0) {
    const label = days === 1 ? t.period.tomorrow : endsTrial ? t.period.trialEndsIn(days) : t.period.inDays(days);
    return { status: 'upcoming', label, tone: endsTrial ? 'warning' : days <= sub.remindDays ? 'accent' : 'neutral', daysUntil: days, endsTrial };
  }
  if (days === 0) return { status: 'due', label: t.period.today, tone: 'accent', daysUntil: 0 };
  return { status: 'expired', label: t.period.expired, tone: 'neutral' };
}
/** 可以标记已支付：还没记账、没跳过的期，且已进入提醒范围（扣费日前 remindDays 天起，含已到期） */
export function canMarkPaid(p: PeriodFacts, remindDays: number, today: string): boolean {
  return p.state === 'scheduled' && diffDays(p.due, today) <= remindDays;
}
