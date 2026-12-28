import { ChunkBoundary, lazyChunk } from '@/lib/chunk';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { EntryFormSkeleton } from '@/components/EntryFormSkeleton';
import type { Subscription } from '@/lib/types';

const SubForm = lazyChunk(() => import('@/pages/SubForm'), 'SubForm');

export function SubscriptionFormDialog({ open, onOpenChange, edit }: { open: boolean; onOpenChange: (o: boolean) => void; edit?: Subscription }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-[600px]">
        {open && (
          <ChunkBoundary fallback={<EntryFormSkeleton form={edit ? 'editSub' : 'addSub'} />}>
            <SubForm edit={edit} onDone={() => onOpenChange(false)} />
          </ChunkBoundary>
        )}
      </DialogContent>
    </Dialog>
  );
}
