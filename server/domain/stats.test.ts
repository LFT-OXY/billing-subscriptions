import { describe, expect, it } from 'vitest';
import { balanceEffect, summarizeByCategory, summarizeByMonth, trendMonths, trendTotals, type StatItem } from './stats.ts';

const item = (o: Partial<StatItem> & Pick<StatItem, 'kind' | 'valueCNY'>): StatItem => ({
  isSubscription: false, topCategoryId: null, topCategory: '未分类', subCategoryId: null, subCategory: '', fxFallback: false, date: '2026-12-03', ...o,
});

describe('月度统计口径', () => {
  it('转账不算收支；退款冲减支出并冲减原支出分类；余额调整单列；订阅单列', () => {
    const [s] = summarizeByMonth([
      item({ kind: 'expense', valueCNY: 12900, topCategoryId: 'shop', topCategory: '购物' }),
      item({ kind: 'expense', valueCNY: 2500, isSubscription: true, topCategoryId: 'digital', topCategory: '数字订阅' }),
      item({ kind: 'refund', valueCNY: 12900, topCategoryId: 'shop', topCategory: '购物' }),
      item({ kind: 'transfer', valueCNY: 200000 }),
      item({ kind: 'income', valueCNY: 6600, topCategoryId: 'inc', topCategory: '收入' }),
      item({ kind: 'adjustment', valueCNY: -3950, fxFallback: true }),
    ], ['2026-12']);
    expect(s).toMatchObject({ month: '2026-12', expense: 2500, grossExpense: 15400, refund: 12900, income: 6600, adjustment: -3950, subscription: 2500, fxFallback: true });
    expect(s.byCategory).toEqual([
      { id: 'digital', name: '数字订阅', value: 2500 },
      { id: 'shop', name: '购物', value: 0 },
    ]);
  });
});

describe('按时间段汇总：按月序列', () => {
  const items = [
    item({ kind: 'expense', valueCNY: 1000, date: '2026-10-31' }),
    item({ kind: 'expense', valueCNY: 300, date: '2026-11-01', fxFallback: true }),
    item({ kind: 'refund', valueCNY: 100, date: '2026-11-20' }),
    item({ kind: 'income', valueCNY: 5000, date: '2026-11-10' }),
    item({ kind: 'transfer', valueCNY: 9999, date: '2026-11-10' }),
    item({ kind: 'expense', valueCNY: 777, date: '2026-09-30' }),
  ];
  it('每月各算各的，序列顺序与给定月份相同，区间外的条目不计', () => {
    const s = summarizeByMonth(items, ['2026-10', '2026-11', '2026-12']);
    expect(s.map((m) => [m.month, m.expense, m.grossExpense, m.refund, m.income])).toEqual([
      ['2026-10', 1000, 1000, 0, 0],
      ['2026-11', 200, 300, 100, 5000],
      ['2026-12', 0, 0, 0, 0],
    ]);
  });
  it('替代汇率只标在用到它的那个月', () => {
    expect(summarizeByMonth(items, ['2026-10', '2026-11']).map((m) => m.fxFallback)).toEqual([false, true]);
  });
  it('只有转账的月份收支都是 0，转账的替代汇率也不标', () => {
    const [m] = summarizeByMonth([item({ kind: 'transfer', valueCNY: 500, fxFallback: true })], ['2026-12']);
    expect(m).toMatchObject({ expense: 0, income: 0, adjustment: 0, fxFallback: false });
  });
});

