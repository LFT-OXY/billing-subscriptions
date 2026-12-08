import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { resetIntro } from '@/lib/intro';

const au = t.ui.auth;
function Frame({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  const insecure = typeof location !== 'undefined' && location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname);
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <span className="mb-6 grid size-14 place-items-center rounded-[16px] bg-accent-c text-white shadow-[0_6px_18px_rgba(10,132,255,.35)]"><CalendarCheck className="size-8" aria-hidden /></span>
        <h1 className="text-[28px] leading-tight font-bold">{title}</h1>
        <p className="mt-1 mb-6 text-[15px] text-text-2">{lead}</p>
        {insecure && <p className="mb-4 flex items-start gap-2 rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] text-warn-text"><ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{au.insecure}</p>}
        <div className="card p-5">{children}</div>
      </div>
    </div>
  );
}
function useCredForm(submitFn: (b: { username: string; password: string; code?: string }) => Promise<unknown>, after: () => void) {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await submitFn({ username, password, ...(needCode ? { code } : {}) });
      after();
    } catch (err) {
      if (err instanceof ApiError) {
        if ((err.body as { totpRequired?: boolean } | null)?.totpRequired) {
          if (needCode) setErrors({ code: err.message });
          setNeedCode(true);
        } else setErrors({ [err.field ?? 'form']: err.message });
      } else setErrors({ form: String(err) });
    } finally {
      setBusy(false);
    }
  };
  return { username, setU, password, setP, code, setCode, needCode, errors, busy, submit };
}
function CredFields({ f, newPassword }: { f: ReturnType<typeof useCredForm>; newPassword?: boolean }) {
  return (
    <>
      <Field label={au.username} error={f.errors.username} htmlFor="u"><Input id="u" autoFocus autoComplete="username" value={f.username} onChange={(e) => f.setU(e.target.value)} aria-invalid={!!f.errors.username} /></Field>
      <Field label={au.password} error={f.errors.password} hint={newPassword ? au.passwordHint : undefined} htmlFor="p">
        <Input id="p" type="password" autoComplete={newPassword ? 'new-password' : 'current-password'} value={f.password} onChange={(e) => f.setP(e.target.value)} aria-invalid={!!f.errors.password} />
      </Field>
      {f.needCode && <Field label={au.code} error={f.errors.code} hint={au.codeHint} htmlFor="c"><Input id="c" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="num text-[20px] tracking-[0.3em]" value={f.code} onChange={(e) => f.setCode(e.target.value)} /></Field>}
      {f.errors.form && <p role="alert" className="text-[14px] font-medium text-warn-text">{f.errors.form}</p>}
    </>
  );
}

export function Setup() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const f = useCredForm((b) => api.post('/api/setup', b), () => { resetIntro(); void qc.invalidateQueries(); navigate('/'); });
  return (
    <Frame title={au.setupTitle} lead={au.setupLead}>
      <form className="grid gap-4" onSubmit={f.submit} noValidate><CredFields f={f} newPassword /><Button type="submit" disabled={f.busy}>{au.setupSubmit}</Button></form>
    </Frame>
  );
}
export function Login() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const f = useCredForm((b) => api.post('/api/auth/login', b), () => { resetIntro(); void qc.invalidateQueries(); navigate('/'); });
  return (
    <Frame title={au.loginTitle} lead={au.loginLead}>
      <form className="grid gap-4" onSubmit={f.submit} noValidate><CredFields f={f} /><Button type="submit" disabled={f.busy}>{au.loginSubmit}</Button></form>
    </Frame>
  );
}
export function Invite() {
  const { token = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const valid = useQuery({ queryKey: ['invite', token], queryFn: () => api.get<{ valid: boolean }>(`/api/invites/${token}`) });
  const f = useCredForm((b) => api.post(`/api/invites/${token}/accept`, b), () => { resetIntro(); void qc.invalidateQueries(); navigate('/'); });
  return (
    <Frame title={au.inviteTitle} lead={au.inviteLead}>
      {valid.data?.valid === false ? <p className="text-[15px] text-text-2">{au.inviteInvalid}</p> : (
        <form className="grid gap-4" onSubmit={f.submit} noValidate><CredFields f={f} newPassword /><Button type="submit" disabled={f.busy || !valid.data}>{au.inviteSubmit}</Button></form>
      )}
    </Frame>
  );
}
