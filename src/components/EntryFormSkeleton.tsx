import { useQueryClient } from '@tanstack/react-query';
import { SkeletonRows } from '@/components/common';
import { DialogTitle } from '@/components/ui/dialog';
import { t } from '@/lib/i18n';
import { useAccounts } from '@/lib/queries';
import type { Overview } from '@/lib/types';

const headings = { quickAdd: t.ui.quickAdd.title, addSub: t.ui.subForm.titleAdd, editSub: t.ui.subForm.titleEdit };

export function EntryFormSkeleton({ form }: { form: keyof typeof headings }) {
  // 来源和表单代码并行加载。来源还没返回时，先用总览缓存判断是否只需给引导留位。
  const accounts = useAccounts();
  const overview = useQueryClient().getQueryData<Overview>(['ledger', 'overview']);
  const empty = accounts.data ? !accounts.data.items.length : overview?.empty;
  return (
    <div className="flex max-h-[calc(100dvh-4rem)] flex-col gap-4 overflow-hidden">
      <DialogTitle className="shrink-0 pr-10 text-[19px] font-semibold">{headings[form]}</DialogTitle>
      {/* 按表单初始高度扣除标题和间距；记一笔的卡片和字段在 sm、md 两处换行。 */}
      {empty ? (
        <SkeletonRows rows={1} className="h-[78px]" />
      ) : form === 'quickAdd' ? (
        <SkeletonRows rows={7} className="h-[592px] overflow-hidden sm:h-[534px] md:h-[709px]" />
      ) : (
        <SkeletonRows rows={10} className="h-[1004px] overflow-hidden" />
      )}
    </div>
  );
}
