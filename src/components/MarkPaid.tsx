import { useEffect, useRef, useState } from 'react';
import { Check, Undo2 } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { md } from '@/components/common';
import { api, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useLedgerAction } from '@/lib/queries';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { PeriodView } from '@/lib/types';

/** 总览钱包卡上的行内「已支付」：浮在整张卡的按钮之上（relative z-10），点了只记账、不进详情页 */
export function MarkPaidButton({ v, className }: { v: Pick<PeriodView, 'id' | 'name' | 'due'>; className?: string }) {
  const act = useLedgerAction((id: string) => api.post<Result<unknown>>(`/api/periods/${id}/mark-paid`, {}));
  return (
    <Button size="sm" className={cn('relative z-10', className)} disabled={act.isPending} aria-label={t.ui.subDetail.markPaidAria(v.name, md(v.due))} onClick={() => act.mutate(v.id)}>
      <Check aria-hidden />{t.ui.subDetail.markPaid}
    </Button>
  );
}

type Period = Pick<PeriodView, 'id' | 'name' | 'due' | 'canMarkPaid'>;
/**
 * 订阅列表行的「已支付 / 撤销」：同一个按钮位置。标记成功后换成「撤销」这一期，撤销成功后回到当前可标记的期；
 * 浮在整行链接之上，点了不进详情页。没有可标记的期时 placeholder 占位让各列对齐。
 * 请求成功后先等列表数据刷新到位（整行可能按新的扣费日换位置，DOM 移动会丢焦点），再切换按钮并把焦点放回按钮上。
 * 撤销后这一期可能变成已跳过（开了自动记账、已过扣费日），所以撤销后不等它回来，直接按刷新后的数据显示。
 * refresh 是 v 所来自的查询：要等它刷新完再切换，否则它先回来时下一期已换走、按钮会被卸载一瞬，焦点被弹窗收走（预览抽屉传订阅详情的键）
 */
export function MarkPaidToggle({ v, className, placeholder, refresh = ['ledger', 'subs'] }: { v: Period | null; className?: string; placeholder?: string; refresh?: QueryKey }) {
  const qc = useQueryClient();
  const [paid, setPaid] = useState<Period | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const act = useLedgerAction((x: { id: string; undo: boolean }) => api.post<Result<unknown>>(`/api/periods/${x.id}/${x.undo ? 'unmark-paid' : 'mark-paid'}`, {}));
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    btn.current?.focus();
  }, [paid, v?.id]);
  const target = paid ?? (v?.canMarkPaid ? v : null);
  if (!target) return placeholder ? <span className={placeholder} /> : null;
  const undo = !!paid;
  // 请求中不用 disabled：禁用正在获得焦点的按钮会把焦点丢到页面开头
  const run = () => !act.isPending && act.mutate({ id: target.id, undo }, {
    onSuccess: async (r) => {
      if (r && r.ok === false) return;
      await qc.invalidateQueries({ queryKey: refresh });
      refocus.current = true;
      setPaid(undo ? null : target);
    },
  });
  const d = t.ui.subDetail;
  // 手机上按钮视觉高 32px，伪元素上下各扩 8px（按钮有 1px 边框，伪元素从内边距框算起），点击区到 46px
  return (
    <Button ref={btn} size="sm" variant={undo ? 'secondary' : 'default'} aria-disabled={act.isPending || undefined}
      className={cn('relative z-10 max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2 max-md:after:content-[\'\']', className)}
      aria-label={undo ? d.undoPaidAria(target.name, md(target.due)) : d.markPaidAria(target.name, md(target.due))} onClick={run}>
      {undo ? <Undo2 aria-hidden /> : <Check aria-hidden />}{undo ? d.undoPaid : d.markPaid}
    </Button>
  );
}
