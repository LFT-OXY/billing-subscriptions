import { useRef, useState, type ReactNode } from 'react';
import { SUBSCRIPTION_ICON_PRESETS, resolveSubscriptionIcon } from '@shared/subscription-icons.ts';
import { SubscriptionGlyph } from './SubscriptionGlyph';
import type { Category } from '@/lib/types';
import { AlertTriangle, Ban, Bell, Calendar, CheckCircle2, Clock, Info, Play, SkipForward, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { formatMoney, t, type Currency } from '@/lib/i18n';
import { motion } from 'motion/react';
import { DUR_L, EASE_OUT, useRolling } from '@/lib/motion';
import { weekdayIndex } from '@shared/dates.ts';
import type { PeriodView, Tone } from '@/lib/types';
import type { SelectItems } from '@/components/ui/select';

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3 pt-2 md:mb-6">
      <div className="min-w-0">
        {back}
        <h1 data-page-title className="text-[34px] leading-tight font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="num mt-0.5 text-[15px] text-text-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ className, children, ...rest }: React.ComponentProps<'section'>) {
  return <section className={cn('card p-5', className)} {...rest}>{children}</section>;
}
export function CardTitle({ children, extra, as: As = 'h2' }: { children: ReactNode; extra?: ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <As className="text-[19px] font-semibold">{children}</As>
      {extra && <div className="num text-[14px] text-text-2">{extra}</div>}
    </div>
  );
}

const TONE: Record<Tone, string> = {
  neutral: 'bg-fill text-[color-mix(in_srgb,var(--text)_72%,var(--text-2))]',
  accent: 'bg-accent-soft text-accent-text',
  warning: 'bg-warn-soft text-warn-text',
  danger: 'bg-danger-soft text-danger-text',
  success: 'bg-ok-soft text-ok-text',
};
// 订阅期：paid 已记账、expired 已到期（中性）……；matched / missed 只给设置页的通知渠道状态用
const STATUS_ICON: Record<string, LucideIcon> = { paid: CheckCircle2, expired: Clock, matched: CheckCircle2, missed: AlertTriangle, upcoming: Calendar, due: Bell, trial: Info, skipped: SkipForward, active: Play, cancelled: Ban };
/** 状态标签：圆角胶囊 + 图标 + 文字（状态不只靠颜色） */
export function StatusTag({ tone, label, status, className }: { tone: Tone; label: string; status?: string; className?: string }) {
  const Icon = (status && STATUS_ICON[status]) || null;
  return (
    <span className={cn('num inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[13px] font-medium whitespace-nowrap', TONE[tone], className)}>
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {label}
    </span>
  );
}
export const PeriodTag = ({ v, className }: { v: Pick<PeriodView, 'tone' | 'label' | 'status'>; className?: string }) => <StatusTag tone={v.tone} label={v.label} status={v.status} className={className} />;

export function SubIcon({ name, icon, categoryName, size = 36, className, layoutId }: { name: string; icon?: string; categoryName?: string | null; size?: number; className?: string; layoutId?: string }) {
  const resolved = resolveSubscriptionIcon(icon, name, categoryName ?? '');
  const preset = SUBSCRIPTION_ICON_PRESETS.find(p => p.key === resolved.key)!;
  // 共享元素仍在同一个 motion.span 上，钱包卡片 → 详情的过渡不变。
  return (
    <motion.span layoutId={layoutId} transition={{ duration: DUR_L / 1000, ease: EASE_OUT }} aria-hidden className={cn('relative isolate inline-grid shrink-0 place-items-center overflow-hidden', className)}
      style={{ width: size, height: size, borderRadius: size * 0.28, background: `linear-gradient(145deg, ${preset.colors[0]}, ${preset.colors[1]})`, boxShadow: '0 2px 5px rgb(0 0 0 / .12), inset 0 1px 0 rgb(255 255 255 / .5)' }}>
      <SubscriptionGlyph preset={resolved.key} />
      {resolved.image && <SubscriptionImage key={resolved.image} src={resolved.image} />}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit]" style={{ boxShadow: 'inset 0 1px 0 rgb(255 255 255 / .55), inset 0 0 0 1px rgb(255 255 255 / .16)' }} />
    </motion.span>
  );
}
function SubscriptionImage({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // 图片在加载成功前透明，失败时直接移除；底下始终有矢量图，不会闪现裂图。
  return failed ? null : <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" className={cn('absolute inset-0 size-full object-cover', !loaded && 'opacity-0')} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />;
}

/**
 * rolling：值变化时从旧值滚到新值；'appear' 另外在首次进入视口时从 0 滚到目标值（统计图表的金额）。
 * 'appear' 时滚动的数字对读屏隐藏，旁边放一份读屏专用的最终值，屏幕外还没滚的金额也不会读成 0。
 */
export function Money({ value, currency = 'CNY', sign, rolling, className, ...rest }: { value: number; currency?: Currency; sign?: boolean; rolling?: boolean | 'appear'; className?: string } & Omit<React.ComponentProps<'span'>, 'children'>) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRolling(value, rolling === 'appear' ? ref : undefined);
  if (rolling === 'appear') return (
    <span className={cn('num', className)} {...rest}>
      <span ref={ref} aria-hidden>{formatMoney(shown, currency, { sign })}</span>
      <span className="sr-only">{formatMoney(value, currency, { sign })}</span>
    </span>
  );
  return <span className={cn('num', className)} {...rest}>{formatMoney(rolling ? shown : value, currency, { sign })}</span>;
}

