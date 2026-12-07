import { describe, expect, it } from 'vitest';
import { classifyRow } from './classify.ts';

const row = (o: Partial<{ status: string; direction: string; goods: string; txType: string; counterparty: string }>) => ({ status: '交易成功', direction: '支出', goods: '', txType: '', counterparty: '', ...o });

describe('导入行分类', () => {
  it('「交易关闭」一律跳过，包括「支出 + 交易关闭」', () => {
    expect(classifyRow('alipay', row({ status: '交易关闭' }))).toEqual({ skip: 'closed' });
    expect(classifyRow('alipay', row({ status: '交易关闭', direction: '收入' }))).toEqual({ skip: 'closed' });
  });
  it('普通支出、收入', () => {
    expect(classifyRow('alipay', row({}))).toEqual({ kind: 'expense' });
    expect(classifyRow('wechat', row({ status: '支付成功' }))).toEqual({ kind: 'expense' });
    expect(classifyRow('wechat', row({ status: '已存入零钱', direction: '收入', txType: '微信红包' }))).toEqual({ kind: 'income' });
  });
  it('状态含「退款」的收入行是退款；被退过款的原支出仍是支出', () => {
    expect(classifyRow('alipay', row({ status: '退款成功', direction: '收入' }))).toEqual({ kind: 'refund' });
    expect(classifyRow('alipay', row({ status: '退款成功', direction: '不计收支' }))).toEqual({ kind: 'refund' });
    expect(classifyRow('wechat', row({ status: '已全额退款', direction: '收入', txType: '美团-退款' }))).toEqual({ kind: 'refund' });
    expect(classifyRow('wechat', row({ status: '已全额退款', direction: '支出', txType: '商户消费' }))).toEqual({ kind: 'expense' });
  });
  it('信用卡还款、充值提现、余额宝 / 零钱通转入转出、自己账户之间互转：跳过，计为非消费流水', () => {
    const skip = { skip: 'nonConsumption' };
    expect(classifyRow('alipay', row({ direction: '不计收支', goods: '余额宝-单次转入' }))).toEqual(skip);
    expect(classifyRow('alipay', row({ direction: '不计收支', goods: '余额宝-转出到余额' }))).toEqual(skip);
    expect(classifyRow('alipay', row({ direction: '不计收支', status: '还款成功', goods: '信用卡还款' }))).toEqual(skip);
    expect(classifyRow('alipay', row({ direction: '不计收支', status: '充值成功', goods: '账户充值' }))).toEqual(skip);
    expect(classifyRow('alipay', row({ direction: '不计收支', status: '提现成功', goods: '余额提现' }))).toEqual(skip);
    expect(classifyRow('alipay', row({ direction: '不计收支', status: '转账成功', goods: '转账到银行卡' }))).toEqual(skip);
    expect(classifyRow('wechat', row({ direction: '/', status: '支付成功', txType: '零钱通转入' }))).toEqual(skip);
    expect(classifyRow('wechat', row({ direction: '/', status: '支付成功', txType: '信用卡还款' }))).toEqual(skip);
    expect(classifyRow('wechat', row({ direction: '/', status: '提现已到账', txType: '零钱提现' }))).toEqual(skip);
    expect(classifyRow('wechat', row({ direction: '/', status: '充值完成', txType: '零钱充值' }))).toEqual(skip);
  });
  it('非消费流水状态未知或为空也直接跳过，不进草稿箱', () => {
    expect(classifyRow('wechat', row({ status: '', direction: '/', txType: '零钱通转入' }))).toEqual({ skip: 'nonConsumption' });
    expect(classifyRow('alipay', row({ status: '神秘状态', direction: '不计收支', goods: '余额宝-单次转入' }))).toEqual({ skip: 'nonConsumption' });
  });
  it('转给他人的钱（收/支为支出）仍是支出，照常进草稿箱', () => {
    expect(classifyRow('wechat', row({ direction: '支出', status: '对方已收钱', txType: '转账', counterparty: '房东' }))).toEqual({ kind: 'expense' });
    expect(classifyRow('alipay', row({ direction: '支出', status: '交易成功', goods: '转账', counterparty: '房东' }))).toEqual({ kind: 'expense' });
  });
  it('未知交易状态：只标「需人工处理」，不让整份失败', () => {
    expect(classifyRow('alipay', row({ status: '等待对方发货中' }))).toEqual({ kind: 'expense', needsManual: '等待对方发货中' });
    // 认不出类型的不计收支行：按支出进草稿箱并标需人工处理，由用户改类型或丢弃
    expect(classifyRow('alipay', row({ direction: '不计收支', goods: '神秘交易' }))).toEqual({ kind: 'expense', needsManual: '交易成功' });
  });
  it('状态为「退款中」的退款行标「需人工处理」，仍识别为退款', () => {
    expect(classifyRow('alipay', row({ status: '退款中', direction: '收入' }))).toEqual({ kind: 'refund', needsManual: '退款中' });
    expect(classifyRow('wechat', row({ status: '退款处理中', direction: '收入', txType: '美团-退款' }))).toEqual({ kind: 'refund', needsManual: '退款处理中' });
  });
  it('收益发放行状态未知时标「需人工处理」，已知状态时照常是收入', () => {
    expect(classifyRow('alipay', row({ status: '神秘状态', direction: '不计收支', goods: '余额宝-2026.12.05-收益发放' }))).toEqual({ kind: 'income', needsManual: '神秘状态' });
    expect(classifyRow('alipay', row({ status: '交易成功', direction: '不计收支', goods: '余额宝-2026.12.05-收益发放' }))).toEqual({ kind: 'income' });
  });
  it('状态为空也算未知，「需人工处理」的提示文字不为空', () => {
    for (const r of [row({ status: '' }), row({ status: '  ', direction: '收入' }), row({ status: '', direction: '收入', txType: '退款' })]) {
      const cls = classifyRow('wechat', r);
      expect(cls).toHaveProperty('needsManual');
      expect((cls as { needsManual?: string }).needsManual?.trim()).toBeTruthy();
    }
  });
});
