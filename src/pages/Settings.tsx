import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { AlertTriangle, Bell, Bot, CheckCircle2, ChevronLeft, ChevronRight, Coins, Copy, Database, Download, FolderTree, KeyRound, Loader2, Pencil, Plus, Send, ShieldCheck, Trash2, Upload, UserRound, UsersRound, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardTitle, ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Segmented, SkeletonRows, StatusTag, dateTime } from '@/components/common';
import { Select } from '@/components/ui/select';
import { GlassCard } from '@/components/GlassCard';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { DatePicker } from '@/components/ui/calendar';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useLedgerAction, useMe } from '@/lib/queries';
import type { FxDay, Me } from '@/lib/types';
import { parseRatePaste, splitBatchError, type BatchErrorBody } from '@/lib/fx-paste';
import { reduced } from '@/lib/motion';
import { addMonths } from '@shared/dates.ts';
import { GLASS_TINTS, SETTINGS_SECTIONS, type SettingsSection } from '@shared/settings.ts';
import { AUTO_DISABLE_AFTER } from '@shared/notify.ts';

const st = t.ui.settings;
const TIMEZONES = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

/** 非账本接口的写操作。queryKey 只刷新这一类数据（不写时全部刷新）；onFieldError 接管带字段的报错，显示在字段旁而不弹轻提示 */
function useApiMutation<V>(fn: (v: V) => Promise<unknown>, after?: () => void, opts: { queryKey?: QueryKey; onFieldError?: (field: string, message: string) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      const m = (r as { message?: string })?.message;
      if (m) toast(m, 'success');
      void qc.invalidateQueries(opts.queryKey ? { queryKey: opts.queryKey } : undefined);
      after?.();
    },
    onError: (e) => {
      if (opts.onFieldError && e instanceof ApiError && e.field) opts.onFieldError(e.field, e.message);
      else toast(e instanceof Error ? e.message : String(e), 'warning');
    },
  });
}
/** note 是说明的第二句，单独成行，免得一长句把右侧按钮挤到下一行 */
function Row({ label, hint, note, children }: { label: string; hint?: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sep py-3.5 first:border-t-0">
      <div className="min-w-0"><p className="text-[16px] font-medium">{label}</p>{hint && <p className="text-[13px] text-text-2">{hint}</p>}{note && <p className="text-[13px] text-text-2">{note}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const GROUP_ICONS: Record<SettingsSection, LucideIcon> = {
  personal: UserRound, security: ShieldCheck, data: Database, fx: Coins, catalog: FolderTree, ai: Bot, notify: Bell, admin: UsersRound,
};
const NEEDS_HEADING = new Set<SettingsSection>(['catalog', 'admin']);
// 「分类与商户」卡片的行标题就是组名：小标题只给读屏，画面上不重复
const SR_ONLY_HEADING = new Set<SettingsSection>(['catalog']);

function GroupContent({ id, me }: { id: SettingsSection; me: Me }) {
  switch (id) {
    case 'personal': return <Personal me={me} />;
    case 'security': return <Security me={me} />;
    case 'data': return <Data />;
    case 'fx': return <Fx today={me.today} />;
    case 'catalog': return <CatalogEntry />;
    case 'ai': return <McpAccess />;
    case 'notify': return <NotifyChannels />;
    case 'admin': return <Admin me={me} />;
  }
}

const DESKTOP = '(min-width: 768px)';
const subscribeDesktop = (cb: () => void) => { const m = window.matchMedia(DESKTOP); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const useDesktop = () => useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches);
const scrollToGroup = (id: string, smooth: boolean) => document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: smooth && !reduced() ? 'smooth' : 'auto', block: 'start' });
const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * 设置页：桌面左侧分组导航 + 右侧单列（一次一组），手机单列长页 + 顶部吸附锚点；当前分组写在网址 section 参数里。
 * 两种布局是同一棵树、只靠断点样式切换，改变窗口宽度或切组时各组的输入与翻页状态不丢。
 */
export function Settings() {
  const me = useMe();
  const desktop = useDesktop();
  const [params, setParams] = useSearchParams();
  const isAdmin = me.data?.user.role === 'admin';
  const groups = SETTINGS_SECTIONS.filter((g) => g !== 'admin' || isAdmin);
  const section = groups.find((g) => g === params.get('section'));
  const current = section ?? groups[0];
  const ready = !!me.data;
  const content = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  // 手机上滚动经过的分组（锚点高亮与 aria-current 跟它走）；桌面跟网址
  const [visible, setVisible] = useState<SettingsSection>(current);
  const first = useRef(true);

  // 手机：网址里的分组变了（进入页面、点锚点、从提醒跳到同页别的组）就滚到该组
  useEffect(() => {
    if (!ready || desktop || !section) return;
    const initial = first.current;
    first.current = false;
    scrollToGroup(section, !initial);
    if (!initial || !content.current) return;
    // 首次定位后上方各组数据陆续加载会把目标往下推：用户动手之前，内容尺寸一变就重新对齐，最多 3 秒
    const ro = new ResizeObserver(() => scrollToGroup(section, false));
    ro.observe(content.current);
    const stop = () => { ro.disconnect(); clearTimeout(timer); USER_INPUT.forEach((e) => window.removeEventListener(e, stop)); };
    const timer = setTimeout(stop, 3000);
    USER_INPUT.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    return stop;
  }, [ready, desktop, section]);

  // 手机：取锚点条下方一段视口里最靠上的分组作为当前分组
  useEffect(() => {
    if (!ready || desktop || !content.current) return;
    const hit = new Map<string, boolean>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) hit.set((e.target as HTMLElement).dataset.settingsGroup!, e.isIntersecting);
      const top = SETTINGS_SECTIONS.find((g) => hit.get(g));
      if (top) setVisible(top);
    }, { rootMargin: '-112px 0px -55% 0px' });
    content.current.querySelectorAll('[data-settings-group]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ready, desktop, isAdmin]);

  // 当前锚点不在锚点条可见范围里时横向带过去
  useEffect(() => {
    const bar = nav.current;
    const btn = bar?.querySelector<HTMLElement>(`[data-group="${visible}"]`);
    if (desktop || !bar || !btn) return;
    if (btn.offsetLeft < bar.scrollLeft || btn.offsetLeft + btn.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollTo({ left: btn.offsetLeft - 16 });
  }, [visible, desktop]);

  if (!me.data) return null;
  const select = (id: SettingsSection) => {
    if (!desktop && id === section) { scrollToGroup(id, true); return; }
    const next = new URLSearchParams(params);
    next.set('section', id);
    setParams(next, { replace: true });
    if (desktop) window.scrollTo({ top: 0 });
  };
  return (
    <>
      <PageHeader title={st.title} />
      <div className="md:grid md:grid-cols-[208px_minmax(0,1fr)] md:items-start md:gap-8">
        {/* 桌面：左侧竖排吸顶；手机：吸附在顶栏（h-14）下方的横向锚点条 */}
        <nav ref={nav} aria-label={st.groupsLabel} className="sticky top-14 z-30 -mx-4 mb-5 flex gap-1.5 overflow-x-auto bg-bg/85 px-4 py-2 backdrop-blur [scrollbar-width:none] md:top-24 md:z-auto md:mx-0 md:mb-0 md:grid md:gap-0.5 md:overflow-visible md:bg-transparent md:p-0 md:backdrop-blur-none">
          {groups.map((g) => {
            const onDesktop = g === current;
            const onMobile = g === visible;
            const Icon = GROUP_ICONS[g];
            return (
              <button key={g} type="button" data-group={g} aria-current={(desktop ? onDesktop : onMobile) || undefined} onClick={() => select(g)}
                className={cn(
                  'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  'md:h-10 md:gap-2.5 md:rounded-ctl md:text-left md:text-[15px] md:shadow-none',
                  onMobile ? 'bg-accent-soft text-accent-text' : 'bg-fill text-text-2 hover:text-text',
                  onDesktop ? 'md:bg-card md:text-text md:shadow-[0_1px_3px_rgba(0,0,0,.08)]' : 'md:bg-transparent md:text-text-2 md:hover:bg-fill md:hover:text-text',
                )}>
                <Icon className={cn('size-4 shrink-0 md:size-[18px]', onDesktop ? 'md:text-accent-text' : 'md:text-current')} aria-hidden />{st.groups[g]}
              </button>
            );
          })}
        </nav>
        <div ref={content} className="grid min-w-0 grid-cols-1 gap-8 md:max-w-[720px]" data-settings-content={current}>
          {groups.map((g) => (
            <div key={g} id={`settings-${g}`} data-settings-group={g} className={cn('grid min-w-0 scroll-mt-[120px] grid-cols-1 gap-5', g !== current && 'md:hidden')}>
              {/* 这两组的卡片没有自带标题，补一个分组小标题；其余分组卡片标题就是组名，不重复 */}
              {NEEDS_HEADING.has(g) && <h2 className={cn('px-1 text-[13px] font-semibold tracking-wide text-text-2', SR_ONLY_HEADING.has(g) && 'sr-only')}>{st.groups[g]}</h2>}
              <GroupContent id={g} me={me.data!} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Personal({ me }: { me: Me }) {
  const save = useApiMutation((x: Partial<Me['settings']>) => api.put('/api/me/settings', x));
  const reimbursementSetting = useApiMutation((enabled: boolean) => api.put('/api/me/settings', { reimbursementsEnabled: enabled }), undefined, { queryKey: ['me'] });
  const refreshing = useMe().isFetching;
  const s = me.settings;
  const zones = TIMEZONES.includes(s.timezone) ? TIMEZONES : [s.timezone, ...TIMEZONES];
  return (
    <Card>
      <CardTitle>{st.personal}</CardTitle>
      <Row label={st.theme}>
        <Segmented label={st.theme} value={s.theme} onChange={(theme) => save.mutate({ theme })} options={(['light', 'dark', 'system'] as const).map((k) => ({ value: k, label: st.themes[k] }))} />
      </Row>
      <Row label={st.glassTint} hint={st.glassTintHint}>
        <Segmented label={st.glassTint} value={s.glassTint} onChange={(glassTint) => save.mutate({ glassTint })} options={GLASS_TINTS.map((k) => ({ value: k, label: st.glassTints[k] }))} />
      </Row>
      <div className="lg-stage lg-halo mb-3.5 h-[176px]" data-glass-preview>
        <GlassCard size="preview" />
      </div>
      <Row label={st.reduceMotion} hint={st.reduceMotionHint}><Switch checked={s.reduceMotion} onCheckedChange={(v) => save.mutate({ reduceMotion: v })} aria-label={st.reduceMotion} /></Row>
      <Row label={st.reimbursements} hint={st.reimbursementsHint} note={st.reimbursementsNote}>
        {s.reimbursementsEnabled && <Link to="/reimbursements" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{st.openReimbursements}</Link>}
        <Switch checked={s.reimbursementsEnabled} disabled={reimbursementSetting.isPending || refreshing} onCheckedChange={(enabled) => reimbursementSetting.mutate(enabled)} aria-label={st.reimbursements} />
      </Row>
      <Row label={st.timezone} hint={st.timezoneHint}>
        <Select aria-label={st.timezone} className="h-10 w-auto" value={s.timezone} onValueChange={(v) => save.mutate({ timezone: v })} items={zones.map((z) => ({ value: z, label: z }))} />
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

type FxCur = 'USD' | 'JPY';
const FX_MAX = 366;
const FX_TONE = { auto: 'neutral', manual: 'accent', missing: 'warning' } as const;

function Fx({ today }: { today: string }) {
  const q = useQuery({ queryKey: ['ledger', 'fx'], queryFn: () => api.get<{ date: string; rates: { currency: string; rate: number | null; rateDate: string | null; fallback: boolean }[] }>('/api/fx') });
  const [currency, setCurrency] = useState<FxCur>('USD');
  return (
    <Card>
      <CardTitle>{st.fx}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{st.fxLead}</p>
      {/* 当前汇率单独取数；失败只影响这一块，月视图与批量填写用 /api/me 的今天照常可用 */}
      <div className="mb-4" data-fx-current>
        {q.isLoading ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState error={q.error} title={st.fxCurrentFailed} retryLabel={st.fxCurrentRetry} onRetry={() => void q.refetch()} /> : q.data && (
          <ul>
            <li className="pb-1 text-[13px] text-text-2">{st.fxToday(q.data.date)}</li>
            {q.data.rates.map((r) => (
              <li key={r.currency} className="num flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-sep py-2.5 text-[15px] first:border-t-0">
                <span className="whitespace-nowrap">1 {r.currency} = {r.rate ?? '—'} CNY</span>
                {r.rateDate ? <StatusTag tone={r.fallback ? 'warning' : 'neutral'} label={r.fallback ? `${t.ui.tx.fxFallback} · ${st.fxFrom(r.rateDate)}` : st.fxFrom(r.rateDate)} /> : <span className="text-[13px] text-text-2">{st.fxNone}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sep pt-4">
        <p className="text-[16px] font-medium">{st.fxHistory}</p>
        <Segmented label={st.fxCurrency} value={currency} onChange={setCurrency} options={(['USD', 'JPY'] as const).map((c) => ({ value: c, label: `${c} · ${t.currency[c]}` }))} />
      </div>
      <FxMonth key={currency} currency={currency} today={today} />
      <FxBatch currency={currency} />
    </Card>
  );
}

/** 月视图：每天的汇率与来源；手动的可勾选批量删除，每天都可单独改 */
function FxMonth({ currency, today }: { currency: FxCur; today: string }) {
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({ queryKey: ['ledger', 'fx-month', currency, month], queryFn: () => api.get<{ days: FxDay[]; lastManual: string | null }>(`/api/fx/month?${new URLSearchParams({ currency, month })}`) });
  // 翻页上限：当月与最晚一条手动汇率所在月中较晚的
  const lastManualMonth = q.data?.lastManual?.slice(0, 7) ?? '';
  const maxMonth = lastManualMonth > thisMonth ? lastManualMonth : thisMonth;
  // 今天之后的日子只显示填过手动汇率的，免得当月一长串「缺失」
  const days = (q.data?.days ?? []).filter((d) => d.date <= today || d.source === 'manual');
  const manual = days.filter((d) => d.source === 'manual').map((d) => d.date);
  const [picked, setPicked] = useState<string[]>([]);
  const sel = picked.filter((d) => manual.includes(d));
  const [confirm, setConfirm] = useState(false);
  const del = useLedgerAction(() => api.post<Result>('/api/fx/batch-delete', { currency, dates: sel }), { onDone: () => { setPicked([]); setConfirm(false); } });
  const [editing, setEditing] = useState<string | null>(null);
  const go = (n: number) => { setMonth(addMonths(month, n)); setPicked([]); setEditing(null); };
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <Button size="icon-sm" variant="ghost" aria-label={st.fxPrevMonth} onClick={() => go(-1)}><ChevronLeft aria-hidden /></Button>
        <p className="num text-[15px] font-semibold" aria-live="polite">{t.date.ym(month)}</p>
        <Button size="icon-sm" variant="ghost" aria-label={st.fxNextMonth} disabled={month >= maxMonth} onClick={() => go(1)}><ChevronRight aria-hidden /></Button>
      </div>
      {manual.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-inner bg-inset px-3 py-2">
          <label className="flex min-h-11 items-center gap-2 text-[14px]">
            <Checkbox checked={sel.length === manual.length} onCheckedChange={(on) => setPicked(on ? manual : [])} />
            {sel.length ? st.fxSelected(sel.length) : st.fxSelectAll}
          </label>
          <Button size="sm" variant="destructive" disabled={!sel.length} onClick={() => setConfirm(true)}><Trash2 aria-hidden />{st.fxDeleteSelected}</Button>
        </div>
      )}
      {q.isLoading ? <SkeletonRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <ul className="mt-1" data-fx-month={month}>
          {days.map((d) => editing === d.date
            ? <FxEditRow key={d.date} currency={currency} day={d} onClose={() => setEditing(null)} />
            : (
              <li key={d.date} data-fx-day={d.date} className="flex min-h-11 items-center gap-2 border-t border-sep text-[14px] first:border-t-0">
                {/* 勾选框外包 44px 点击区 */}
                <label className="-ml-2 flex size-11 shrink-0 items-center justify-center">
                  {d.source === 'manual' && <Checkbox aria-label={st.fxSelect(d.date)} checked={sel.includes(d.date)} onCheckedChange={() => setPicked(sel.includes(d.date) ? sel.filter((x) => x !== d.date) : [...sel, d.date])} />}
                </label>
                <span className="num w-[4.5rem] shrink-0">{t.date.md(d.date)}</span>
                {/* 汇率数字不截断，只让「自动 x」让位；手机上缺失标签只写「用 某日」，给汇率留出位置 */}
                <span className="num flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0">{d.rate ?? '—'}</span>
                  {d.source === 'manual' && d.autoRate != null && <span className="min-w-0 truncate text-[13px] text-text-2">{st.fxAutoWas(d.autoRate)}</span>}
                </span>
                {d.source === 'missing' && d.rateDate ? (
                  <>
                    <StatusTag tone={FX_TONE.missing} label={`${st.fxSource.missing} · ${st.fxUsing(t.date.md(d.rateDate))}`} className="max-md:hidden" />
                    <StatusTag tone={FX_TONE.missing} label={st.fxUsing(t.date.md(d.rateDate))} className="md:hidden" />
                  </>
                ) : <StatusTag tone={FX_TONE[d.source]} label={st.fxSource[d.source]} />}
                <Button size="icon-sm" variant="ghost" aria-label={st.fxEdit(d.date)} className="-mr-2 size-11" onClick={() => setEditing(d.date)}><Pencil aria-hidden /></Button>
              </li>
            ))}
        </ul>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={st.fxDeleteManyTitle(sel.length)} body={st.fxDeleteManyBody} confirmLabel={t.ui.common.delete} busy={del.isPending} onConfirm={() => del.mutate(undefined)} />
    </div>
  );
}

function FxEditRow({ currency, day, onClose }: { currency: FxCur; day: FxDay; onClose: () => void }) {
  const [rate, setRate] = useState(day.source === 'missing' ? '' : String(day.rate ?? ''));
  const [err, setErr] = useState('');
  const save = useLedgerAction(() => api.put<Result>('/api/fx', { date: day.date, currency, rate: Number(rate) }), { fieldErrors: true, onDone: onClose });
  const id = `fx-edit-${day.date}`;
  return (
    <li className="border-t border-sep py-2 first:border-t-0">
      <form className="flex flex-wrap items-start gap-2" onSubmit={(e) => { e.preventDefault(); setErr(''); save.mutate(undefined, { onError: (x) => { if (x instanceof ApiError && x.field) setErr(x.message); } }); }}>
        <Field label={`${t.date.md(day.date)} · ${st.fxRateOf(currency)}`} error={err} htmlFor={id} className="min-w-0 flex-1 basis-40">
          <Input id={id} inputMode="decimal" className="num" autoFocus value={rate} aria-invalid={!!err || undefined} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <div className="flex gap-2 pt-[26px]">
          <Button type="submit" size="sm" disabled={!rate || save.isPending}>{t.ui.common.save}</Button>
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
        </div>
      </form>
    </li>
  );
}

/** 批量填写：日期范围填同一汇率，或粘贴「日期,汇率」两列先预览再保存 */
function FxBatch({ currency }: { currency: FxCur }) {
  const [mode, setMode] = useState<'range' | 'paste'>('range');
  const [range, setRange] = useState({ from: '', to: '', rate: '' });
  const [err, setErr] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [rowErr, setRowErr] = useState<Record<number, string>>({});
  const rows = parseRatePaste(text);
  const valid = rows.filter((r) => !r.error);
  const bad = rows.length - valid.length;
  const [general, setGeneral] = useState<string | null>(null);
  const onError = (formFields: string[]) => (x: Error) => {
    if (!(x instanceof ApiError)) return;
    const b = (x.body as { error?: BatchErrorBody } | undefined)?.error ?? { message: x.message, field: x.field };
    const r = splitBatchError(b, formFields, valid.map((v) => v.line));
    setErr(r.fields);
    setRowErr(r.rows);
    setGeneral(r.general);
  };
  const reset = () => { setErr({}); setRowErr({}); setGeneral(null); };
  const generalMsg = general && <p className="text-[13px] font-medium text-warn-text" role="alert">{general}</p>;
  const fill = useLedgerAction(() => api.post<Result>('/api/fx/batch', { currency, from: range.from, to: range.to, rate: Number(range.rate) }), { fieldErrors: true, onDone: () => setRange({ ...range, rate: '' }) });
  const savePaste = useLedgerAction(() => api.post<Result>('/api/fx/batch', { currency, items: valid.map((r) => ({ date: r.date, rate: r.rate })) }), { fieldErrors: true, onDone: () => setText('') });
  return (
    <div className="mt-4 grid gap-3 border-t border-sep pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[16px] font-medium">{st.fxBatch} · {currency}</p>
        <Segmented label={st.fxBatch} value={mode} onChange={(v) => { setMode(v); reset(); }} options={(['range', 'paste'] as const).map((k) => ({ value: k, label: st.fxModes[k] }))} />
      </div>
      {mode === 'range' ? (
        <form className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); reset(); fill.mutate(undefined, { onError: onError(['from', 'to', 'rate']) }); }}>
          <Field label={st.fxRangeFrom} error={err.from} htmlFor="fx-from"><DatePicker id="fx-from" invalid={!!err.from} value={range.from} onChange={(v) => setRange({ ...range, from: v, to: range.to || v })} /></Field>
          <Field label={st.fxRangeTo} error={err.to} htmlFor="fx-to"><DatePicker id="fx-to" invalid={!!err.to} value={range.to} onChange={(v) => setRange({ ...range, to: v })} /></Field>
          <Field label={st.fxRateOf(currency)} error={err.rate} htmlFor="fx-rate" className="col-span-2 sm:col-span-1"><Input id="fx-rate" inputMode="decimal" className="num" aria-invalid={!!err.rate || undefined} value={range.rate} onChange={(e) => setRange({ ...range, rate: e.target.value })} /></Field>
          <Button type="submit" variant="secondary" className="col-span-2 sm:col-span-1 sm:mt-[26px]" disabled={!range.from || !range.to || !range.rate || fill.isPending}>{st.fxFill}</Button>
          {generalMsg && <div className="col-span-full">{generalMsg}</div>}
        </form>
      ) : (
        <div className="grid gap-2">
          <Field label={st.fxPasteLabel} htmlFor="fx-paste">
            <textarea id="fx-paste" rows={4} placeholder={st.fxPastePlaceholder} value={text} onChange={(e) => { setText(e.target.value); reset(); }}
              className="num w-full rounded-ctl border border-input bg-card px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
          </Field>
          {rows.length > 0 && (
            <div className="grid gap-1" aria-live="polite">
              <p className="text-[13px] text-text-2">{st.fxPreview(valid.length, bad)}</p>
              <ul className="max-h-64 overflow-y-auto rounded-inner bg-inset px-3" data-fx-preview>
                {rows.map((r) => {
                  const e = r.error ?? rowErr[r.line];
                  return (
                    <li key={r.line} data-invalid={e ? '' : undefined} className="num flex items-start gap-2 border-t border-sep py-1.5 text-[14px] first:border-t-0">
                      <span className="w-6 shrink-0 text-text-2">{r.line}</span>
                      {e
                        ? <span className="min-w-0 flex-1 text-warn-text"><span className="break-all">{r.raw.trim()}</span> · <span className="font-medium">{e}</span></span>
                        : <span className="min-w-0 flex-1">{r.date} · 1 {currency} = {r.rate} CNY</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {(bad > 0 || valid.length > FX_MAX) && <p className="text-[13px] font-medium text-warn-text">{bad > 0 ? st.fxPasteFix : st.fxPasteTooMany(FX_MAX)}</p>}
          <Button variant="secondary" className="justify-self-start" disabled={!valid.length || bad > 0 || valid.length > FX_MAX || savePaste.isPending} onClick={() => { reset(); savePaste.mutate(undefined, { onError: onError([]) }); }}>{st.fxPasteSave(valid.length)}</Button>
          {generalMsg}
        </div>
      )}
    </div>
  );
}

/** 分类管理已迁到「分类与商户」页，这里只留入口 */
function CatalogEntry() {
  return (
    <Card>
      <Row label={st.categories} hint={st.categoriesLead}>
        <Link to="/catalog?tab=categories" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{st.openCatalog}<ChevronRight aria-hidden /></Link>
      </Row>
    </Card>
  );
}

// ───────── AI 接入（MCP 令牌） ─────────
const nt = t.ui.notify;
const NOTIFY_KEY = ['notify'];
type ChannelStatus = 'enabled' | 'disabled' | 'auto-disabled';
interface BarkChannel { status: ChannelStatus; server: string; keySet: boolean; failCount: number; types: Record<string, boolean> }
interface TelegramChannel { status: ChannelStatus; bound: boolean; account: string | null; rebind: boolean; failCount: number; types: Record<string, boolean>; digest: { enabled: boolean; time: string } }
interface NotifyData { types: string[]; channels: { bark: BarkChannel | null; telegram: TelegramChannel | null }; telegramBot: { username: string } | null }
const CHANNEL_TONE = { none: 'neutral', enabled: 'success', disabled: 'neutral', 'auto-disabled': 'warning' } as const;
const CHANNEL_ICON = { none: undefined, enabled: 'matched', disabled: 'cancelled', 'auto-disabled': 'missed' } as const;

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

function NotifyChannels() {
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
function TestResult({ channel, pending, test, sendingLabel = nt.testing }: { channel: string; pending: boolean; test: { ok: boolean; message: string } | null; sendingLabel?: string }) {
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

const mt = t.ui.mcp;
type McpScope = 'read' | 'submit' | 'confirm';
interface McpToken { id: string; name: string; scope: McpScope; createdAt: string; lastUsedAt: string | null }
interface McpTokenList { items: McpToken[]; limit: number; endpoint: string }
const MCP_SCOPES: McpScope[] = ['read', 'submit', 'confirm'];
const MCP_TOKENS_KEY = ['mcp-tokens'];
const mcpJson = (url: string) => JSON.stringify({ mcpServers: { billing: { type: 'http', url, headers: { Authorization: 'Bearer ${BILLING_MCP_TOKEN}' } } } }, null, 2);
const mcpToml = (url: string) => `[mcp_servers.billing]\nurl = "${url}"\nbearer_token_env_var = "BILLING_MCP_TOKEN"`;
const copyText = (text: string) => navigator.clipboard?.writeText(text).then(() => toast(mt.copied, 'success'));

function McpAccess() {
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
