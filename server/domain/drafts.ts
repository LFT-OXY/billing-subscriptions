import { diffDays } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { Blocker, DraftFlags, DraftKind } from './types.ts';

/** categoryProblem：草稿里的分类已不存在或收支类型对不上时的原因，由服务层查好传入 */
export function blockers(d: { kind: DraftKind; flags: DraftFlags; categoryId: string | null; categoryProblem?: string | null }): Blocker[] {
  const f = d.flags;
  const out: Blocker[] = [];
  if (f.unmappedPayMethod) out.push({ code: 'unmappedPayMethod', message: t.blocker.unmappedPayMethod(f.unmappedPayMethod) });
  if (f.suspectedDuplicateOf && !f.duplicateResolved) out.push({ code: 'suspectedDuplicate', message: f.duplicateOfSubscription ? t.blocker.suspectedSubscriptionDuplicate : t.blocker.suspectedDuplicate });
  if (f.unknownMerchant && !d.categoryId) out.push({ code: 'unknownMerchant', message: t.blocker.unknownMerchant });
  if (d.categoryProblem) out.push({ code: 'categoryInvalid', message: d.categoryProblem });
  if (f.conflict) out.push({ code: 'conflict', message: t.blocker.conflict });
  if (f.needsManual) out.push({ code: 'needsManual', message: t.blocker.needsManual(f.needsManual) });
  return out;
}
export function isSuspectedDuplicate(
  draft: { kind: string; date: string; amount: number; merchantId: string | null },
  tx: { kind: string; date: string; amount: number; merchantId: string | null; source: string },
): boolean {
  if (draft.kind !== 'expense' || tx.kind !== 'expense') return false;
  if (tx.date !== draft.date || tx.amount !== draft.amount) return false;
  return (!!draft.merchantId && tx.merchantId === draft.merchantId) || tx.source === 'manual';
}
/** 订阅记的交易来源：自动记账、标记已支付 */
export const SUBSCRIPTION_TX_SOURCES: ('subscription-auto' | 'subscription-paid')[] = ['subscription-auto', 'subscription-paid'];
export const isSubscriptionTx = (tx: { source: string }) => (SUBSCRIPTION_TX_SOURCES as string[]).includes(tx.source);
/** 导入支出与订阅记的那笔：日期最多差几天、外币订阅（记账时换算过币种）金额最多差多少比例 */
export const SUB_DUP_DAYS = 3;
const SUB_DUP_FX_RATIO = 0.05;
/** 导入的支出与订阅记的那笔像是同一笔钱：同一来源、同币种，日期相差 ≤ 3 天，金额相等（换算过币种的按 ±5%） */
export function isSuspectedSubscriptionDuplicate(
  draft: { kind: string; date: string; amount: number; currency: string; accountId: string | null },
  tx: { kind: string; date: string; amount: number; currency: string; accountId: string; source: string; originalCurrency: string | null },
): boolean {
  if (draft.kind !== 'expense' || tx.kind !== 'expense' || !isSubscriptionTx(tx)) return false;
  if (!draft.accountId || draft.accountId !== tx.accountId || draft.currency !== tx.currency) return false;
  if (Math.abs(diffDays(draft.date, tx.date)) > SUB_DUP_DAYS) return false;
  return tx.originalCurrency ? Math.abs(draft.amount - tx.amount) <= tx.amount * SUB_DUP_FX_RATIO : draft.amount === tx.amount;
}
export function isRefundOf(
  refund: { platform: string | null; platformTxId: string | null; refundOfPlatformTxId?: string | null },
  tx: { kind: string; platform: string | null; platformTxId: string | null },
): boolean {
  if (tx.kind !== 'expense' || !tx.platformTxId || tx.platform !== refund.platform) return false;
  if (refund.refundOfPlatformTxId && refund.refundOfPlatformTxId === tx.platformTxId) return true;
  return !!refund.platformTxId && refund.platformTxId !== tx.platformTxId && refund.platformTxId.startsWith(tx.platformTxId);
}
