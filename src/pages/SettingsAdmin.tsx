import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Card, CardTitle, ConfirmDialog, ErrorState, Field, SkeletonRows, StatusTag, dateTime } from '@/components/common';
import { Select } from '@/components/ui/select';
import { Row, useApiMutation } from '@/pages/SettingsShared';
import { NOTIFY_KEY, TestResult } from '@/pages/SettingsNotify';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import type { Me } from '@/lib/types';

const st = t.ui.settings;
const nt = t.ui.notify;

interface AdminUser { id: string; username: string; role: 'admin' | 'user'; status: 'active' | 'disabled'; createdAt: string; lastLoginAt: string | null; totpEnabled: boolean }
export function Admin({ me }: { me: Me }) {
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
  const fmt = (iso: string | null) => (iso ? dateTime(iso) : st.never);
  return (
    <>
      <div className="grid gap-5">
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
                <Select id="inv-h" className="w-36" value={hours} onValueChange={setHours} items={[24, 72, 168].map((h) => ({ value: String(h), label: t.ui.common.days(h / 24) }))} />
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
          <TelegramAdmin />
          <NotifyAdmin />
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
    </>
  );
}

const NOTIFY_ADMIN_KEY = ['admin', 'notify'];
function NotifyAdmin() {
  const q = useQuery({ queryKey: NOTIFY_ADMIN_KEY, queryFn: () => api.get<{ allowPrivateBark: boolean }>('/api/admin/notify') });
  const save = useApiMutation((allowPrivateBark: boolean) => api.put<Result>('/api/admin/notify', { allowPrivateBark }), undefined, { queryKey: NOTIFY_ADMIN_KEY });
  return (
    <Card data-notify-admin>
      <CardTitle>{nt.adminTitle}</CardTitle>
      <p className="mb-1 text-[14px] text-text-2">{nt.adminLead}</p>
      {q.isLoading ? <SkeletonRows rows={1} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} className="py-5" /> : q.data && (
        <Row label={nt.allowPrivate} hint={nt.allowPrivateHint}>
          <Switch checked={q.data.allowPrivateBark} disabled={save.isPending} onCheckedChange={(v) => save.mutate(v)} aria-label={nt.allowPrivate} />
        </Row>
      )}
    </Card>
  );
}

const TG_ADMIN_KEY = ['admin', 'telegram'];
/** 管理区「Telegram 机器人」：未配置 / 已配置（只显示 bot 用户名）/ 测试连接中 / 成功 / 失败；清空要确认 */
function TelegramAdmin() {
  const q = useQuery({ queryKey: TG_ADMIN_KEY, queryFn: () => api.get<{ configured: boolean; username: string | null }>('/api/admin/telegram') });
  const [token, setToken] = useState('');
  const [err, setErr] = useState<string | undefined>();
  const [confirm, setConfirm] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const qc = useQueryClient();
  // bot 变了会影响成员的通知设置：只刷新 Telegram 管理与通知渠道两类数据
  const after = () => { setToken(''); setTest(null); void qc.invalidateQueries({ queryKey: NOTIFY_KEY }); };
  const save = useApiMutation((v: string) => api.put<Result>('/api/admin/telegram', { token: v }), after, { queryKey: TG_ADMIN_KEY, onFieldError: (_f, message) => setErr(message) });
  const run = useApiMutation(
    () => { setTest(null); return api.post<Result>('/api/admin/telegram/test').then((r) => { setTest({ ok: true, message: r.message }); return null; }); },
    undefined,
    { queryKey: TG_ADMIN_KEY, onFieldError: (_f, message) => setTest({ ok: false, message }) },
  );
  const configured = !!q.data?.configured;
  return (
    <Card data-telegram-admin={q.data ? (configured ? 'configured' : 'none') : undefined}>
      <CardTitle extra={q.data && <StatusTag tone={configured ? 'success' : 'neutral'} label={nt.tgAdminStatus[configured ? 'configured' : 'none']} status={configured ? 'matched' : undefined} />}>{nt.tgAdminTitle}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{nt.tgAdminLead}</p>
      {q.isLoading ? <SkeletonRows rows={1} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} className="py-5" /> : q.data && (
        <div className="grid gap-3">
          {configured && <p className="text-[16px] font-medium" data-telegram-bot>@{q.data.username}</p>}
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (token.trim() && !err) save.mutate(token); }}>
            <Field label={nt.tgToken} htmlFor="tg-token" required={!configured} hint={configured ? `${nt.tgTokenSetHint}。${nt.tgSwitchNote}` : nt.tgTokenHint} error={err}>
              <Input id="tg-token" autoComplete="off" spellCheck={false} className={configured ? 'placeholder:text-text-2' : undefined} placeholder={configured ? nt.tgTokenSetPlaceholder : undefined} value={token} aria-invalid={!!err} onChange={(e) => { setToken(e.target.value); setErr(undefined); }} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={!token.trim() || !!err || save.isPending}>{save.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}{nt.save}</Button>
              {configured && <Button type="button" size="sm" variant="secondary" disabled={run.isPending} onClick={() => run.mutate(undefined)}>{run.isPending ? nt.tgTesting : nt.tgTest}</Button>}
              {configured && <Button type="button" size="sm" variant="destructive" onClick={() => setConfirm(true)}>{nt.tgClear}</Button>}
            </div>
            <TestResult channel="telegram-admin" pending={run.isPending} test={test} sendingLabel={nt.tgTesting} />
          </form>
        </div>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={nt.tgClearTitle} body={nt.tgClearBody} confirmLabel={nt.tgClear} busy={save.isPending} onConfirm={() => save.mutate('', { onSuccess: () => setConfirm(false) })} />
    </Card>
  );
}
