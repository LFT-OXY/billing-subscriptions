import type { TxKind } from './types.ts';

export interface StatItem {
  kind: TxKind;
  valueCNY: number;
  isSubscription: boolean;
  topCategory: string;
  fxFallback: boolean;
}
export interface MonthSummary {
  expense: number;
  grossExpense: number;
  refund: number;
  income: number;
  adjustment: number;
  subscription: number;
  fxFallback: boolean;
  byCategory: { name: string; value: number }[];
}
// 口径：转账不算收支；退款冲减支出（冲减到原支出的分类）；余额调整单列
export function summarizeMonth(items: StatItem[]): MonthSummary {
  let expense = 0, refund = 0, income = 0, adjustment = 0, subscription = 0, fxFallback = false;
  const byCat = new Map<string, number>();
  const add = (k: string, v: number) => byCat.set(k, (byCat.get(k) ?? 0) + v);
  for (const it of items) {
    if (it.kind === 'transfer') continue;
    fxFallback = fxFallback || it.fxFallback;
    if (it.kind === 'expense') {
      expense += it.valueCNY;
      if (it.isSubscription) subscription += it.valueCNY;
      add(it.topCategory, it.valueCNY);
    } else if (it.kind === 'refund') {
      refund += it.valueCNY;
      add(it.topCategory, -it.valueCNY);
    } else if (it.kind === 'income') income += it.valueCNY;
    else if (it.kind === 'adjustment') adjustment += it.valueCNY;
  }
  return {
    expense: expense - refund, grossExpense: expense, refund, income, adjustment, subscription, fxFallback,
    byCategory: [...byCat].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
  };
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
