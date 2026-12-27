import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, Copy, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, Field, Segmented, SkeletonRows, StatusTag, dateTime } from '@/components/common';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useApiMutation } from '@/pages/SettingsShared';
import { api, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

// ───────── AI 接入（MCP 令牌） ─────────
const mt = t.ui.mcp;
type McpScope = 'read' | 'submit' | 'confirm';
interface McpToken { id: string; name: string; scope: McpScope; createdAt: string; lastUsedAt: string | null }
interface McpTokenList { items: McpToken[]; limit: number; endpoint: string }
const MCP_SCOPES: McpScope[] = ['read', 'submit', 'confirm'];
const MCP_TOKENS_KEY = ['mcp-tokens'];
const mcpJson = (url: string) => JSON.stringify({ mcpServers: { billing: { type: 'http', url, headers: { Authorization: 'Bearer ${BILLING_MCP_TOKEN}' } } } }, null, 2);
const mcpToml = (url: string) => `[mcp_servers.billing]\nurl = "${url}"\nbearer_token_env_var = "BILLING_MCP_TOKEN"`;
const copyText = (text: string) => navigator.clipboard?.writeText(text).then(() => toast(mt.copied, 'success'));

export function McpAccess() {
  const q = useQuery({ queryKey: MCP_TOKENS_KEY, queryFn: () => api.get<McpTokenList>('/api/mcp-tokens') });
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<McpToken | null>(null);
  const revoke = useApiMutation((id: string) => api.del<Result>(`/api/mcp-tokens/${id}`), () => setRevoking(null), { queryKey: MCP_TOKENS_KEY });
  const items = q.data?.items ?? [];
  const full = !!q.data && items.length >= q.data.limit;
  const createButton = (
    <Button size="sm" disabled={full} onClick={() => setCreating(true)} aria-describedby={full ? 'mcp-limit' : undefined}><Plus aria-hidden />{mt.create}</Button>
  );
  return (
    <Card data-mcp-access className="min-w-0">
      <CardTitle extra={q.data ? mt.count(items.length, q.data.limit) : undefined}>{mt.title}</CardTitle>
      <p className="mb-2 text-[14px] text-text-2">{mt.lead}</p>
      {q.isLoading ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState error={q.error} title={mt.loadFailed} retryLabel={mt.retry} onRetry={() => void q.refetch()} /> : q.data && (
        <>
          {items.length === 0 ? (
            <EmptyState icon={Bot} title={mt.emptyTitle} lead={mt.emptyLead} action={createButton} className="py-6" />
          ) : (
            <>
              <ul data-mcp-tokens>
                {items.map((k) => (
                  <li key={k.id} className="flex items-center gap-3 border-t border-sep py-3 first:border-t-0">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2"><span className="min-w-0 font-medium break-all">{k.name}</span><StatusTag tone="neutral" label={mt.scopes[k.scope]} /></p>
                      <p className="num text-[13px] text-text-2">{mt.createdAt(dateTime(k.createdAt))} · {k.lastUsedAt ? mt.lastUsed(dateTime(k.lastUsedAt)) : mt.neverUsed}</p>
                    </div>
                    <Button size="sm" variant="destructive" onClick={() => setRevoking(k)}>{mt.revoke}</Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-sep pt-3">
                {createButton}
                {full && <p id="mcp-limit" className="text-[13px] text-text-2">{mt.limitReached(q.data.limit)}</p>}
              </div>
            </>
          )}
          <McpSetup endpoint={q.data.endpoint} />
        </>
      )}
      <McpCreateDialog open={creating} onClose={() => setCreating(false)} />
      <ConfirmDialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)} title={mt.revokeTitle(revoking?.name ?? '')} body={mt.revokeBody} confirmLabel={mt.revoke} busy={revoke.isPending} onConfirm={() => revoking && revoke.mutate(revoking.id)} />
    </Card>
  );
}

function McpSetup({ endpoint }: { endpoint: string }) {
  const [tab, setTab] = useState<'json' | 'toml'>('json');
  const code = tab === 'json' ? mcpJson(endpoint) : mcpToml(endpoint);
  return (
    <div className="mt-4 grid gap-3 border-t border-sep pt-4" data-mcp-setup>
      <div>
        <p className="text-[16px] font-medium">{mt.setup}</p>
        <p className="text-[13px] text-text-2">{mt.setupLead}</p>
      </div>
      {/* 深色下选中块（--card）比底槽（--fill 叠在卡片上）还暗；改用 --wcard 混入次文字色提亮一档 */}
      <Segmented label={mt.tabsLabel} value={tab} onChange={setTab} className="flex w-full dark:[&_[aria-checked=true]]:bg-[color-mix(in_srgb,var(--wcard)_70%,var(--text-2))]" options={(['json', 'toml'] as const).map((k) => ({
        value: k, label: <><span className="block">{mt.tabs[k]}</span><span className="block text-[13px] font-normal whitespace-normal">{mt.tabClients[k]}</span></>,
      }))} />
      <div className="relative min-w-0 rounded-inner bg-inset">
        {/* 窄屏长行（地址、请求头）就地折行，内容完整可读 */}
        <pre className="p-3 pr-12 font-mono text-[13px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-mcp-config={tab}><code>{code}</code></pre>
        <Button size="icon-sm" variant="ghost" className="absolute top-1.5 right-1.5" aria-label={mt.copyConfig} onClick={() => void copyText(code)}><Copy aria-hidden /></Button>
      </div>
      <ul className="grid gap-1 text-[13px] text-text-2" data-mcp-notes>
        {mt.notes[tab].map((n) => <li key={n}>{n}</li>)}
      </ul>
    </div>
  );
}

function McpCreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [scope, setScope] = useState<McpScope>('read');
  const [err, setErr] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const create = useApiMutation(
    () => api.post<{ token: string }>('/api/mcp-tokens', { name, scope }).then((r) => { setToken(r.token); return r; }).finally(() => setConfirming(false)),
    undefined,
    { queryKey: MCP_TOKENS_KEY, onFieldError: (field, message) => setErr({ [field]: message }) },
  );
  const close = () => {
    // 明文只留在这个弹窗里，关闭即丢弃
    setToken(null);
    setName('');
    setScope('read');
    setErr({});
    setConfirming(false);
    onClose();
  };
  const submit = () => (scope === 'confirm' ? setConfirming(true) : create.mutate());
  const hasErr = Object.keys(err).length > 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent data-mcp-create>
        {token ? (
          <>
            <DialogHeader>
              <DialogTitle className="pr-10">{mt.createdTitle}</DialogTitle>
              <DialogDescription>{mt.createdLead}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 rounded-inner bg-inset p-3">
              <code className="num text-[14px] break-all select-all" data-mcp-secret>{token}</code>
              <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => void copyText(token)}><Copy aria-hidden />{mt.copyToken}</Button>
            </div>
            <DialogFooter><Button onClick={close}>{mt.done}</Button></DialogFooter>
          </>
        ) : confirming ? (
          <>
            <DialogHeader>
              <DialogTitle className="pr-10">{mt.confirmTitle}</DialogTitle>
              <DialogDescription>{mt.confirmBody}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setConfirming(false)}>{t.ui.common.back}</Button>
              <Button disabled={create.isPending} onClick={() => create.mutate()}>{mt.confirmOk}</Button>
            </DialogFooter>
          </>
        ) : (
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <DialogHeader><DialogTitle className="pr-10">{mt.createTitle}</DialogTitle></DialogHeader>
            <Field label={mt.name} htmlFor="mcp-name" required error={err.name} hint={mt.nameHint}>
              <Input id="mcp-name" autoComplete="off" maxLength={40} placeholder={mt.namePlaceholder} value={name} aria-invalid={!!err.name} onChange={(e) => { setName(e.target.value); setErr({}); }} />
            </Field>
            <fieldset className="grid gap-2">
              <legend className="mb-1.5 text-[14px] font-medium">{mt.scope}</legend>
              <RadioGroup aria-label={mt.scope} value={scope} onValueChange={(v) => { setScope(v as typeof scope); setErr({}); }}>
              {MCP_SCOPES.map((s) => (
                <label key={s} className={`flex cursor-pointer items-start gap-3 rounded-inner border p-3 transition-colors duration-150 ${scope === s ? 'border-accent-c bg-accent-soft/40' : 'border-sep'}`}>
                  <RadioGroupItem value={s} className="mt-0.5" />
                  <span className="min-w-0"><span className="block text-[15px] font-medium">{mt.scopes[s]}</span><span className="block text-[13px] text-text-2">{mt.scopeHints[s]}</span></span>
                </label>
              ))}
              </RadioGroup>
              {err.scope && <p className="text-[13px] font-medium text-warn-text" role="alert">{err.scope}</p>}
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={close}>{t.ui.common.cancel}</Button>
              <Button type="submit" disabled={!name.trim() || hasErr || create.isPending}>{mt.create}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
