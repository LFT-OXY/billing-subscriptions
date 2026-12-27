import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardTitle, Field, StatusTag } from '@/components/common';
import { useApiMutation } from '@/pages/SettingsShared';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { Me } from '@/lib/types';

const st = t.ui.settings;

export function Security({ me }: { me: Me }) {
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
