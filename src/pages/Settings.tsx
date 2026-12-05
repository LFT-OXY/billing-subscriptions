import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, KeyRound, Pencil, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Card, CardTitle, ConfirmDialog, Field, PageHeader, Segmented, Select, StatusTag } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useCategories, useLedgerAction, useMe } from '@/lib/queries';
import type { Category, Me } from '@/lib/types';

const st = t.ui.settings;
const TIMEZONES = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

function useApiMutation<V>(fn: (v: V) => Promise<unknown>, after?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      const m = (r as { message?: string })?.message;
      if (m) toast(m, 'success');
      void qc.invalidateQueries();
      after?.();
    },
    onError: (e) => toast(e instanceof Error ? e.message : String(e), 'warning'),
  });
}
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sep py-3.5 first:border-t-0">
      <div className="min-w-0"><p className="text-[16px] font-medium">{label}</p>{hint && <p className="text-[13px] text-text-2">{hint}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function Settings() {
  const me = useMe();
  if (!me.data) return null;
  return (
    <>
      <PageHeader title={st.title} />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="grid gap-5">
          <Personal me={me.data} />
          <Security me={me.data} />
          <Data />
        </div>
        <div className="grid gap-5">
          <Fx />
          <Categories />
          <Card>
            <Row label={st.notify}><StatusTag tone="neutral" label={st.later} /></Row>
            <Row label={st.mcp}><StatusTag tone="neutral" label={st.later} /></Row>
          </Card>
        </div>
      </div>
      {me.data.user.role === 'admin' && <Admin me={me.data} />}
    </>
  );
}

function Personal({ me }: { me: Me }) {
  const save = useApiMutation((x: Partial<Me['settings']>) => api.put('/api/me/settings', x));
  const s = me.settings;
  const zones = TIMEZONES.includes(s.timezone) ? TIMEZONES : [s.timezone, ...TIMEZONES];
  return (
    <Card>
      <CardTitle>{st.personal}</CardTitle>
      <Row label={st.theme}>
        <Segmented label={st.theme} value={s.theme} onChange={(theme) => save.mutate({ theme })} options={(['light', 'dark', 'system'] as const).map((k) => ({ value: k, label: st.themes[k] }))} />
      </Row>
      <Row label={st.reduceMotion} hint={st.reduceMotionHint}><Switch checked={s.reduceMotion} onCheckedChange={(v) => save.mutate({ reduceMotion: v })} aria-label={st.reduceMotion} /></Row>
      <Row label={st.timezone} hint={st.timezoneHint}>
        <Select aria-label={st.timezone} className="h-10 w-auto" value={s.timezone} onChange={(e) => save.mutate({ timezone: e.target.value })}>{zones.map((z) => <option key={z} value={z}>{z}</option>)}</Select>
      </Row>
    </Card>
  );
}

function Security({ me }: { me: Me }) {
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwErr, setPwErr] = useState<Record<string, string>>({});
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const change = useApiMutation(() => api.put('/api/me/password', pw), () => setPw({ current: '', next: '' }));
  const start = useApiMutation(() => api.post<{ secret: string; uri: string }>('/api/me/totp/setup').then((r) => { setSetup(r); return r; }));
  const enable = useApiMutation(() => api.post('/api/me/totp/enable', { code }), () => { setSetup(null); setCode(''); });
  const [off, setOff] = useState({ password: '', code: '' });
  const [offErr, setOffErr] = useState<Record<string, string>>({});
  const disable = useApiMutation(() => api.post('/api/me/totp/disable', off), () => setOff({ password: '', code: '' }));
  return (
    <Card>
      <CardTitle>{st.security}</CardTitle>
      <form className="grid gap-3 border-b border-sep pb-4" onSubmit={(e) => { e.preventDefault(); setPwErr({}); change.mutate(undefined, { onError: (err) => err instanceof ApiError && err.field && setPwErr({ [err.field]: err.message }) }); }}>
        <p className="text-[16px] font-medium">{st.changePassword}</p>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <Field label={st.currentPassword} error={pwErr.current} htmlFor="pw-c"><Input id="pw-c" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label={st.newPassword} error={pwErr.password} hint={t.ui.auth.passwordHint} htmlFor="pw-n"><Input id="pw-n" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        </div>
        <Button type="submit" variant="secondary" className="justify-self-start" disabled={!pw.current || !pw.next}><KeyRound aria-hidden />{st.changePassword}</Button>
      </form>
      <div className="grid gap-3 pt-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[16px] font-medium">{st.totp}</p>
          <StatusTag tone={me.user.totpEnabled ? 'success' : 'neutral'} label={me.user.totpEnabled ? st.totpOn : st.totpOff} status={me.user.totpEnabled ? 'matched' : undefined} />
        </div>
        {!me.user.totpEnabled && !setup && <Button variant="secondary" className="justify-self-start" onClick={() => start.mutate(undefined)}><ShieldCheck aria-hidden />{st.totpSetup}</Button>}
        {setup && (
          <div className="grid gap-3 rounded-inner bg-inset p-4">
            <p className="text-[14px] text-text-2">{st.totpScan}</p>
            <code className="num rounded-lg bg-card px-3 py-2 text-[15px] tracking-wider break-all select-all">{setup.secret}</code>
            <a href={setup.uri} className="text-[14px] break-all text-accent-text">{setup.uri}</a>
            <Field label={st.totpCode} htmlFor="totp-code"><Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="num" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <Button className="justify-self-start" disabled={code.length !== 6} onClick={() => enable.mutate(undefined)}>{st.totpEnable}</Button>
          </div>
        )}
        {me.user.totpEnabled && (
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); setOffErr({}); disable.mutate(undefined, { onError: (err) => err instanceof ApiError && err.field && setOffErr({ [err.field]: err.message }) }); }}>
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field label={st.currentPassword} error={offErr.password} htmlFor="totp-off-pw"><Input id="totp-off-pw" type="password" autoComplete="current-password" value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} /></Field>
              <Field label={st.totpCode} error={offErr.code} htmlFor="totp-off"><Input id="totp-off" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="num" value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value })} /></Field>
            </div>
            <Button type="submit" variant="destructive" className="justify-self-start" disabled={!off.password || off.code.length !== 6}>{st.totpDisable}</Button>
          </form>
        )}
      </div>
    </Card>
  );
}

