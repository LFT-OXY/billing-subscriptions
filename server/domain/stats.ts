import { addMonths, monthOf } from '../../shared/dates.ts';
import type { TxKind } from './types.ts';

export interface StatItem {
  kind: TxKind;
  valueCNY: number;
  isSubscription: boolean;
  /** 一级分类（退款取原支出的分类）；无分类为 null */
  topCategoryId: string | null;
  topCategory: string;
  fxFallback: boolean;
  /** 交易日期 'YYYY-MM-DD' */
  date: string;
}
export interface MonthSummary {
  month: string;
  expense: number;
  grossExpense: number;
  refund: number;
  income: number;
  adjustment: number;
  subscription: number;
  fxFallback: boolean;
  byCategory: { id: string | null; name: string; value: number }[];
}
// 口径：转账不算收支；退款冲减支出（冲减到原支出的分类）；余额调整单列
/** 按时间段汇总：按给定月份逐月输出，顺序与 months 相同；不在这些月份里的条目不计 */
export function summarizeByMonth(items: StatItem[], months: string[]): MonthSummary[] {
  const acc = new Map(months.map((m) => [m, { expense: 0, refund: 0, income: 0, adjustment: 0, subscription: 0, fxFallback: false, byCat: new Map<string | null, { name: string; value: number }>() }]));
  for (const it of items) {
    const a = acc.get(monthOf(it.date));
    if (!a || it.kind === 'transfer') continue;
    a.fxFallback = a.fxFallback || it.fxFallback;
    const addCat = (v: number) => {
      const c = a.byCat.get(it.topCategoryId) ?? { name: it.topCategory, value: 0 };
      c.value += v;
      a.byCat.set(it.topCategoryId, c);
    };
    if (it.kind === 'expense') {
      a.expense += it.valueCNY;
      if (it.isSubscription) a.subscription += it.valueCNY;
      addCat(it.valueCNY);
    } else if (it.kind === 'refund') {
      a.refund += it.valueCNY;
      addCat(-it.valueCNY);
    } else if (it.kind === 'income') a.income += it.valueCNY;
    else if (it.kind === 'adjustment') a.adjustment += it.valueCNY;
  }
  return months.map((month) => {
    const a = acc.get(month)!;
    return {
      month, expense: a.expense - a.refund, grossExpense: a.expense, refund: a.refund, income: a.income, adjustment: a.adjustment, subscription: a.subscription, fxFallback: a.fxFallback,
      byCategory: [...a.byCat].map(([id, c]) => ({ id, name: c.name, value: c.value })).sort((x, y) => y.value - x.value),
    };
  });
}
/**
 * 趋势合计：支出（已扣退款）、收入、结余含未结束的当月。
 * 月均支出只算已结束的月份（早于 currentMonth），并从首笔交易所在的月份（firstMonth）算起；没有交易时为空。
 */
export function trendTotals(series: Pick<MonthSummary, 'month' | 'expense' | 'income'>[], currentMonth: string, firstMonth: string | null) {
  const expense = series.reduce((n, m) => n + m.expense, 0);
  const income = series.reduce((n, m) => n + m.income, 0);
  const full = firstMonth == null ? [] : series.filter((m) => m.month < currentMonth && m.month >= firstMonth);
  const avgExpense = full.length ? Math.round(full.reduce((n, m) => n + m.expense, 0) / full.length) : null;
  return { expense, income, net: income - expense, avgExpense, fullMonths: full.length };
}
/** 趋势的月份：近 12 个月（含当月）或某个自然年的 1–12 月 */
export function trendMonths(range: '12m' | number, today: string): string[] {
  const end = range === '12m' ? monthOf(today) : `${range}-12`;
  return Array.from({ length: 12 }, (_, i) => addMonths(end, i - 11));
}
export function balanceEffect(
  tx: { kind: string; accountId: string; amount: number; toAccountId: string | null; toAmount: number | null },
  accountId: string,
): number {
  let b = 0;
  if (tx.accountId === accountId) b += tx.kind === 'expense' || tx.kind === 'transfer' ? -tx.amount : tx.amount;
  if (tx.kind === 'transfer' && tx.toAccountId === accountId) b += tx.toAmount ?? 0;
  return b;
}
