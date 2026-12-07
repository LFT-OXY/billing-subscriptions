import type { Currency } from './i18n';

export type Tone = 'neutral' | 'accent' | 'warning' | 'danger' | 'success';
export interface Me {
  user: { id: string; username: string; role: 'admin' | 'user'; totpEnabled: boolean; onboarded: boolean };
  settings: { timezone: string; theme: 'light' | 'dark' | 'system'; reduceMotion: boolean };
  insecure: boolean;
  today: string;
  unreadReminders: number;
}
export interface Account {
  id: string; name: string; type: 'cash' | 'debit' | 'credit' | 'credit_line' | 'platform'; currency: Currency; openingBalance: number; openingDate: string;
  last4: string | null; repaymentDay: number | null; noBillImport: boolean; archived: boolean; balance: number; balanceCNY: number; typeLabel: string; version: number; lastCalibratedOn: string | null;
}
export interface PeriodView {
  id: string; subscriptionId: string; name: string; icon: string; due: string; expected: number; currency: Currency; expectedCNY: number; fxFallback: boolean; accountName: string;
  state: 'scheduled' | 'paid' | 'skipped' | 'trial'; matchedTxId: string | null; actual: number | null; matchedBy: 'auto' | 'manual' | 'auto-post' | null;
  status: 'trial' | 'skipped' | 'changed' | 'matched' | 'upcoming' | 'due' | 'grace' | 'missed'; label: string; tone: Tone; daysUntil?: number; daysLate?: number; convertsFromTrial?: boolean;
  priceChange: { id: string; fromAmount: number; toAmount: number; applied: boolean } | null;
}
export interface Subscription {
  id: string; name: string; icon: string; amount: number; currency: Currency; accountId: string; accountName: string; cycle: { unit: 'day' | 'week' | 'month' | 'year'; every: number };
  startDate: string; trialEnd: string | null; trialAmount: number; status: 'active' | 'no-renew' | 'cancelled'; endsOn: string | null; keywords: string[]; categoryId: string | null;
  tolerancePct: number; earlyDays: number; lateDays: number; graceDays: number; remindDays: number; note: string; version: number;
  cycleLabel: string; priceLabel: string; monthlyCNY: number; yearlyCNY: number; next: PeriodView | null; statusLabel: string;
}
export interface SubscriptionDetail extends Subscription {
  periods: PeriodView[];
  priceChanges: { id: string; fromAmount: number; toAmount: number; onDate: string; applied: boolean; kind: 'detected' | 'manual' }[];
  attachments: Attachment[];
}
export interface Tx {
  id: string; kind: 'expense' | 'income' | 'transfer' | 'refund' | 'adjustment'; date: string; time: string | null; amount: number; currency: Currency; accountId: string;
  toAccountId: string | null; toAmount: number | null; toCurrency: Currency | null; originalAmount: number | null; originalCurrency: Currency | null; merchantId: string | null; merchantName: string;
  categoryId: string | null; note: string; source: string; platform: string | null; platformTxId: string | null; merchantOrderId: string | null; counterparty: string | null; payMethodRaw: string | null;
  statusRaw: string | null; version: number; kindLabel: string; sourceLabel: string; accountName: string; toAccountName: string | null; categoryLabel: string; amountCNY: number; fxFallback: boolean;
  subscriptionName: string | null; subscriptionId: string | null; refundOfTx: { id: string; date: string; merchantName: string; amount: number } | null;
  /** 关联了原支出的退款：按原支出的分类归集（统计与按分类筛选），值为原支出的分类路径 */
  refundCategoryLabel: string | null;
}
interface Blocker { code: string; message: string }
/** 附件元信息（不含内容）；内容经 /api/attachments/:id 取 */
export interface Attachment { id: string; fileName: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf'; size: number; createdAt: string }
export interface Draft {
  id: string; kind: 'transaction' | 'subscription' | 'modify' | 'delete'; source: 'alipay' | 'wechat' | 'ai' | 'manual'; batchId: string | null; createdAt: string;
  /** AI 草稿：提交时的令牌名称快照与来源说明 */
  tokenName: string | null; sourceNote: string | null;
  /** 所在批次（整批，不受筛选影响）还没处理的条数与其中可直接确认的条数；没有批次时为 0 */
  batchPending: number; batchClean: number;
  flags: { unmappedPayMethod?: string; unmappedCounterpart?: string; suspectedDuplicateOf?: string; duplicateResolved?: boolean; unknownMerchant?: string; refundCandidate?: string; refundUnlinked?: boolean; conflict?: { currentVersion?: number; deleted?: boolean }; needsManual?: string };
  payload: {
    kind: Tx['kind']; date: string; time: string | null; amount: number; currency: Currency; accountId: string | null; toAccountId?: string | null; merchantId: string | null; merchantName: string;
    categoryId: string | null; note: string; platform?: string | null; payMethodRaw?: string | null; counterpartRaw?: string | null;
    targetType?: 'transaction' | 'subscription'; targetId?: string; targetVersion?: number; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string; name?: string; cycle?: { unit: string; every: number }; startDate?: string;
  };
  attachments: Attachment[];
  title: string; sourceLabel: string; blockers: Blocker[]; accountName: string | null; toAccountName: string | null; categoryLabel: string | null; target: Tx | null;
  /** 订阅修改提议的目标订阅（交易提议时为 null） */
  targetSubscription: { id: string; name: string; amount: number; currency: Currency; cycleUnit: string; cycleEvery: number; version: number } | null;
  refundTarget: { id: string; date: string; merchantName: string; amount: number } | null;
  duplicateOf: { id: string; date: string; merchantName: string; amount: number; currency: Currency; source: string; sourceLabel: string } | null;
}
export interface DraftSummary {
  total: number; alipay: number; wechat: number; ai: number; suspectedDuplicate: number; refund: number; unknownMerchant: number; unmapped: number; proposals: number; conflicts: number; clean: number;
}
export interface DraftCounts { all: number; problems: number; import: number; ai: number }
interface MonthSummary { month: string; expense: number; grossExpense: number; refund: number; income: number; adjustment: number; subscription: number; fxFallback: boolean; byCategory: { name: string; value: number }[] }
export interface Trend {
  range: '12m' | number; months: (Omit<MonthSummary, 'byCategory'> & { byCategory: { id: string | null; name: string; value: number }[]; partial: boolean })[]; asOf: string; years: number[]; empty: boolean;
  totals: { expense: number; income: number; net: number; avgExpense: number | null; fullMonths: number };
}
export interface ShareNode { id: string | null; name: string; value: number }
export interface CategoryShare { from: string; to: string; kind: 'expense' | 'income'; total: number; fxFallback: boolean; categories: (ShareNode & { children: ShareNode[] })[] }
/** 统计页「订阅成本」的一行；monthlyCNY / yearlyCNY 为 null 表示缺少汇率、未计入合计 */
export interface SubscriptionCost {
  id: string; name: string; icon: string; amount: number; currency: Currency; cycle: Subscription['cycle']; startDate: string; status: Subscription['status'];
  trialEnd: string | null; endsOn: string | null; monthlyCNY: number | null; yearlyCNY: number | null; trial: boolean; fxDate: string | null; missingRate: boolean;
}
export interface SubscriptionCosts { asOf: string; items: SubscriptionCost[]; totals: { count: number; monthlyCNY: number; yearlyCNY: number } }
export interface Overview {
  today: string; upcoming: PeriodView[]; upcomingTotal: number; attention: PeriodView[]; recentChecks: PeriodView[]; drafts: { summary: DraftSummary; counts: DraftCounts };
  month: MonthSummary; accounts: Account[]; netWorth: number; subscriptionCount: number; costs: { count: number; monthlyCNY: number; yearlyCNY: number }; unreadReminders: number; empty: boolean;
}
export interface CategoryUsage { transactions: number; subscriptions: number; rules: number }
export interface Category { id: string; name: string; parentId: string | null; kind: 'expense' | 'income'; sort: number; builtinKey: string | null; usage: CategoryUsage }
export interface MerchantAlias { id: string; alias: string }
export interface Merchant { id: string; name: string; categoryId: string | null; autoCategoryId: string | null; autoCategoryLabel: string | null; aliases: MerchantAlias[]; txCount: number; lastDate: string | null }
/** 合并预览，字段含义见 server/services/ledger.ts 的 MergePreview */
export interface MergePreview {
  keepName: string; txCount: number; draftCount: number; aliases: string[];
  rule: { kind: 'keep' | 'move' | 'none'; merchantName: string; categoryLabel: string; dropped: number }; categoryDiffers: boolean;
}
/** 「商户 → 分类」规则；learnedOn 是学到或手动设置的日期 */
export interface CategoryRule { id: string; merchantId: string; merchantName: string; categoryId: string; categoryLabel: string; source: 'learned' | 'manual'; learnedOn: string }
export interface MergeRecord { id: string; keepId: string; keepName: string; absorbed: string[]; txCount: number; aliasCount: number; ruleMoved: boolean; createdAt: string; undoneAt: string | null }
export interface Batch {
  id: string; platform: string; format: string; fileName: string; rowCount: number; draftCount: number; skippedClosed: number; skippedDuplicate: number; needsManual: number;
  status: 'active' | 'undone'; importedAt: string; undoneAt: string | null; platformLabel: string; formatLabel: string; confirmed: number; pending: number; hasFile: boolean;
}
export interface Reminder { id: string; kind: string; title: string; link: string | null; tone: Tone; createdAt: string; readAt: string | null }
/** 汇率月视图的一天：source 只看当天；rate/rateDate 是这天实际取用的（缺失时为替代日期的） */
export interface FxDay { date: string; source: 'auto' | 'manual' | 'missing'; rate: number | null; rateDate: string | null; autoRate: number | null }
