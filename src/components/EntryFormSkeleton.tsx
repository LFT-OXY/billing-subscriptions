import { useQueryClient } from '@tanstack/react-query';
import { SkeletonRows } from '@/components/common';
import { DialogTitle } from '@/components/ui/dialog';
import { t } from '@/lib/i18n';
import { useAccounts } from '@/lib/queries';
import type { Overview } from '@/lib/types';

const headings = { quickAdd: t.ui.quickAdd.title, addSub: t.ui.subForm.titleAdd, editSub: t.ui.subForm.titleEdit };

export function EntryFormSkeleton({ form }: { form: keyof typeof headings }) {
  const accounts = useAccounts();
  const overview = useQueryClient().getQueryData<Overview>(['ledger', 'overview']);
  const noAccounts = accounts.data ? !accounts.data.items.length : overview?.empty;
  return (
    <div className="flex max-h-[calc(100dvh-4rem)] flex-col gap-4 overflow-hidden">
      <DialogTitle className="shrink-0 pr-10 text-[19px] font-semibold">{headings[form]}</DialogTitle>
      {noAccounts ? (
        <SkeletonRows rows={1} className="h-[78px]" />
      ) : form === 'quickAdd' ? (
        <SkeletonRows rows={7} className="h-[592px] overflow-hidden sm:h-[534px] md:h-[709px]" />
      ) : (
        <SkeletonRows rows={10} className="h-[1004px] overflow-hidden" />
      )}
    </div>
  );
}