describe('分类占比（两级）', () => {
  const food = { topCategoryId: 'food', topCategory: '餐饮' };
  const shop = { topCategoryId: 'shop', topCategory: '购物' };
  const items = [
    item({ kind: 'expense', valueCNY: 3000, ...food, subCategoryId: 'delivery', subCategory: '外卖' }),
    item({ kind: 'expense', valueCNY: 1000, ...food, subCategoryId: 'coffee', subCategory: '咖啡' }),
    item({ kind: 'expense', valueCNY: 500, ...food }),
    item({ kind: 'expense', valueCNY: 2000, ...shop, subCategoryId: 'online', subCategory: '网购' }),
    // 退款记到原支出的分类：网购退 800
    item({ kind: 'refund', valueCNY: 800, ...shop, subCategoryId: 'online', subCategory: '网购' }),
    item({ kind: 'expense', valueCNY: 700 }),
    item({ kind: 'income', valueCNY: 9000, topCategoryId: 'inc', topCategory: '收入', subCategoryId: 'salary', subCategory: '工资' }),
    item({ kind: 'income', valueCNY: 600 }),
    item({ kind: 'transfer', valueCNY: 50000, ...food }),
    item({ kind: 'adjustment', valueCNY: -300, ...food }),
  ];
  it('支出：大类按金额从高到低；退款冲减到原支出分类；无分类计入「未分类」；直接记在大类上的作为「（未细分）」', () => {
    const r = summarizeByCategory(items, 'expense');
    expect(r.categories).toEqual([
      { id: 'food', name: '餐饮', value: 4500, children: [
        { id: 'delivery', name: '外卖', value: 3000 },
        { id: 'coffee', name: '咖啡', value: 1000 },
        { id: null, name: '（未细分）', value: 500 },
      ] },
      { id: 'shop', name: '购物', value: 1200, children: [{ id: 'online', name: '网购', value: 1200 }] },
      { id: null, name: '未分类', value: 700, children: [] },
    ]);
  });
  it('支出合计等于同时段的支出（已扣退款），转账与余额调整不计', () => {
    const r = summarizeByCategory(items, 'expense');
    expect(r.total).toBe(6400);
    expect(r.total).toBe(summarizeByMonth(items, ['2026-12'])[0].expense);
  });
  it('收入：只算收入，合计等于同时段收入', () => {
    const r = summarizeByCategory(items, 'income');
    expect(r.categories).toEqual([
      { id: 'inc', name: '收入', value: 9000, children: [{ id: 'salary', name: '工资', value: 9000 }] },
      { id: null, name: '未分类', value: 600, children: [] },
    ]);
    expect(r.total).toBe(9600);
  });
  it('大类下没有二级分类的交易时不给子项；被退款冲到 0 的分类不列出', () => {
    const r = summarizeByCategory([
      item({ kind: 'expense', valueCNY: 400, ...food }),
      item({ kind: 'expense', valueCNY: 900, ...shop, subCategoryId: 'online', subCategory: '网购' }),
      item({ kind: 'refund', valueCNY: 900, ...shop, subCategoryId: 'online', subCategory: '网购' }),
    ], 'expense');
    expect(r.categories).toEqual([{ id: 'food', name: '餐饮', value: 400, children: [] }]);
    expect(r.total).toBe(400);
  });
  it('只退款、原支出在时段外时该分类为负数，排在最后，合计仍对得上', () => {
    const r = summarizeByCategory([
      item({ kind: 'expense', valueCNY: 400, ...food }),
      item({ kind: 'refund', valueCNY: 150, ...shop, subCategoryId: 'online', subCategory: '网购' }),
    ], 'expense');
    expect(r.categories.map((c) => [c.name, c.value])).toEqual([['餐饮', 400], ['购物', -150]]);
    expect(r.total).toBe(250);
  });
  it('替代汇率只看所选收支类型里的交易', () => {
    const fx = [item({ kind: 'expense', valueCNY: 100 }), item({ kind: 'income', valueCNY: 100, fxFallback: true })];
    expect(summarizeByCategory(fx, 'expense').fxFallback).toBe(false);
    expect(summarizeByCategory(fx, 'income').fxFallback).toBe(true);
  });
});

describe('趋势的合计与月均', () => {
  const series = summarizeByMonth([
    item({ kind: 'expense', valueCNY: 1000, date: '2026-10-05' }),
    item({ kind: 'income', valueCNY: 3000, date: '2026-10-06' }),
    item({ kind: 'expense', valueCNY: 2000, date: '2026-11-05' }),
    item({ kind: 'adjustment', valueCNY: -500, date: '2026-11-05' }),
    item({ kind: 'expense', valueCNY: 900, date: '2026-12-02' }),
  ], ['2026-10', '2026-11', '2026-12']);
  it('合计含未结束的当月；余额调整不计入支出、收入与结余', () => {
    expect(trendTotals(series, '2026-12', '2026-10')).toMatchObject({ expense: 3900, income: 3000, net: -900 });
  });
  it('月均支出不含未结束的当月', () => {
    expect(trendTotals(series, '2026-12', '2026-10')).toMatchObject({ avgExpense: 1500, fullMonths: 2 });
  });
  it('当月之后的月份同样不进月均；没有已结束的月份时月均为空', () => {
    expect(trendTotals(series, '2026-11', '2026-10')).toMatchObject({ avgExpense: 1000, fullMonths: 1 });
    expect(trendTotals(series, '2026-10', '2026-10')).toMatchObject({ avgExpense: null, fullMonths: 0 });
  });
  it('账本中途开始：月均只从首笔交易所在的月份算起', () => {
    // 范围 10–12 月，首笔交易在 11 月：已结束且已开始记账的只有 11 月
    expect(trendTotals(series, '2026-12', '2026-11')).toMatchObject({ avgExpense: 2000, fullMonths: 1 });
    // 首笔交易早于范围：范围内已结束的月份都算
    expect(trendTotals(series, '2026-12', '2025-03')).toMatchObject({ avgExpense: 1500, fullMonths: 2 });
  });
  it('没有任何交易时月均为空', () => {
    expect(trendTotals(series, '2026-12', null)).toMatchObject({ avgExpense: null, fullMonths: 0 });
  });
  it('月均四舍五入到分', () => {
    const s = summarizeByMonth([item({ kind: 'expense', valueCNY: 100, date: '2026-01-01' }), item({ kind: 'expense', valueCNY: 1, date: '2026-02-01' }), item({ kind: 'expense', valueCNY: 1, date: '2026-03-01' })], ['2026-01', '2026-02', '2026-03']);
    expect(trendTotals(s, '2026-12', '2026-01').avgExpense).toBe(34);
  });
});

describe('趋势的时间范围', () => {
  it('近 12 个月：含当月往前 12 个月，可跨年', () => {
    expect(trendMonths('12m', '2026-12-06')).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(trendMonths('12m', '2026-03-31')).toEqual(['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
  });
  it('自然年：1 月到 12 月', () => {
    expect(trendMonths(2025, '2026-12-06')).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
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
