import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router';
import { Bell, Bot, Coins, Database, FolderTree, ShieldCheck, UserRound, UsersRound, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { PageHeader } from '@/components/common';
import { Personal } from '@/pages/SettingsPersonal';
import { Security } from '@/pages/SettingsSecurity';
import { Data } from '@/pages/SettingsData';
import { Fx } from '@/pages/SettingsFx';
import { CatalogEntry } from '@/pages/SettingsCatalog';
import { McpAccess } from '@/pages/SettingsAi';
import { NotifyChannels } from '@/pages/SettingsNotify';
import { Admin } from '@/pages/SettingsAdmin';
import { t } from '@/lib/i18n';
import { useMe } from '@/lib/queries';
import type { Me } from '@/lib/types';
import { reduced } from '@/lib/motion';
import { SETTINGS_SECTIONS, type SettingsSection } from '@shared/settings.ts';

const st = t.ui.settings;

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
