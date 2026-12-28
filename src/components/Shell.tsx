import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { BarChart3, Bell, CalendarCheck, Download, Inbox, LayoutGrid, List, LogOut, Plus, ReceiptText, Repeat, Search, Settings, Tags, Wallet, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
import { Input } from '@/components/ui/input';
import { Intro } from '@/components/Intro';
import { useQuickAdd } from '@/components/QuickAdd';
import { api } from '@/lib/api';
import { loadChunk } from '@/lib/chunk';
import { t } from '@/lib/i18n';
import { useIntroPhase } from '@/lib/intro';
import { useLedgerAction, useMe, useOverview, useReminders } from '@/lib/queries';
import { EASE_OUT } from '@/lib/motion';
import { toast } from '@/lib/toast';

/** 页面切换的淡入上移（沿用原值，规范未写） */
const PAGE_ENTER_MS = 200;
const n = t.ui.nav;
const TABS = [
  { to: '/', key: 'overview', label: n.overview, icon: LayoutGrid },
  { to: '/subscriptions', key: 'subscriptions', label: n.subscriptions, icon: Repeat },
  { to: '/drafts', key: 'drafts', label: n.drafts, icon: Inbox },
  { to: '/transactions', key: 'transactions', label: n.transactions, icon: List },
  { to: '/reports', key: 'reports', label: n.reports, icon: BarChart3 },
  { to: '/reimbursements', key: 'reimbursements', label: n.reimbursements, icon: ReceiptText },
] as const;
const PAGE_NAMES: [RegExp, string][] = [
  [/^\/subscriptions/, n.subscriptions], [/^\/drafts/, n.drafts], [/^\/transactions/, n.transactions], [/^\/reports/, n.reports], [/^\/reimbursements/, n.reimbursements], [/^\/catalog/, n.catalog], [/^\/accounts/, n.accounts], [/^\/import/, n.import], [/^\/settings/, n.settings], [/^\/$/, n.overview],
];
const activeTab = (path: string) => (path === '/' ? 'overview' : TABS.find((x) => x.to !== '/' && path.startsWith(x.to))?.key ?? null);

function useScrolled(threshold = 24) {
  const [s, set] = useState(false);
  useEffect(() => {
    const on = () => set(window.scrollY > threshold);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [threshold]);
  return s;
}

function DraftBadge({ count }: { count: number }) {
  if (!count) return null;
  return <span className="num ml-1.5 inline-grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-strong px-1.5 text-[12px] font-bold text-white">{count > 99 ? '99+' : count}</span>;
}

function Brand({ page, scrolled }: { page: string; scrolled: boolean }) {
  return (
    <Link to="/" className="flex min-w-0 items-center gap-2.5 text-[16px] font-semibold" aria-label={t.app.name}>
      <span data-intro-target className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-accent-c text-white shadow-[0_2px_6px_rgba(10,132,255,.35)]"><CalendarCheck className="size-[18px]" aria-hidden /></span>
      <span className="truncate">{t.app.name}</span>
      <span aria-hidden className={cn('truncate border-l border-sep pl-2.5 text-[15px] font-medium text-text-2 transition-[opacity,transform] duration-(--dur-m)', scrolled ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1')}>{page}</span>
    </Link>
  );
}

type PopupActivation = 'pointer' | 'touch' | 'keyboard';

function usePopupOnIntent<T>(load: () => Promise<T>) {
  const [loaded, setLoaded] = useState<T>();
  const [intent, setIntent] = useState<'pressing' | 'touching' | PopupActivation | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const loading = useRef<Promise<T> | null>(null);

  function preloadSilently() {
    if (loading.current) return loading.current;
    loading.current = loadChunk(load);
    loading.current.then(setLoaded, () => {
      loading.current = null;
      setIntent(null);
    });
    return loading.current;
  }

  function open(next: PopupActivation) {
    preloadSilently().catch(() => toast(t.ui.common.networkError, 'warning'));
    setIntent(next);
  }

  // 按下到点击之间替换节点会吞掉这次点击，尤其是触屏合成的 click。
  const ui = intent === 'pressing' || intent === 'touching' ? undefined : loaded;
  useLayoutEffect(() => {
    if (!ui) return;
    if (restoreFocus.current) trigger.current?.focus({ preventScroll: true });
    restoreFocus.current = false;
    // 让菜单按原来的键盘激活方式聚焦首项。
    if (intent === 'keyboard') trigger.current?.click();
  }, [ui, intent]);

  const placeholder: ComponentProps<'button'> = {
    'aria-expanded': false,
    onPointerEnter: preloadSilently,
    onTouchStart: preloadSilently,
    onFocus: () => { restoreFocus.current = true; preloadSilently(); },
    onBlur: () => { restoreFocus.current = false; setIntent(null); },
    onPointerDown: (e) => {
      preloadSilently();
      if (e.button === 0) setIntent(e.pointerType === 'touch' ? 'touching' : 'pressing');
    },
    onPointerCancel: () => setIntent(null),
    onPointerLeave: () => { if (intent === 'pressing') setIntent(null); },
    onClick: (e) => {
      const pointer = intent === 'touching' ? 'touch' : 'pointer';
      open(e.detail === 0 ? 'keyboard' : pointer);
    },
    onKeyDown: (e) => {
      if (e.key === 'Escape') setIntent(null);
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open('keyboard');
      }
    },
  };
  const root = { defaultOpen: intent === 'pointer' || intent === 'touch', onOpenChange: () => setIntent(null) };
  return { ui, buttonProps: ui ? undefined : placeholder, root, trigger, touch: intent === 'touch' };
}

function Reminders() {
  const r = useReminders();
  const navigate = useNavigate();
  const markAll = useLedgerAction(() => api.post('/api/reminders/read-all'), { silent: true });
  const read = useLedgerAction((id: string) => api.post(`/api/reminders/${id}/read`), { silent: true });
  const unread = r.data?.unread ?? 0;
  const { ui, buttonProps, root, trigger, touch } = usePopupOnIntent(() => import('@/components/ui/popover'));
  const content = useRef<HTMLDivElement>(null);
  const button = (
    <button type="button" className="relative grid size-[42px] place-items-center rounded-full text-text hover:bg-fill" aria-label={`${t.ui.reminders.title}${unread ? `，${t.ui.reminders.unread(unread)}` : ''}`}
      aria-haspopup="dialog" {...buttonProps}>
      <Bell className="size-5" aria-hidden />
      {unread > 0 && <span className="num absolute top-1.5 right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent-strong px-1 text-[11px] font-bold text-white">{unread}</span>}
    </button>
  );
  if (!ui) return button;
  const { Popover, PopoverContent, PopoverTrigger } = ui;
  return (
    <Popover {...root}>
      <PopoverTrigger ref={trigger} render={button} onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.click(); }
      }} />
      <PopoverContent ref={content} initialFocus={touch ? content : undefined} align="end" className="w-[min(380px,calc(100vw-24px))] p-2">
        <div className="flex items-center justify-between px-2 pt-1 pb-2">
          <p className="text-[17px] font-semibold">{t.ui.reminders.title}</p>
          {unread > 0 && <button className="text-[14px] font-medium text-accent-text" onClick={() => markAll.mutate(undefined)}>{t.ui.reminders.markAll}</button>}
        </div>
        <ul className="max-h-[60vh] overflow-y-auto">
          {(r.data?.items ?? []).length === 0 && <li className="px-2 py-6 text-center text-[15px] text-text-2">{t.ui.reminders.empty}</li>}
          {(r.data?.items ?? []).map((x) => (
            <li key={x.id}>
              <button className="flex w-full items-start gap-2.5 rounded-[12px] px-2 py-2.5 text-left hover:bg-fill" onClick={() => { if (!x.readAt) read.mutate(x.id); if (x.link) navigate(x.link); }}>
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', x.readAt ? 'bg-transparent' : 'bg-accent-c')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-[15px]', !x.readAt && 'font-medium')}>{!x.readAt && <span className="sr-only">{t.ui.reminders.unreadMark}</span>}{x.title}</span>
                  <span className="num mt-0.5 block text-[13px] text-text-2">{new Date(x.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function AvatarMenu({ username, onLogout, reimbursementsEnabled }: { username: string; onLogout: () => void; reimbursementsEnabled: boolean }) {
  const navigate = useNavigate();
  const { ui, buttonProps, root, trigger } = usePopupOnIntent(() => import('@/components/ui/dropdown-menu'));
  const button = (
    <button type="button" aria-label={n.menu} className="grid size-[42px] place-items-center rounded-full bg-gradient-to-br from-[#7d8cf5] to-[#5b6cf0] text-[16px] font-semibold text-white outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-haspopup="menu" {...buttonProps}>
      {username.slice(0, 1).toUpperCase()}
    </button>
  );
  if (!ui) return button;
  const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } = ui;
  return (
    <DropdownMenu {...root}>
      <DropdownMenuTrigger ref={trigger} render={button} />
      <DropdownMenuContent align="end" sideOffset={10}>
        <DropdownMenuItem onClick={() => navigate('/accounts')}><Wallet aria-hidden />{n.accounts}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate('/import')}><Download aria-hidden />{n.import}</DropdownMenuItem>
        {/* 手机底部标签栏只放 4 项，「统计」从这里进；桌面在顶部胶囊里 */}
        <DropdownMenuItem className="md:hidden" onClick={() => navigate('/reports')}><BarChart3 aria-hidden />{n.reports}</DropdownMenuItem>
        {reimbursementsEnabled && <DropdownMenuItem className="xl:hidden" onClick={() => navigate('/reimbursements')}><ReceiptText aria-hidden />{n.reimbursements}</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => navigate('/catalog')}><Tags aria-hidden />{n.catalog}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate('/settings')}><Settings aria-hidden />{n.settings}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onLogout}><LogOut aria-hidden />{n.logout}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SearchBox() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  useEffect(() => {
    if (open) ref.current?.focus();
  }, [open]);
  if (!open) {
    return (
      <button className="grid size-[42px] place-items-center rounded-full hover:bg-fill" aria-label={n.search} onClick={() => setOpen(true)}>
        <Search className="size-5" aria-hidden />
      </button>
    );
  }
  return (
    <form role="search" className="flex h-[42px] w-[240px] items-center gap-2 rounded-full bg-card px-3 shadow-card hairline"
      onSubmit={(e) => { e.preventDefault(); navigate(`/transactions?keyword=${encodeURIComponent(q.trim())}`); setOpen(false); setQ(''); }}>
      <Search className="size-[18px] text-text-2" aria-hidden />
      <Input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder={n.searchPlaceholder} aria-label={n.search}
        className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0 shadow-none focus-visible:ring-0 text-[15px] placeholder:text-text-2" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} onBlur={() => !q && setOpen(false)} />
      <button type="button" aria-label={t.ui.common.close} onClick={() => setOpen(false)}><X className="size-4 text-text-2" aria-hidden /></button>
    </form>
  );
}

export function Shell({ children, reduceMotion }: { children: ReactNode; reduceMotion: boolean }) {
  const loc = useLocation();
  const scrolled = useScrolled();
  const me = useMe();
  const overview = useOverview();
  const quick = useQuickAdd();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const active = activeTab(loc.pathname);
  // 开场播放中压住页面内容，卡片飞向品牌位时再用原有的入场方式升起
  const intro = useIntroPhase();
  const hold = intro === 'play';
  const pageName = PAGE_NAMES.find(([re]) => re.test(loc.pathname))?.[1] ?? '';
  const drafts = overview.data?.drafts.summary.total ?? 0;
  const logout = async () => {
    // 退出请求失败（例如会话已过期）也照样清掉本地状态回到登录页
    await api.post('/api/auth/logout').catch((e: unknown) => e);
    qc.clear();
    navigate('/login');
  };
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [loc.pathname]);

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[300] focus:rounded-lg focus:bg-card focus:px-3 focus:py-2">{t.ui.common.skip}</a>
      {/* 桌面：顶部悬浮胶囊；滚动超过约 24px 收缩为浮动毛玻璃胶囊 */}
      <header className={cn('sticky top-0 z-40 hidden transition-[padding] duration-(--dur-m) md:block', scrolled ? 'py-2' : 'py-5')}>
        <div data-scrim="top" aria-hidden className={cn('scrim-top pointer-events-none absolute inset-x-0 top-0 -bottom-7 -z-10 transition-opacity duration-(--dur-m)', scrolled ? 'opacity-100' : 'opacity-0')} />
        <div className="mx-auto grid max-w-[1264px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-8">
          <Brand page={pageName} scrolled={scrolled} />
          <nav aria-label={n.main} className={cn('flex items-center gap-1 rounded-full p-1 transition-[background-color,box-shadow] duration-(--dur-m)', scrolled ? 'glass shadow-pop hairline' : 'bg-fill')}>
            {TABS.filter((tab) => tab.key !== 'reimbursements' || me.data?.settings.reimbursementsEnabled).map((tab) => (
              <NavLink key={tab.key} to={tab.to} end={tab.to === '/'} data-nav={tab.key} aria-current={active === tab.key ? 'page' : undefined}
                className={cn("relative flex h-10 items-center rounded-full px-[22px] text-[15px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50", tab.key === 'reimbursements' && 'hidden xl:flex')}>
                {active === tab.key && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-card shadow-[0_1px_3px_rgba(0,0,0,.1)]" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                <span className="relative flex items-center">{tab.label}{tab.key === 'drafts' && <DraftBadge count={drafts} />}</span>
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center justify-end gap-1.5">
            <SearchBox />
            <Reminders />
            <button onClick={quick.open} className="flex h-[42px] items-center gap-1.5 rounded-full bg-accent-c px-4 text-[15px] font-semibold text-white shadow-[0_4px_14px_rgba(10,132,255,.35)] hover:bg-[color-mix(in_srgb,var(--accent-c),black_8%)]">
              <Plus className="size-[18px]" aria-hidden />{n.quickAdd}
            </button>
            {me.data && <AvatarMenu username={me.data.user.username} onLogout={logout} reimbursementsEnabled={me.data.settings.reimbursementsEnabled} />}
          </div>
        </div>
      </header>
      {/* 手机：顶部大标题在页面内；滚动后出现居中小标题 */}
      <header className={cn('sticky top-0 z-40 flex h-14 items-center justify-between px-4 transition-[background-color] duration-(--dur-m) md:hidden', scrolled && 'glass glass-pop hairline')}>
        <span className="w-[84px]" />
        <span className={cn('text-[17px] font-semibold transition-opacity duration-(--dur-m)', scrolled ? 'opacity-100' : 'opacity-0')} aria-hidden={!scrolled}>{pageName}</span>
        <div className="flex w-[84px] items-center justify-end gap-1">
          <Reminders />
          {me.data && <AvatarMenu username={me.data.user.username} onLogout={logout} reimbursementsEnabled={me.data.settings.reimbursementsEnabled} />}
        </div>
      </header>

      <main id="main" className="mx-auto max-w-[1264px] px-4 pb-32 md:px-8 md:pb-16">
        {/* 页面切换：轻微位移加淡入，不阻塞点击；减少动效时只淡入 */}
        {/* 开场播放中正文透明，设 inert 不让点到、不让 Tab 进去；点在这里仍会结束开场（监听在 window 捕获阶段） */}
        <motion.div key={loc.pathname} inert={hold} initial={{ opacity: 0, y: 6 }} animate={hold ? { opacity: 0, y: 6 } : { opacity: 1, y: 0 }} transition={{ duration: PAGE_ENTER_MS / 1000, ease: EASE_OUT }}>
          {children}
        </motion.div>
      </main>

      {/* 手机：标签栏背后从屏幕底边往上的渐隐底衬，盖住标签栏下方空隙里的正文 */}
      <div data-scrim="bottom" aria-hidden className="scrim-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 h-[calc(100px+env(safe-area-inset-bottom))] md:hidden" />
      {/* 手机：底部悬浮胶囊标签栏，中间「＋」记一笔 */}
      <nav aria-label={n.main} className="glass fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 flex items-center justify-between rounded-full p-1.5 shadow-pop hairline md:hidden">
        {TABS.slice(0, 2).map((tab) => <TabItem key={tab.key} tab={tab} active={active === tab.key} />)}
        <button onClick={quick.open} aria-label={n.quickAdd} className="grid size-[52px] place-items-center rounded-full bg-accent-c text-white shadow-[0_4px_14px_rgba(10,132,255,.4)]">
          <Plus className="size-7" aria-hidden />
        </button>
        {TABS.slice(2, 4).map((tab) => <TabItem key={tab.key} tab={tab} active={active === tab.key} badge={tab.key === 'drafts' ? drafts : 0} />)}
      </nav>
      {intro !== 'off' && <Intro reduce={reduceMotion} />}
    </div>
  );
}

function TabItem({ tab, active, badge = 0 }: { tab: (typeof TABS)[number]; active: boolean; badge?: number }) {
  const Icon = tab.icon;
  return (
    <NavLink to={tab.to} end={tab.to === '/'} data-nav={tab.key} aria-current={active ? 'page' : undefined}
      className={cn('relative flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold', active ? 'text-accent-text' : 'text-text-2')}>
      {active && <motion.span layoutId="tab-pill" className="absolute inset-0 rounded-full bg-card shadow-[0_1px_3px_rgba(0,0,0,.1)]" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
      <Icon className="relative size-[22px]" aria-hidden />
      <span className="relative">{tab.label}</span>
      {badge > 0 && <span className="num absolute top-0.5 right-[calc(50%-22px)] grid h-4 min-w-4 place-items-center rounded-full bg-accent-strong px-1 text-[11px] font-bold text-white">{badge > 99 ? '99+' : badge}</span>}
    </NavLink>
  );
}
