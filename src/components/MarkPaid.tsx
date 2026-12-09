import { Check } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { md } from '@/components/common';
import { api, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useLedgerAction } from '@/lib/queries';
import type { PeriodView } from '@/lib/types';

/** 订阅列表行、总览钱包卡上的行内「已支付」：浮在整行链接之上（relative z-10），点了只记账、不进详情页 */
export function MarkPaidButton({ v, className, onDone }: { v: Pick<PeriodView, 'id' | 'name' | 'due'>; className?: string; onDone?: () => void }) {
  const act = useLedgerAction((id: string) => api.post<Result<unknown>>(`/api/periods/${id}/mark-paid`, {}), { onDone });
  return (
    <Button size="sm" className={cn('relative z-10', className)} disabled={act.isPending} aria-label={t.ui.subDetail.markPaidAria(v.name, md(v.due))} onClick={() => act.mutate(v.id)}>
      <Check aria-hidden />{t.ui.subDetail.markPaid}
    </Button>
  );
}
