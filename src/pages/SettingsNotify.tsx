import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Copy, Loader2, Send } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Card, CardTitle, ErrorState, Field, SkeletonRows, StatusTag, dateTime } from '@/components/common';
import { useApiMutation } from '@/pages/SettingsShared';
import { api, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { AUTO_DISABLE_AFTER } from '@shared/notify.ts';

const nt = t.ui.notify;
export const NOTIFY_KEY = ['notify'];
type ChannelStatus = 'enabled' | 'disabled' | 'auto-disabled';
interface BarkChannel { status: ChannelStatus; server: string; keySet: boolean; failCount: number; types: Record<string, boolean> }
interface TelegramChannel { status: ChannelStatus; bound: boolean; account: string | null; rebind: boolean; failCount: number; types: Record<string, boolean>; digest: { enabled: boolean; time: string } }
interface NotifyData { types: string[]; channels: { bark: BarkChannel | null; telegram: TelegramChannel | null }; telegramBot: { username: string } | null }
const CHANNEL_TONE = { none: 'neutral', enabled: 'success', disabled: 'neutral', 'auto-disabled': 'warning' } as const;
const CHANNEL_ICON = { none: undefined, enabled: 'matched', disabled: 'cancelled', 'auto-disabled': 'missed' } as const;

export function NotifyChannels() {
  const q = useQuery({ queryKey: NOTIFY_KEY, queryFn: () => api.get<NotifyData>('/api/notify') });
  return (
    <Card data-notify className="min-w-0">
      <CardTitle>{nt.title}</CardTitle>
      <p className="mb-2 text-[14px] text-text-2">{nt.lead}</p>
      {q.isLoading ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState error={q.error} title={nt.loadFailed} retryLabel={nt.retry} onRetry={() => void q.refetch()} /> : q.data && (
        <>
          <TelegramCard bot={q.data.telegramBot} ch={q.data.channels.telegram} types={q.data.types} />
          <BarkCard key={q.data.channels.bark?.server ?? ""} ch={q.data.channels.bark} types={q.data.types} />
        </>
      )}
    </Card>
  );
}

function BarkCard({ ch, types }: { ch: BarkChannel | null; types: string[] }) {
  const [server, setServer] = useState(ch?.server ?? '');
  const [key, setKey] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const onFieldError = (field: string, message: string) => setErr({ [field]: message });
  const save = useApiMutation(() => api.put<Result>('/api/notify/bark', { server, deviceKey: key }), () => setKey(''), { queryKey: NOTIFY_KEY, onFieldError });
  const toggle = useApiMutation((enabled: boolean) => api.put<Result>('/api/notify/bark/status', { enabled }), undefined, { queryKey: NOTIFY_KEY, onFieldError });
  const { send, test } = useChannelTest('bark');
  const state = ch?.status ?? 'none';
  const dirty = !ch || server.trim() !== ch.server || key.trim() !== '';
  const canSave = dirty && (!!ch?.keySet || key.trim() !== '');
  const hasErr = Object.keys(err).length > 0;
  return (
    <div className="grid gap-4 border-t border-sep pt-4" data-bark={state}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[16px] font-medium">{nt.bark}</p>
          <p className="text-[13px] text-text-2">{nt.barkLead}</p>
          <p className="text-[13px] text-balance text-text-2" data-bark-basic-auth>{nt.basicAuthNote}</p>
        </div>
        <StatusTag tone={CHANNEL_TONE[state]} label={nt.status[state]} status={CHANNEL_ICON[state]} />
      </div>
      {state === 'auto-disabled' && <p className="rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] text-warn-text" role="status">{nt.autoDisabledNote(AUTO_DISABLE_AFTER)}</p>}
      {state === 'disabled' && <p className="text-[13px] text-text-2">{ch?.keySet ? nt.disabledNote : nt.needKeyNote}</p>}
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (canSave && !hasErr) save.mutate(undefined); }}>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <Field label={nt.server} htmlFor="bark-server" hint={nt.serverHint} error={err.server}>
            <Input id="bark-server" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder={nt.serverPlaceholder} value={server} aria-invalid={!!err.server} onChange={(e) => { setServer(e.target.value); setErr({}); }} />
          </Field>
          <Field label={nt.deviceKey} htmlFor="bark-key" required={!ch?.keySet} hint={ch?.keySet ? nt.deviceKeySetHint : nt.deviceKeyHint} error={err.deviceKey}>
            <Input id="bark-key" autoComplete="off" spellCheck={false} data-key-set={ch?.keySet ? '' : undefined} className={ch?.keySet ? 'placeholder:text-text-2' : undefined} placeholder={ch?.keySet ? nt.deviceKeySetPlaceholder : undefined} value={key} aria-invalid={!!err.deviceKey} onChange={(e) => { setKey(e.target.value); setErr({}); }} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={!canSave || hasErr || save.isPending}>{nt.save}</Button>
          {ch?.keySet && <Button type="button" size="sm" variant="secondary" disabled={send.isPending} onClick={() => send.mutate(undefined)}><Send aria-hidden />{send.isPending ? nt.testing : nt.test}</Button>}
          {ch && (state === 'enabled'
            ? <Button type="button" size="sm" variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(false)}>{nt.disable}</Button>
            : <Button type="button" size="sm" variant="secondary" disabled={toggle.isPending || !ch.keySet} onClick={() => toggle.mutate(true)}>{nt.enable}</Button>)}
        </div>
        <TestResult channel="bark" pending={send.isPending} test={test} />
      </form>
      {ch && <ChannelTypes channel="bark" types={types} value={ch.types} active={state === 'enabled'} />}
    </div>
  );
}