export function RollingCount({ n, className }: { n: number; className?: string }) {
  return <span className={cn('num', className)}>{useRolling(n)}</span>;
}

export function EmptyState({ icon: Icon, title, lead, action, className }: { icon: LucideIcon; title: string; lead?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-10 text-center', className)}>
      <span className="mb-3 grid size-12 place-items-center rounded-full bg-fill text-text-2"><Icon className="size-6" aria-hidden /></span>
      <p className="text-[17px] font-semibold">{title}</p>
      {lead && <p className="mt-1 max-w-[42ch] text-[15px] text-text-2">{lead}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function ErrorState({ error, onRetry, title, retryLabel, className }: { error?: unknown; onRetry?: () => void; title?: string; retryLabel?: string; className?: string }) {
  return (
    <div role="alert" className={cn('flex flex-col items-center px-6 py-10 text-center', className)}>
      <span className="mb-3 grid size-12 place-items-center rounded-full bg-warn-soft text-warn-text"><AlertTriangle className="size-6" aria-hidden /></span>
      <p className="text-[17px] font-semibold">{title ?? t.ui.common.loadFailed}</p>
      <p className="mt-1 max-w-[42ch] text-[15px] text-text-2">{error instanceof Error ? error.message : t.ui.common.loadFailedHint}</p>
      {onRetry && <Button variant="secondary" className="mt-4" aria-label={retryLabel} onClick={onRetry}>{t.ui.common.retry}</Button>}
    </div>
  );
}
export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('grid gap-4 py-2', className)} aria-busy="true" aria-label={t.ui.common.loading}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="size-9 shrink-0 animate-pulse rounded-[10px] bg-fill" />
          <div className="grid flex-1 gap-2">
            <div className="h-3.5 w-2/5 animate-pulse rounded bg-fill" />
            <div className="h-3 w-1/4 animate-pulse rounded bg-fill" />
          </div>
          <div className="h-3.5 w-16 animate-pulse rounded bg-fill" />
        </div>
      ))}
    </div>
  );
}

export function Field({ label, error, children, required, hint, className, htmlFor }: { label: string; error?: string; children: ReactNode; required?: boolean; hint?: string; className?: string; htmlFor?: string }) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-[14px] font-medium">
        {label}
        {required && <span className="ml-0.5 text-text-2" aria-hidden>*</span>}
      </label>
      {children}
      {/* 弹窗玻璃底上橙字只有 4.41:1，弹窗里加深一档（与合并弹窗加深次要文字同一做法） */}
      {error ? <p className="text-[13px] font-medium text-warn-text in-data-[slot=dialog-content]:text-[color-mix(in_srgb,var(--warn-text)_85%,var(--text))]" role="alert">{error}</p> : hint ? <p className="text-[13px] text-text-2">{hint}</p> : null}
    </div>
  );
}
/**
 * 分类下拉的选项：一级分类作分组标题，组内先列一级自身，再列它的二级；withParent 时二级写成「父类 · 子类」，下拉收起时也看得出大类。
 * selected 不在列表里（分类已被删除或迁移、收支类型对不上）时，显示「请选择分类」占位，不留旧名字
 */
export function categoryItems(cats: Category[], { withParent = false, selected, placeholder = t.ui.common.pickCategory }: { withParent?: boolean; selected?: string; placeholder?: string } = {}): SelectItems {
  return [
    ...(selected && cats.length > 0 && !cats.some((c) => c.id === selected) ? [{ value: selected, label: placeholder, disabled: true }] : []),
    ...cats.filter((c) => !c.parentId).map((p) => ({
      label: p.name,
      options: [{ value: p.id, label: p.name }, ...cats.filter((c) => c.parentId === p.id).map((c) => ({ value: c.id, label: withParent ? `${p.name} · ${c.name}` : c.name }))],
    })),
  ];
}
export function Segmented<T extends string>({ value, options, onChange, label, className }: { value: T; options: { value: T; label: ReactNode; disabled?: boolean }[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex rounded-[12px] bg-fill p-[3px]', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}
          className={cn('num flex-1 rounded-[9px] px-2.5 py-1.5 sm:px-3.5 text-[14px] font-semibold whitespace-nowrap transition-colors duration-150 disabled:opacity-50', value === o.value ? 'bg-seg-on text-text shadow-[0_1px_3px_rgba(0,0,0,.12)]' : 'text-seg-off enabled:hover:text-text')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 二次确认（删除、退订、撤销导入等危险操作） */
export function ConfirmDialog({ open, onOpenChange, title, body, confirmLabel, onConfirm, danger = true, busy }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; body: string; confirmLabel: string; onConfirm: () => void; danger?: boolean; busy?: boolean }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.ui.common.cancel}</AlertDialogCancel>
          <Button variant={danger ? 'destructive' : 'default'} disabled={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export const md = (d: string) => t.date.md(d);
export const weekday = (d: string) => t.date.weekday(weekdayIndex(d));
export const mdw = (d: string) => `${md(d)} ${weekday(d)}`;
/** 时间戳按本地时区显示到分钟 */
export const dateTime = (iso: string) => new Date(iso).toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
