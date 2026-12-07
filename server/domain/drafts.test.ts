import { describe, expect, it } from 'vitest';
import { blockers, isRefundOf, isSuspectedDuplicate } from './drafts.ts';

const codes = (d: Parameters<typeof blockers>[0]) => blockers(d).map((b) => b.code);

describe('阻止确认的问题', () => {
  it('没有问题的交易草稿没有阻止项', () => {
    expect(blockers({ kind: 'transaction', flags: {}, categoryId: 'food' })).toEqual([]);
  });
  it('付款方式未对应、疑似重复未处理、未知商户未选分类、提议冲突、需人工处理', () => {
    expect(codes({ kind: 'transaction', flags: { unmappedPayMethod: '花呗' }, categoryId: 'x' })).toEqual(['unmappedPayMethod']);
    expect(codes({ kind: 'transaction', flags: { unmappedCounterpart: '余额宝' }, categoryId: 'x' })).toEqual(['unmappedPayMethod']);
    expect(codes({ kind: 'transaction', flags: { suspectedDuplicateOf: 't1' }, categoryId: 'x' })).toEqual(['suspectedDuplicate']);
    expect(codes({ kind: 'transaction', flags: { unknownMerchant: '叮咚买菜' }, categoryId: null })).toEqual(['unknownMerchant']);
    expect(codes({ kind: 'modify', flags: { conflict: { currentVersion: 2 } }, categoryId: null })).toEqual(['conflict']);
    expect(codes({ kind: 'transaction', flags: { needsManual: '等待对方确认' }, categoryId: 'x' })).toEqual(['needsManual']);
  });
  it('处理后不再阻止：选了「两条都保留」、未知商户选了分类', () => {
    expect(codes({ kind: 'transaction', flags: { suspectedDuplicateOf: 't1', duplicateResolved: true }, categoryId: 'x' })).toEqual([]);
    expect(codes({ kind: 'transaction', flags: { unknownMerchant: '叮咚买菜' }, categoryId: 'food' })).toEqual([]);
  });
  it('提示文字与原型一致', () => {
    expect(blockers({ kind: 'transaction', flags: { suspectedDuplicateOf: 't1' }, categoryId: 'x' })[0].message).toBe('疑似重复：先选「两条都保留」或「丢弃这条」');
    expect(blockers({ kind: 'transaction', flags: { unmappedPayMethod: '花呗' }, categoryId: 'x' })[0].message).toBe('付款方式「花呗」还没对应到来源');
  });
});

describe('疑似重复', () => {
  const draft = { kind: 'expense', date: '2026-12-04', amount: 400, merchantId: 'm-metro' };
  it('同日同金额、对方是手动记录 → 疑似重复', () => {
    expect(isSuspectedDuplicate(draft, { kind: 'expense', date: '2026-12-04', amount: 400, merchantId: null, source: 'manual' })).toBe(true);
  });
  it('同日同金额同商户（导入来源）→ 疑似重复', () => {
    expect(isSuspectedDuplicate(draft, { kind: 'expense', date: '2026-12-04', amount: 400, merchantId: 'm-metro', source: 'alipay' })).toBe(true);
  });
  it('金额或日期不同、或不同商户的导入记录 → 不算', () => {
    expect(isSuspectedDuplicate(draft, { kind: 'expense', date: '2026-12-04', amount: 300, merchantId: 'm-metro', source: 'manual' })).toBe(false);
    expect(isSuspectedDuplicate(draft, { kind: 'expense', date: '2026-12-03', amount: 400, merchantId: 'm-metro', source: 'manual' })).toBe(false);
    expect(isSuspectedDuplicate(draft, { kind: 'expense', date: '2026-12-04', amount: 400, merchantId: 'm-x', source: 'wechat' })).toBe(false);
    expect(isSuspectedDuplicate({ ...draft, kind: 'income' }, { kind: 'expense', date: '2026-12-04', amount: 400, merchantId: 'm-metro', source: 'manual' })).toBe(false);
  });
});

describe('退款关联原支出', () => {
  const orig = { kind: 'expense', platform: 'alipay', platformTxId: '2026120122001100001' };
  it('退款单号以原单号开头', () => {
    expect(isRefundOf({ platform: 'alipay', platformTxId: '2026120122001100001_R1' }, orig)).toBe(true);
  });
  it('明确给出原单号', () => {
    expect(isRefundOf({ platform: 'alipay', platformTxId: 'X9', refundOfPlatformTxId: '2026120122001100001' }, orig)).toBe(true);
  });
  it('不同平台或不相关单号不关联', () => {
    expect(isRefundOf({ platform: 'wechat', platformTxId: '2026120122001100001_R1' }, orig)).toBe(false);
    expect(isRefundOf({ platform: 'alipay', platformTxId: '99999' }, orig)).toBe(false);
    expect(isRefundOf({ platform: 'alipay', platformTxId: '2026120122001100001_R1' }, { ...orig, kind: 'income' })).toBe(false);
  });
});
