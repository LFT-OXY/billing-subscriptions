import { lazy, Suspense } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { EntryFormSkeleton } from '@/components/EntryFormSkeleton';
import type { Subscription } from '@/lib/types';

const SubForm = lazy(() => import('@/pages/SubForm').then((m) => ({ default: m.SubForm })));

export function SubscriptionFormDialog({ open, onOpenChange, edit }: { open: boolean; onOpenChange: (o: boolean) => void; edit?: Subscription }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-[600px]">
        {open && (
          <Suspense fallback={<EntryFormSkeleton form={edit ? 'editSub' : 'addSub'} />}>
            <SubForm edit={edit} onDone={() => onOpenChange(false)} />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}
