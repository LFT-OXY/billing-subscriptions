import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { Blocker, DraftFlags, DraftKind } from './types.ts';

/** categoryProblem：草稿里的分类已不存在或收支类型对不上时的原因，由服务层查好传入 */
export function blockers(d: { kind: DraftKind; flags: DraftFlags; categoryId: string | null; categoryProblem?: string | null }): Blocker[] {
  const f = d.flags;
  const out: Blocker[] = [];
  const unmapped = f.unmappedPayMethod ?? f.unmappedCounterpart;
  if (unmapped) out.push({ code: 'unmappedPayMethod', message: t.blocker.unmappedPayMethod(unmapped) });
  if (f.suspectedDuplicateOf && !f.duplicateResolved) out.push({ code: 'suspectedDuplicate', message: t.blocker.suspectedDuplicate });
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
export function isRefundOf(
  refund: { platform: string | null; platformTxId: string | null; refundOfPlatformTxId?: string | null },
  tx: { kind: string; platform: string | null; platformTxId: string | null },
): boolean {
  if (tx.kind !== 'expense' || !tx.platformTxId || tx.platform !== refund.platform) return false;
  if (refund.refundOfPlatformTxId && refund.refundOfPlatformTxId === tx.platformTxId) return true;
  return !!refund.platformTxId && refund.platformTxId !== tx.platformTxId && refund.platformTxId.startsWith(tx.platformTxId);
}
