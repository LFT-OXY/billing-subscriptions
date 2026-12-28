import { createContext, lazy, Suspense, useContext, useMemo, useState, type ReactNode } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { EntryFormSkeleton } from '@/components/EntryFormSkeleton';

const QuickAddForm = lazy(() => import('@/components/QuickAddForm').then((m) => ({ default: m.QuickAddForm })));

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
export const useQuickAdd = () => useContext(Ctx);

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open: () => setOpen(true) }), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="md:max-w-[540px]">
          {open && (
            <Suspense fallback={<EntryFormSkeleton form="quickAdd" />}>
              <QuickAddForm onDone={() => setOpen(false)} />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}
