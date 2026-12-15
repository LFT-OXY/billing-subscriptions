import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, ApiError, type Result } from './api';
import { setAll } from './search-params';
import { toast } from './toast';
import type { Account, Batch, Category, CategoryRule, CategoryShare, Draft, DraftCounts, DraftSummary, Me, Merchant, MergePreview, MergeRecord, Overview, Reminder, Subscription, SubscriptionCosts, SubscriptionDetail, Trend, Tx } from './types';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), retry: false, staleTime: 30_000 });
export const useOverview = () => useQuery({ queryKey: ['ledger', 'overview'], queryFn: () => api.get<Overview>('/api/overview') });
export const useAccounts = (archived = false) => useQuery({ queryKey: ['ledger', 'accounts', archived], queryFn: () => api.get<{ items: Account[] }>(`/api/accounts${archived ? '?archived=1' : ''}`) });
export const useCategories = () => useQuery({ queryKey: ['ledger', 'categories'], queryFn: () => api.get<{ items: Category[] }>('/api/categories'), staleTime: 60_000 });
export const useMerchants = () => useQuery({ queryKey: ['ledger', 'merchants'], queryFn: () => api.get<{ items: Merchant[] }>('/api/merchants'), staleTime: 60_000 });
export const useRules = () => useQuery({ queryKey: ['ledger', 'rules'], queryFn: () => api.get<{ items: CategoryRule[] }>('/api/rules') });
export const useMerges = () => useQuery({ queryKey: ['ledger', 'merges'], queryFn: () => api.get<{ items: MergeRecord[] }>('/api/merchant-merges') });
export const useSplitPreview = (id: string, aliasId: string, enabled: boolean) =>
  useQuery({ queryKey: ['ledger', 'split-preview', id, aliasId], queryFn: () => api.post<{ txCount: number; draftCount: number }>(`/api/merchants/${id}/split/preview`, { aliasId }), enabled, retry: false });
export const useMergePreview = (keepId: string, ids: string[], enabled: boolean) =>
  useQuery({ queryKey: ['ledger', 'merge-preview', keepId, ids], queryFn: () => api.post<MergePreview>('/api/merchants/merge/preview', { keepId, ids }), enabled, retry: false });
export const useSubscriptions = (cancelled = false) => useQuery({ queryKey: ['ledger', 'subs', cancelled], queryFn: () => api.get<{ items: Subscription[]; costs: { count: number; monthlyCNY: number; yearlyCNY: number } }>(`/api/subscriptions${cancelled ? '?cancelled=1' : ''}`) });
export const useSubscription = (id: string) => useQuery({ queryKey: ['ledger', 'sub', id], queryFn: () => api.get<SubscriptionDetail>(`/api/subscriptions/${id}`), retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });
export const useDrafts = (filter: string) => useQuery({ queryKey: ['ledger', 'drafts', filter], queryFn: () => api.get<{ items: Draft[]; counts: DraftCounts; summary: DraftSummary; unmapped: { platform: string; raw: string; count: number }[] }>(`/api/drafts?filter=${filter}`) });
export const useTransactions = (qs: string) => useQuery({ queryKey: ['ledger', 'tx', qs], queryFn: () => api.get<{ items: Tx[]; hasMore: boolean }>(`/api/transactions?${qs}`) });
// 统计页切换范围、来源、时间段时，新数据回来前继续显示上一份，图表从旧值平滑过渡而不是整块换成骨架；第一次加载仍是骨架
export const useTrend = (range: string, accountIds: string[] = []) => useQuery({
  queryKey: ['ledger', 'trend', range, accountIds], placeholderData: keepPreviousData, queryFn: () => api.get<Trend>(`/api/stats/trend?${setAll(new URLSearchParams({ range }), 'accountId', accountIds)}`),
});
export const useSubscriptionCosts = () => useQuery({ queryKey: ['ledger', 'sub-costs'], queryFn: () => api.get<SubscriptionCosts>('/api/stats/subscriptions') });
export const useCategoryShare = (from: string, to: string, kind: 'expense' | 'income', accountIds: string[] = [], enabled = true) => useQuery({
  queryKey: ['ledger', 'share', from, to, kind, accountIds], enabled, placeholderData: keepPreviousData, queryFn: () => api.get<CategoryShare>(`/api/stats/categories?${setAll(new URLSearchParams({ from, to, kind }), 'accountId', accountIds)}`),
});
export const useBatches = () => useQuery({ queryKey: ['ledger', 'batches'], queryFn: () => api.get<{ items: Batch[] }>('/api/imports') });
export const useReminders = () => useQuery({ queryKey: ['ledger', 'reminders'], queryFn: () => api.get<{ items: Reminder[]; unread: number }>('/api/reminders'), refetchInterval: 5 * 60_000 });

/** 写操作：成功提示 message，默认刷新账本；独立模块通过 queryKey 指定自己的缓存 */
/**
 * fieldErrors：调用处自己把带 field 的拒绝显示在字段旁，这类错误不再弹轻提示；没有 field 的错误照样弹。
 * 传字段名列表时只屏蔽这些字段，其余没映射到界面的字段错误照样弹
 */
export function useLedgerAction<V>(fn: (v: V) => Promise<Result<unknown> | { ok?: boolean; message?: string }>, opts: { queryKey?: QueryKey; invalidate?: QueryKey[]; silent?: boolean; fieldErrors?: boolean | readonly string[]; onDone?: (r: Result<unknown>) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      const res = r as Result<unknown>;
      if (!opts.silent && res?.message) toast(res.message, res.ok === false ? 'warning' : 'success');
      void qc.invalidateQueries({ queryKey: opts.queryKey ?? ['ledger'] });
      for (const k of opts.invalidate ?? []) void qc.invalidateQueries({ queryKey: k });
      opts.onDone?.(res);
    },
    onError: (e) => {
      const field = e instanceof ApiError ? e.field : undefined;
      const shownByField = !!field && (opts.fieldErrors === true || (Array.isArray(opts.fieldErrors) && opts.fieldErrors.includes(field)));
      if (!shownByField) toast(e instanceof Error ? e.message : String(e), 'warning');
      // 分类被拒多半是别处删了或迁移了分类：刷新后下拉里不再有它
      if (e instanceof ApiError && (e.status === 409 || field === 'categoryId')) void qc.invalidateQueries({ queryKey: opts.queryKey ?? ['ledger'] });
    },
  });
}
