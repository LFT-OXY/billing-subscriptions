import type { Currency } from '../../shared/money.ts';

export type TxKind = 'expense' | 'income' | 'refund';
export type TxSource = 'manual' | 'alipay' | 'wechat' | 'ai' | 'subscription-auto';
export type Platform = 'alipay' | 'wechat';
type CycleUnit = 'day' | 'week' | 'month' | 'year';
export interface Cycle {
  unit: CycleUnit;
  every: number;
}

/** 订阅里与周期计算、匹配有关的字段 */
export interface SubscriptionRule {
  startDate: string;
  anchorDay: number;
  cycle: Cycle;
  amount: number;
  currency: Currency;
  trialEnd: string | null;
  trialAmount: number;
  tolerancePct: number;
  earlyDays: number;
  lateDays: number;
  graceDays: number;
  remindDays: number;
  keywords: string[];
}

type PeriodState = 'scheduled' | 'paid' | 'skipped' | 'trial';
type MatchedBy = 'auto' | 'manual' | 'auto-post';
export interface PeriodFacts {
  due: string;
  state: PeriodState;
  matchedBy: MatchedBy | null;
}
type PeriodStatus = 'trial' | 'skipped' | 'changed' | 'matched' | 'upcoming' | 'due' | 'grace' | 'missed';
type Tone = 'neutral' | 'accent' | 'warning' | 'danger' | 'success';
export interface PeriodStatusView {
  status: PeriodStatus;
  label: string;
  tone: Tone;
  daysUntil?: number;
  daysLate?: number;
  convertsFromTrial?: boolean;
}

/** 草稿上的问题标记；「阻止确认的问题」由它们派生 */
export interface DraftFlags {
  unmappedPayMethod?: string;
  suspectedDuplicateOf?: string;
  duplicateResolved?: boolean;
  unknownMerchant?: string;
  refundCandidate?: string;
  refundUnlinked?: boolean;
  conflict?: { currentVersion?: number; deleted?: boolean };
  needsManual?: string;
}
export type DraftKind = 'transaction' | 'subscription' | 'modify' | 'delete';
type BlockerCode = 'unmappedPayMethod' | 'suspectedDuplicate' | 'unknownMerchant' | 'categoryInvalid' | 'conflict' | 'needsManual';
export interface Blocker {
  code: BlockerCode;
  message: string;
}

/** 解析器输出的「标准行」 */
export interface StandardRow {
  /** 行在文件里的序号（从 1 开始，含表头前的行） */
  line: number;
  time: string; // 'YYYY-MM-DD HH:MM:SS' 或 'YYYY-MM-DD HH:MM'
  direction: string; // 收/支 原文：支出、收入、不计收支、/ 等
  amount: number; // 最小单位，人民币
  counterparty: string;
  goods: string;
  payMethod: string;
  status: string;
  platformTxId: string;
  merchantOrderId: string;
  txType: string; // 微信「交易类型」、支付宝「交易分类」或网页版「类型」
  note: string;
  raw: Record<string, string>;
}

/** closed：交易关闭；nonConsumption：信用卡还款、充值提现、余额宝 / 零钱通转入转出、自己账户之间互转等不是消费的流水 */
export type RowSkip = 'closed' | 'nonConsumption';
export type RowClass =
  | { skip: RowSkip }
  | { kind: TxKind; needsManual?: string };