type Channel = 'bark' | 'telegram';
/** 测试消息：结果只显示在按钮旁，不弹轻提示；失败不计入连续失败 */
function useChannelTest(channel: Channel) {
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const send = useApiMutation(
    () => { setTest(null); return api.post<Result>(`/api/notify/${channel}/test`).then((r) => { setTest({ ok: true, message: r.message }); return null; }); },
    undefined,
    { queryKey: NOTIFY_KEY, onFieldError: (_f, message) => setTest({ ok: false, message }) },
  );
  return { send, test };
}
export function TestResult({ channel, pending, test, sendingLabel = nt.testing }: { channel: string; pending: boolean; test: { ok: boolean; message: string } | null; sendingLabel?: string }) {
  return (
    <div aria-live="polite" {...{ [`data-${channel}-test`]: '' }}>
      {pending ? <p className="flex items-center gap-1.5 text-[14px] text-text-2"><Loader2 className="size-4 animate-spin" aria-hidden />{sendingLabel}</p>
        : test && <p className={`flex items-start gap-1.5 text-[14px] ${test.ok ? 'text-ok-text' : 'text-warn-text'}`} data-result={test.ok ? 'ok' : 'failed'}>
          {test.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />}<span className="min-w-0 break-words">{test.message}</span>
        </p>}
    </div>
  );
}
function ChannelTypes({ channel, types, value, active }: { channel: Channel; types: string[]; value: Record<string, boolean>; active: boolean }) {
  const setType = useApiMutation((x: Record<string, boolean>) => api.put<Result>(`/api/notify/${channel}/types`, { types: x }), undefined, { queryKey: NOTIFY_KEY });
  return (
    <fieldset className="grid gap-1" {...{ [`data-${channel}-types`]: '' }} data-inactive={active ? undefined : ''}>
      <legend className="text-[15px] font-medium">{nt.types}</legend>
      <p className="mb-1 text-[13px] text-text-2">{active ? nt.typesLead : nt.typesInactive}</p>
      {/* 渠道停用时开关仍可改，文字标签降一档，免得看上去像在生效；65% 下正文对比度仍 ≥4.5:1。开关本身不降，关闭态轨道要保持 ≥3:1 */}
      <div className="grid gap-x-6 sm:grid-cols-2">
        {types.map((k) => (
          <label key={k} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-t border-sep py-1.5 text-[15px] first:border-t-0 sm:[&:nth-child(2)]:border-t-0">
            <span className={`min-w-0 transition-opacity duration-150 ${active ? '' : 'opacity-[.65]'}`}>{nt.typeLabels[k]}</span>
            <Switch checked={value[k] !== false} disabled={setType.isPending} onCheckedChange={(v) => setType.mutate({ [k]: v })} aria-label={nt.typeLabels[k]} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const TG_TONE = { 'no-bot': 'neutral', unbound: 'neutral', pending: 'accent', ...CHANNEL_TONE } as const;
/** 用户的 Telegram 卡片：管理员未配置 / 未绑定 / 绑定码已生成 / 已绑定（已启用、已停用、已自动停用） */
function TelegramCard({ bot, ch, types }: { bot: { username: string } | null; ch: TelegramChannel | null; types: string[] }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const bound = !!ch?.bound;
  const pending = !!bot && !bound && !!link;
  // 绑定码已生成时每 3 秒刷新一次，用户在 Telegram 里点了开始，这里就变成已绑定
  useQuery({ queryKey: NOTIFY_KEY, queryFn: () => api.get<NotifyData>('/api/notify'), refetchInterval: pending ? 3000 : false });
  const bind = useApiMutation(() => api.post<{ link: string; expiresAt: string }>('/api/notify/telegram/bind-code').then((r) => { setLink({ url: r.link, expiresAt: r.expiresAt }); return null; }));
  const unbind = useApiMutation(() => api.del<Result>('/api/notify/telegram/binding'), () => setLink(null), { queryKey: NOTIFY_KEY });
  const toggle = useApiMutation((enabled: boolean) => api.put<Result>('/api/notify/telegram/status', { enabled }), undefined, { queryKey: NOTIFY_KEY });
  const { send, test } = useChannelTest('telegram');
  const state = !bot ? 'no-bot' : !bound ? (pending ? 'pending' : 'unbound') : ch!.status;
  const label = nt.tgStatus[state] ?? nt.status[state];
  const expired = !!link && Date.parse(link.expiresAt) <= Date.now();
  return (
    <div className="grid gap-4 border-t border-sep pt-4" data-telegram={state}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[16px] font-medium">{nt.telegram}</p>
          <p className="text-[13px] text-text-2">{nt.telegramLead}</p>
        </div>
        <StatusTag tone={TG_TONE[state]} label={label} status={state in CHANNEL_ICON ? CHANNEL_ICON[state as ChannelStatus] : undefined} />
      </div>
      {state === 'no-bot' && (
        <div className="rounded-inner bg-inset px-3 py-2.5" role="status">
          <p className="text-[15px] font-medium">{nt.tgNoBot}</p>
          <p className="text-[13px] text-text-2">{nt.tgNoBotHint}</p>
        </div>
      )}
      {state === 'unbound' && (
        <>
          <p className="text-[13px] text-text-2" data-telegram-unbound-note={ch?.rebind ? 'rebind' : 'plain'}>{ch?.rebind ? nt.tgNeedBind : nt.tgUnboundNote}</p>
          <div><Button size="sm" disabled={bind.isPending} onClick={() => bind.mutate(undefined)}><Send aria-hidden />{nt.tgBind}</Button></div>
        </>
      )}
      {state === 'pending' && link && (
        <div className="grid gap-2.5 rounded-inner bg-inset p-3" data-telegram-link>
          <p className="text-[14px]">{nt.tgLinkLead(bot!.username)}</p>
          <code className="text-[14px] break-all select-all">{link.url}</code>
          <p className="num text-[13px] text-text-2">{expired ? nt.tgLinkExpired : nt.tgLinkExpires(dateTime(link.expiresAt))}</p>
          <div className="flex flex-wrap items-center gap-2">
            {!expired && <a className={buttonVariants({ size: 'sm' })} href={link.url} target="_blank" rel="noreferrer noopener">{nt.tgOpenLink}</a>}
            {!expired && <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard?.writeText(link.url).then(() => toast(nt.tgCopied, 'success'))}><Copy aria-hidden />{nt.tgCopyLink}</Button>}
            <Button size="sm" variant="secondary" disabled={bind.isPending} onClick={() => bind.mutate(undefined)}>{nt.tgRegenerate}</Button>
          </div>
          {!expired && <p className="flex items-center gap-1.5 text-[13px] text-text-2" aria-live="polite"><Loader2 className="size-3.5 animate-spin" aria-hidden />{nt.tgWaiting}</p>}
        </div>
      )}
      {bound && ch && (
        <>
          {state === 'auto-disabled' && <p className="rounded-inner bg-warn-soft px-3 py-2.5 text-[14px] text-warn-text" role="status">{nt.tgAutoDisabledNote(AUTO_DISABLE_AFTER)}</p>}
          {state === 'disabled' && <p className="text-[13px] text-text-2">{nt.tgDisabledNote}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2" data-telegram-account>
            <p className="min-w-0 text-[15px]"><span className="text-text-2">{nt.tgAccount}</span> <span className="font-medium break-all">{ch.account}</span></p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" disabled={send.isPending} onClick={() => send.mutate(undefined)}><Send aria-hidden />{send.isPending ? nt.testing : nt.test}</Button>
            {state === 'enabled'
              ? <Button size="sm" variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(false)}>{nt.disable}</Button>
              : <Button size="sm" variant="secondary" disabled={toggle.isPending} onClick={() => toggle.mutate(true)}>{nt.enable}</Button>}
            <Button size="sm" variant="secondary" disabled={unbind.isPending} onClick={() => unbind.mutate(undefined)}>{nt.tgUnbind}</Button>
          </div>
          <TestResult channel="telegram" pending={send.isPending} test={test} />
          <DigestSettings digest={ch.digest} active={state === 'enabled'} />
        </>
      )}
      {ch && bot && <ChannelTypes channel="telegram" types={types} value={ch.types} active={state === 'enabled'} />}
    </div>
  );
}

/** 每日草稿汇总：开关与发送时间（用户时区）；只在已绑定时出现。渠道停用时仍可改，开关以外的部分降一档并说明暂不发送（同 ChannelTypes） */
function DigestSettings({ digest, active }: { digest: { enabled: boolean; time: string }; active: boolean }) {
  const [time, setTime] = useState(digest.time);
  const [saved, setSaved] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = useApiMutation((x: { enabled?: boolean; time?: string }) => api.put<Result>('/api/notify/telegram/digest', x), undefined, { queryKey: NOTIFY_KEY, onFieldError: (_f, message) => setErr(message) });
  const dirty = time !== digest.time;
  // 65% 下正文对比度仍 ≥4.5:1（与 ChannelTypes 相同）；开关不套 dim，关闭态轨道要保持 ≥3:1
  const dim = `transition-opacity duration-150 ${active ? '' : 'opacity-[.65]'}`;
  return (
    <div className="grid gap-3 border-t border-sep pt-4" data-telegram-digest={digest.enabled ? 'on' : 'off'} data-inactive={active ? undefined : ''}>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[15px] font-medium">{nt.digestTitle}</span>
          <span className="block text-[13px] text-text-2" data-telegram-digest-note={active ? undefined : 'inactive'}>{active ? nt.digestLead : nt.digestInactive}</span>
        </span>
        <Switch checked={digest.enabled} disabled={save.isPending} onCheckedChange={(v) => save.mutate({ enabled: v })} aria-label={nt.digestTitle} />
      </label>
      <div className={dim}>
        {digest.enabled ? (
          <form onSubmit={(e) => { e.preventDefault(); if (dirty && !err) save.mutate({ time }, { onSuccess: () => setSaved(time) }); }}>
            <Field label={nt.digestTime} htmlFor="tg-digest-time" error={err ?? undefined}>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="tg-digest-time" type="time" step={60} required className="num w-36" value={time} aria-invalid={!!err} onChange={(e) => { setTime(e.target.value); setErr(null); setSaved(null); }} />
                <Button type="submit" size="sm" variant="secondary" disabled={!dirty || !time || !!err || save.isPending}>{nt.digestSave}</Button>
                <span aria-live="polite" data-telegram-digest-saved={saved && !dirty ? '' : undefined}>
                  {saved && !dirty && <span className="flex items-center gap-1.5 text-[14px] text-ok-text"><CheckCircle2 className="size-4 shrink-0" aria-hidden /><span className="num">{nt.digestSaved(saved)}</span></span>}
                </span>
              </div>
            </Field>
          </form>
        ) : <p className="text-[13px] text-text-2">{nt.digestOffNote}</p>}
      </div>
    </div>
  );
}
