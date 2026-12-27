import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardTitle, ConfirmDialog } from '@/components/common';
import { Row, useApiMutation } from '@/pages/SettingsShared';
import { api, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const st = t.ui.settings;

export function Data() {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<unknown>(null);
  const restore = useApiMutation((dump: unknown) => api.post<Result>('/api/export/restore', dump), () => setPending(null));
  return (
    <Card>
      <CardTitle>{st.data}</CardTitle>
      <Row label={st.exportJson} hint={st.exportJsonHint} note={st.exportMergeNote}><a href="/api/export/json" download className={buttonVariants({ variant: 'secondary', size: 'sm' })}><Download aria-hidden />JSON</a></Row>
      <Row label={st.exportCsv}><a href="/api/export/transactions.csv" className={buttonVariants({ variant: 'secondary', size: 'sm' })}><Download aria-hidden />CSV</a></Row>
      <Row label={st.restore} hint={st.restoreHint} note={st.restoreMergeNote}>
        <Button size="sm" variant="secondary" onClick={() => input.current?.click()}><Upload aria-hidden />{st.restore}</Button>
        <input ref={input} type="file" accept="application/json,.json" className="sr-only" onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            setPending(JSON.parse(await f.text()));
          } catch (err) {
            if (!(err instanceof SyntaxError)) throw err;
            toast(t.rule.restoreInvalid, 'warning');
          }
        }} />
      </Row>
      <ConfirmDialog open={pending != null} onOpenChange={(o) => !o && setPending(null)} title={st.restoreTitle} body={st.restoreBody} confirmLabel={st.restore} danger={false} busy={restore.isPending} onConfirm={() => restore.mutate(pending)} />
    </Card>
  );
}
