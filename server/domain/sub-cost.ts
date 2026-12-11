import { CURRENCIES, type Currency } from '../../shared/money.ts';
import { perMonthFactor } from './cycle.ts';
import type { Cycle } from './types.ts';

/** 订阅成本需要的订阅字段 */
export interface CostSub {
  id: string;
  name: string;
  icon: string;
  categoryName?: string;
  /** 订阅金额（转正价），原币最小单位 */
  amount: number;
  currency: Currency;
  cycle: Cycle;
  startDate: string;
  status: 'active' | 'no-renew' | 'cancelled';
  trialEnd: string | null;
  endsOn: string | null;
}
export interface SubCost extends CostSub {
  /** 折合人民币分；缺少汇率时为 null */
  monthlyCNY: number | null;
  yearlyCNY: number | null;
  /** 今天还在试用期（按转正价计） */
  trial: boolean;
  /** 外币折算用的汇率日期；人民币或缺汇率时为 null */
  fxDate: string | null;
  missingRate: boolean;
}
export type LatestRates = Partial<Record<Currency, { rate: number; rateDate: string } | null>>;

/**
 * 订阅成本：扣费中，以及不续费且到期日不早于今天的订阅，折合成每月、每年人民币。
 * 月 = 金额 ÷ 间隔；年付 = 金额 ÷（12 × 间隔）；周付 = 金额 × 52 ÷ 12 ÷ 间隔；日付 = 金额 × 365 ÷ 12 ÷ 间隔；年均 = 月均 × 12。
 * 外币按最新汇率折算；整数分，只在最终结果四舍五入一次。从未取到汇率的列出但不计入合计。
 * 按月均从高到低排，缺少汇率的排在最后；合计为各项已取整金额之和，与列表相加一致。
 */
export function subscriptionCosts(subs: CostSub[], rates: LatestRates, today: string) {
  const items: SubCost[] = subs
    .filter((s) => s.status === 'active' || (s.status === 'no-renew' && !!s.endsOn && s.endsOn >= today))
    .map((s) => {
      const fx = s.currency === 'CNY' ? null : rates[s.currency] ?? null;
      const base = { ...s, endsOn: s.status === 'no-renew' ? s.endsOn : null, trial: !!s.trialEnd && today < s.trialEnd };
      if (s.currency !== 'CNY' && !fx) return { ...base, monthlyCNY: null, yearlyCNY: null, fxDate: null, missingRate: true };
      // 未取整的人民币分：外币先换成主单位再乘汇率
      const cny = fx ? (s.amount / 10 ** CURRENCIES[s.currency].digits) * fx.rate * 100 : s.amount;
      const monthly = cny * perMonthFactor(s.cycle);
      return { ...base, monthlyCNY: Math.round(monthly), yearlyCNY: Math.round(monthly * 12), fxDate: fx?.rateDate ?? null, missingRate: false };
    })
    .sort((a, b) => (b.monthlyCNY ?? -1) - (a.monthlyCNY ?? -1));
  const counted = items.filter((x) => x.monthlyCNY != null);
  return {
    items,
    totals: { count: counted.length, monthlyCNY: counted.reduce((n, x) => n + x.monthlyCNY!, 0), yearlyCNY: counted.reduce((n, x) => n + x.yearlyCNY!, 0) },
  };
}