function Data() {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<unknown>(null);
  const restore = useApiMutation((dump: unknown) => api.post<Result>('/api/export/restore', dump), () => setPending(null));
  return (
    <Card>
      <CardTitle>{st.data}</CardTitle>
      <Row label={st.exportJson} hint={st.exportJsonHint}><a href="/api/export/json" download className={buttonVariants({ variant: 'secondary', size: 'sm' })}><Download aria-hidden />JSON</a></Row>
      <Row label={st.exportCsv}><a href="/api/export/transactions.csv" className={buttonVariants({ variant: 'secondary', size: 'sm' })}><Download aria-hidden />CSV</a></Row>
      <Row label={st.restore} hint={st.restoreHint}>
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

function Fx() {
  const q = useQuery({ queryKey: ['ledger', 'fx'], queryFn: () => api.get<{ date: string; rates: { currency: string; rate: number | null; rateDate: string | null; fallback: boolean }[]; overrides: { date: string; currency: string; rate: number }[] }>('/api/fx') });
  const [form, setForm] = useState({ date: '', currency: 'USD', rate: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const save = useLedgerAction(() => api.put<Result>('/api/fx', { ...form, rate: Number(form.rate) }), { onDone: () => setForm({ ...form, rate: '' }) });
  const [delRate, setDelRate] = useState<{ currency: string; date: string } | null>(null);
  const del = useLedgerAction((x: { currency: string; date: string }) => api.del<Result>(`/api/fx/${x.currency}/${x.date}`), { onDone: () => setDelRate(null) });
  return (
    <Card>
      <CardTitle>{st.fx}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{st.fxLead}</p>
      {q.data && (
        <ul className="mb-4">
          <li className="pb-1 text-[13px] text-text-2">{st.fxToday(q.data.date)}</li>
          {q.data.rates.map((r) => (
            <li key={r.currency} className="num flex items-center justify-between border-t border-sep py-2.5 text-[15px] first:border-t-0">
              <span>1 {r.currency} = {r.rate ?? '—'} CNY</span>
              {r.rateDate ? <StatusTag tone={r.fallback ? 'warning' : 'neutral'} label={r.fallback ? `${t.ui.tx.fxFallback} · ${st.fxFrom(r.rateDate)}` : st.fxFrom(r.rateDate)} /> : <span className="text-[13px] text-text-2">{st.fxNone}</span>}
            </li>
          ))}
        </ul>
      )}
      <form className="grid grid-cols-[1fr_90px_1fr_auto] items-end gap-2" onSubmit={(e) => { e.preventDefault(); setErr({}); save.mutate(undefined, { onError: (x) => x instanceof ApiError && x.field && setErr({ [x.field]: x.message }) }); }}>
        <Field label={st.fxDate} error={err.date} htmlFor="fx-d"><Input id="fx-d" type="date" className="num px-2" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
        <Field label={t.ui.subForm.currency} htmlFor="fx-c"><Select id="fx-c" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}><option>USD</option><option>JPY</option></Select></Field>
        <Field label={st.fxRate} error={err.rate} htmlFor="fx-r"><Input id="fx-r" inputMode="decimal" className="num" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></Field>
        <Button type="submit" variant="secondary">{st.fxOverride}</Button>
      </form>
      {(q.data?.overrides.length ?? 0) > 0 && (
        <ul className="mt-3">
          {q.data!.overrides.map((o) => (
            <li key={`${o.currency}${o.date}`} className="num flex items-center justify-between border-t border-sep py-2 text-[14px]">
              <span>{o.date} · 1 {o.currency} = {o.rate} CNY <StatusTag tone="neutral" label={st.fxManual} /></span>
              <Button size="icon-sm" variant="ghost" aria-label={t.ui.common.delete} onClick={() => setDelRate(o)}><Trash2 aria-hidden /></Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!delRate} onOpenChange={(o) => !o && setDelRate(null)} title={st.deleteRateTitle} body={st.deleteRateBody} confirmLabel={t.ui.common.delete} onConfirm={() => delRate && del.mutate(delRate)} />
    </Card>
  );
}

function Categories() {
  const q = useCategories();
  const [editing, setEditing] = useState<{ id?: string; parentId?: string | null; name: string; kind?: 'expense' | 'income' } | null>(null);
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const save = useLedgerAction(() => (editing?.id ? api.put<Result>(`/api/categories/${editing.id}`, { name: editing.name }) : api.post<Result>('/api/categories', { name: editing!.name, parentId: editing!.parentId ?? null, kind })), { onDone: () => setEditing(null) });
  const [delCat, setDelCat] = useState<Category | null>(null);
  const del = useLedgerAction((id: string) => api.del<Result>(`/api/categories/${id}`), { onDone: () => setDelCat(null) });
  const list = (q.data?.items ?? []).filter((c) => c.kind === kind);
  const parents = list.filter((c) => !c.parentId);
  const editor = (c: Partial<Category> & { parentId?: string | null }) =>
    editing && editing.id === c.id && editing.parentId === (c.id ? editing.parentId : c.parentId) ? (
      <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Input autoFocus className="h-9" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label={st.newCategory} />
        <Button size="sm" type="submit" disabled={!editing.name.trim()}>{t.ui.common.save}</Button>
        <Button size="sm" type="button" variant="secondary" onClick={() => setEditing(null)}>{t.ui.common.cancel}</Button>
      </form>
    ) : null;
  return (
    <Card>
      <CardTitle extra={<Segmented label={st.categories} value={kind} onChange={setKind} options={[{ value: 'expense', label: t.kind.expense }, { value: 'income', label: t.kind.income }]} />}>{st.categories}</CardTitle>
      <p className="mb-2 text-[14px] text-text-2">{st.categoriesLead}</p>
      <ul className="max-h-[420px] overflow-y-auto">
        {parents.map((p) => (
          <li key={p.id} className="border-t border-sep py-2 first:border-t-0">
            <div className="flex items-center gap-2">
              {editor({ id: p.id, parentId: editing?.parentId }) ?? (
                <>
                  <span className="flex-1 font-semibold">{p.name}</span>
                  <Button size="icon-sm" variant="ghost" aria-label={st.rename} onClick={() => setEditing({ id: p.id, name: p.name })}><Pencil aria-hidden /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={st.addSub} onClick={() => setEditing({ parentId: p.id, name: '' })}><Plus aria-hidden /></Button>
                  <Button size="icon-sm" variant="ghost" aria-label={t.ui.common.delete} onClick={() => setDelCat(p)}><Trash2 aria-hidden /></Button>
                </>
              )}
            </div>
            <ul className="mt-1 ml-4 grid gap-0.5">
              {list.filter((c) => c.parentId === p.id).map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-[15px]">
                  {editor({ id: c.id, parentId: editing?.parentId }) ?? (
                    <>
                      <span className="flex-1 text-text-2">{c.name}</span>
                      <Button size="icon-sm" variant="ghost" aria-label={st.rename} onClick={() => setEditing({ id: c.id, name: c.name })}><Pencil aria-hidden /></Button>
                      <Button size="icon-sm" variant="ghost" aria-label={t.ui.common.delete} onClick={() => setDelCat(c)}><Trash2 aria-hidden /></Button>
                    </>
                  )}
                </li>
              ))}
              {editing && !editing.id && editing.parentId === p.id && <li className="flex">{editor({ parentId: p.id })}</li>}
            </ul>
          </li>
        ))}
      </ul>
      {editing && !editing.id && editing.parentId == null ? <div className="mt-2 flex">{editor({ parentId: null })}</div> : (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setEditing({ parentId: null, name: '' })}><Plus aria-hidden />{st.addCategory}</Button>
      )}
      <ConfirmDialog open={!!delCat} onOpenChange={(o) => !o && setDelCat(null)} title={st.deleteCategoryTitle(delCat?.name ?? '')} body={st.deleteCategoryBody} confirmLabel={t.ui.common.delete} onConfirm={() => delCat && del.mutate(delCat.id)} />
    </Card>
  );
}

interface AdminUser { id: string; username: string; role: 'admin' | 'user'; status: 'active' | 'disabled'; createdAt: string; lastLoginAt: string | null; totpEnabled: boolean }
function Admin({ me }: { me: Me }) {
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api.get<{ items: AdminUser[] }>('/api/admin/users') });
  const invites = useQuery({ queryKey: ['admin', 'invites'], queryFn: () => api.get<{ items: { id: string; expiresAt: string }[] }>('/api/admin/invites') });
  const backup = useQuery({ queryKey: ['admin', 'backup'], queryFn: () => api.get<{ settings: { enabled: boolean; intervalHours: number; keep: number }; items: { id: string; fileName: string | null; size: number | null; status: string; error: string | null; createdAt: string }[] }>('/api/admin/backup') });
  const [nu, setNu] = useState({ username: '', password: '' });
  const [nuErr, setNuErr] = useState<Record<string, string>>({});
  const [hours, setHours] = useState('72');
  const [link, setLink] = useState<string | null>(null);
  const [del, setDel] = useState<AdminUser | null>(null);
  const create = useApiMutation(() => api.post('/api/admin/users', { ...nu, role: 'user' }), () => setNu({ username: '', password: '' }));
  const setStatus = useApiMutation((x: { id: string; status: string }) => api.put(`/api/admin/users/${x.id}`, { status: x.status }));
  const remove = useApiMutation((id: string) => api.del(`/api/admin/users/${id}`), () => setDel(null));
  const invite = useApiMutation(() => api.post<{ token: string }>('/api/admin/invites', { hours: Number(hours) }).then((r) => { setLink(`${location.origin}/invite/${r.token}`); return r; }));
  const revoke = useApiMutation((id: string) => api.del(`/api/admin/invites/${id}`));
  const [bk, setBk] = useState<{ enabled: boolean; intervalHours: string; keep: string } | null>(null);
  const b = bk ?? (backup.data ? { enabled: backup.data.settings.enabled, intervalHours: String(backup.data.settings.intervalHours), keep: String(backup.data.settings.keep) } : null);
  const saveBackup = useApiMutation(() => api.put('/api/admin/backup', { enabled: b!.enabled, intervalHours: Number(b!.intervalHours), keep: Number(b!.keep) }), () => setBk(null));
  const runBackup = useApiMutation(() => api.post('/api/admin/backup/run'));
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : st.never);
  return (
    <section className="mt-8">
      <h2 className="mb-3 px-1 text-[22px] font-bold">{st.admin}</h2>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle>{st.users}</CardTitle>
          <p className="mb-2 text-[14px] text-text-2">{st.usersLead}</p>
          <ul>
            {(users.data?.items ?? []).map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-2 border-t border-sep py-3 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{u.username}{u.id === me.user.id && <span className="ml-1.5 text-[13px] text-text-2">（{st.you}）</span>}</p>
                  <p className="num text-[13px] text-text-2">{st.roles[u.role]} · {st.lastLogin} {fmt(u.lastLoginAt)}</p>
                </div>
                <StatusTag tone={u.status === 'active' ? 'success' : 'neutral'} label={u.status === 'active' ? st.statusActive : st.statusDisabled} />
                {u.id !== me.user.id && <>
                  <Button size="sm" variant="secondary" onClick={() => setStatus.mutate({ id: u.id, status: u.status === 'active' ? 'disabled' : 'active' })}>{u.status === 'active' ? st.disable : st.enable}</Button>
                  <Button size="sm" variant="destructive" onClick={() => setDel(u)}>{st.deleteUser}</Button>
                </>}
              </li>
            ))}
          </ul>
          <form className="mt-3 grid gap-2 border-t border-sep pt-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); setNuErr({}); create.mutate(undefined, { onError: (x) => x instanceof ApiError && x.field && setNuErr({ [x.field]: x.message }) }); }}>
            <Field label={t.ui.auth.username} error={nuErr.username} htmlFor="nu-u"><Input id="nu-u" autoComplete="off" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /></Field>
            <Field label={t.ui.auth.password} error={nuErr.password} htmlFor="nu-p"><Input id="nu-p" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
            <Button type="submit" variant="secondary">{st.addUser}</Button>
          </form>
        </Card>
        <div className="grid gap-5">
          <Card>
            <CardTitle>{st.invites}</CardTitle>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={st.inviteHours} htmlFor="inv-h">
                <Select id="inv-h" className="w-36" value={hours} onChange={(e) => setHours(e.target.value)}>{[24, 72, 168].map((h) => <option key={h} value={h}>{t.ui.common.days(h / 24)}</option>)}</Select>
              </Field>
              <Button onClick={() => invite.mutate(undefined)}>{st.inviteCreate}</Button>
            </div>
            {link && (
              <div className="mt-3 grid gap-2 rounded-inner bg-inset p-3">
                <p className="text-[13px] text-text-2">{st.inviteLink}</p>
                <code className="text-[14px] break-all select-all">{link}</code>
                <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => navigator.clipboard?.writeText(link).then(() => toast(st.inviteCopied))}><Copy aria-hidden />{st.copy}</Button>
              </div>
            )}
            <ul className="mt-3">
              {!invites.data?.items.length && <li className="text-[14px] text-text-2">{st.inviteNone}</li>}
              {invites.data?.items.map((i) => (
                <li key={i.id} className="num flex items-center justify-between border-t border-sep py-2 text-[14px] first:border-t-0">
                  <span>{st.inviteExpires(fmt(i.expiresAt))}</span>
                  <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>{st.revoke}</Button>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle>{st.backup}</CardTitle>
            <p className="mb-3 text-[14px] text-text-2">{st.backupLead}</p>
            {b && (
              <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); saveBackup.mutate(undefined); }}>
                <Row label={st.backupEnabled}><Switch checked={b.enabled} onCheckedChange={(v) => setBk({ ...b, enabled: v })} aria-label={st.backupEnabled} /></Row>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={st.backupInterval} htmlFor="bk-i"><Input id="bk-i" inputMode="numeric" className="num" value={b.intervalHours} onChange={(e) => setBk({ ...b, intervalHours: e.target.value })} /></Field>
                  <Field label={st.backupKeep} htmlFor="bk-k"><Input id="bk-k" inputMode="numeric" className="num" value={b.keep} onChange={(e) => setBk({ ...b, keep: e.target.value })} /></Field>
                </div>
                <div className="flex gap-2"><Button type="submit" variant="secondary" disabled={!bk}>{t.ui.common.save}</Button><Button type="button" variant="secondary" onClick={() => runBackup.mutate(undefined)}>{st.backupRun}</Button></div>
              </form>
            )}
            <ul className="mt-3">
              {!backup.data?.items.length && <li className="text-[14px] text-text-2">{st.backupNone}</li>}
              {backup.data?.items.slice(0, 8).map((x) => (
                <li key={x.id} className="num flex items-center justify-between gap-2 border-t border-sep py-2 text-[14px] first:border-t-0">
                  <span className="min-w-0 truncate">{x.fileName ?? x.error}</span>
                  <span className="flex shrink-0 items-center gap-2 text-text-2">{fmt(x.createdAt)}{x.status === 'failed' && <StatusTag tone="warning" label={st.backupFailed} status="grace" />}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} title={st.deleteUserTitle} body={st.deleteUserBody} confirmLabel={st.deleteUser} onConfirm={() => del && remove.mutate(del.id)} />
    </section>
  );
}
