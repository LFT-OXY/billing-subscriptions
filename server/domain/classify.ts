import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { Platform, RowClass, StandardRow } from './types.ts';

// 已知的交易状态；不在表里的状态只让该行标「需人工处理」
const KNOWN_STATUS: Record<Platform, string[]> = {
  alipay: ['交易成功', '支付成功', '等待确认收货', '还款成功', '充值成功', '提现成功', '转账成功', '交易完成', '付款成功', '退款成功', '退税成功', '已全额退款', '交易关闭', '已收款', '收款成功'],
  wechat: ['交易成功', '支付成功', '已支付', '已转账', '对方已收钱', '朋友已收钱', '已存入零钱', '已收钱', '提现已到账', '已到账', '充值完成', '充值成功', '还款成功', '已全额退款', '已退款', '对方已退还', '已关闭', '交易关闭'],
};
// 不计收支的行里，这些词对应非消费流水：信用卡还款、充值提现、余额宝 / 零钱通转入转出、理财买入赎回、自己账户之间互转
const NON_CONSUMPTION_WORDS = /余额宝|零钱通|转入|转出|充值|提现|还款|转账|买入|赎回/;

export function classifyRow(platform: Platform, row: Pick<StandardRow, 'status' | 'direction' | 'goods' | 'txType' | 'counterparty'>): RowClass {
  const status = row.status.trim();
  if (/交易关闭|已关闭/.test(status)) return { skip: 'closed' };
  const dir = row.direction.trim();
  const known = KNOWN_STATUS[platform].some((s) => status.startsWith(s));
  const text = `${row.txType} ${row.goods}`;
  const cls = kindOf(dir, status, text, row.txType);
  if ('skip' in cls || cls.needsManual !== undefined || known) return cls;
  // 除「交易关闭」外，状态不在已知表里（含为空）一律标需人工处理；空状态用非空文字，确保阻止确认
  return { ...cls, needsManual: status || t.blocker.emptyStatus };
}

function kindOf(dir: string, status: string, text: string, txType: string): Exclude<RowClass, { skip: 'closed' }> {
  if ((/退款|退税/.test(status) || /退款/.test(txType)) && dir !== '支出') return { kind: 'refund' };
  if (dir === '支出') return { kind: 'expense' };
  if (dir === '收入') return { kind: 'income' };
  // 不计收支（支付宝）或「/」（微信）：收益发放算收入，非消费流水跳过
  if (/收益发放/.test(text)) return { kind: 'income' };
  if (NON_CONSUMPTION_WORDS.test(text)) return { skip: 'nonConsumption' };
  // 认不出类型：按支出进草稿箱，无论状态是否已知都需人工处理（由用户改类型或丢弃）
  return { kind: 'expense', needsManual: status || dir || t.blocker.emptyStatus };
}
