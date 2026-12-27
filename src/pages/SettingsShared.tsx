import type { ReactNode } from 'react';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';

/** 非账本接口的写操作。queryKey 只刷新这一类数据（不写时全部刷新）；onFieldError 接管带字段的报错，显示在字段旁而不弹轻提示 */
export function useApiMutation<V>(fn: (v: V) => Promise<unknown>, after?: () => void, opts: { queryKey?: QueryKey; onFieldError?: (field: string, message: string) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      const m = (r as { message?: string })?.message;
      if (m) toast(m, 'success');
      void qc.invalidateQueries(opts.queryKey ? { queryKey: opts.queryKey } : undefined);
      after?.();
    },
    onError: (e) => {
      if (opts.onFieldError && e instanceof ApiError && e.field) opts.onFieldError(e.field, e.message);
      else toast(e instanceof Error ? e.message : String(e), 'warning');
    },
  });
}
/** note 是说明的第二句，单独成行，免得一长句把右侧按钮挤到下一行 */
export function Row({ label, hint, note, children }: { label: string; hint?: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sep py-3.5 first:border-t-0">
      <div className="min-w-0"><p className="text-[16px] font-medium">{label}</p>{hint && <p className="text-[13px] text-text-2">{hint}</p>}{note && <p className="text-[13px] text-text-2">{note}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
