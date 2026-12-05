import { describe, expect, it } from 'vitest';
import { balanceEffect, summarizeMonth } from './stats.ts';

describe('月度统计口径', () => {
  it('转账不算收支；退款冲减支出并冲减原支出分类；余额调整单列；订阅单列', () => {
    const s = summarizeMonth([
      { kind: 'expense', valueCNY: 12900, isSubscription: false, topCategory: '购物', fxFallback: false },
      { kind: 'expense', valueCNY: 2500, isSubscription: true, topCategory: '数字订阅', fxFallback: false },
      { kind: 'refund', valueCNY: 12900, isSubscription: false, topCategory: '购物', fxFallback: false },
      { kind: 'transfer', valueCNY: 200000, isSubscription: false, topCategory: '未分类', fxFallback: false },
      { kind: 'income', valueCNY: 6600, isSubscription: false, topCategory: '收入', fxFallback: false },
      { kind: 'adjustment', valueCNY: -3950, isSubscription: false, topCategory: '未分类', fxFallback: true },
    ]);
    expect(s).toMatchObject({ expense: 2500, grossExpense: 15400, refund: 12900, income: 6600, adjustment: -3950, subscription: 2500, fxFallback: true });
    expect(s.byCategory).toEqual([
      { name: '数字订阅', value: 2500 },
      { name: '购物', value: 0 },
    ]);
  });
});

describe('余额影响', () => {
  const base = { accountId: 'a', amount: 1000, toAccountId: null, toAmount: null };
  it('支出、转出减；收入、退款加；余额调整按正负；转入按到账金额', () => {
    expect(balanceEffect({ ...base, kind: 'expense' }, 'a')).toBe(-1000);
    expect(balanceEffect({ ...base, kind: 'income' }, 'a')).toBe(1000);
    expect(balanceEffect({ ...base, kind: 'refund' }, 'a')).toBe(1000);
    expect(balanceEffect({ ...base, kind: 'adjustment', amount: -50 }, 'a')).toBe(-50);
    const fx = { kind: 'transfer', accountId: 'a', amount: 100000, toAccountId: 'b', toAmount: 2100000 };
    expect(balanceEffect(fx, 'a')).toBe(-100000);
    expect(balanceEffect(fx, 'b')).toBe(2100000);
    expect(balanceEffect(fx, 'c')).toBe(0);
  });
});
