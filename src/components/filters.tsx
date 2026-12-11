// 筛选共用件：切换小标签、可删条件标签、来源分组勾选列表（样式见设计规范「筛选收拢」）
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from 'cn';
import { t } from '@/lib/i18n';
import { Input } from '@/components/ui/input';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { Account } from '@/lib/types';

const c = t.ui.controls;
const CHIP = 'num inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[14px] font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/50';
const chipTone = (on: boolean) => (on ? 'bg-accent-c text-white' : 'bg-fill text-text hover:bg-fill-2');

type ChipOption<T extends string> = { value: T; label: ReactNode };
type ToggleChipsProps<T extends string> =
  | { multiple?: false; value: T; onChange: (v: T) => void; options: ChipOption<T>[]; label: string; className?: string }
  | { multiple: true; value: T[]; onChange: (v: T[]) => void; options: ChipOption<T>[]; label: string; className?: string };

/** 切换小标签：单选（radiogroup）或多选（每个标签是 aria-pressed 按钮），高 32px 全圆角，选中蓝底白字 */
export function ToggleChips<T extends string>(props: ToggleChipsProps<T>) {
  const { options, label, className } = props;
  if (props.multiple) {
    const { value, onChange } = props;
    return (
      <div role="group" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button key={o.value} type="button" aria-pressed={on} className={cn(CHIP, chipTone(on))}
              onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}>
              {o.label}
            </button>
          );
        })}
      </div>
    );
  }
  const { value, onChange } = props;
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={cn(CHIP, chipTone(value === o.value))} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 可删除的条件标签：高 28px、蓝色浅底，右侧 × 去掉这一条 */
export function FilterTag({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="num inline-flex h-7 max-w-full items-center gap-0.5 rounded-full bg-accent-soft pr-1 pl-3 text-[13px] font-medium text-accent-text">
      <span className="truncate">{label}</span>
      <button type="button" aria-label={c.removeTag(label)} onClick={onRemove}
        className="relative grid size-5 shrink-0 place-items-center rounded-full outline-none hover:bg-accent-c/15 focus-visible:ring-2 focus-visible:ring-accent-c max-md:after:absolute max-md:after:-inset-3">
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

/** 已选条件一行：可删标签依次排开，末尾「全部清除」；没有条件时不渲染 */
export function FilterTags({ tags, onClearAll, className }: { tags: { key: string; label: string; onRemove: () => void }[]; onClearAll: () => void; className?: string }) {
  if (!tags.length) return null;
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {tags.map((x) => <FilterTag key={x.key} label={x.label} onRemove={x.onRemove} />)}
      <button type="button" onClick={onClearAll} className="px-1 text-[14px] font-medium text-accent-text hover:underline">{c.clearAll}</button>
    </div>
  );
}

export type SourceGroup = { label: string; items: { id: string; name: string; last4?: string | null }[] };

// 来源分组顺序与设计稿一致：信用卡、花呗 / 白条、储蓄卡、支付平台、现金
const SOURCE_ORDER: Account['type'][] = ['credit', 'credit_line', 'debit', 'platform', 'cash'];
/** 来源按类型分组（交易页筛选与统计页共用），没有来源的类型不出现 */
export const groupSources = (accounts: Account[]): SourceGroup[] => SOURCE_ORDER.map((type) => ({
  label: t.accountType[type],
  items: accounts.filter((a) => a.type === type).map((a) => ({ id: a.id, name: a.name, last4: a.last4 })),
})).filter((g) => g.items.length);

/** 来源摘要：全部来源 / 选 1 个写名称 / 已选 N 个 */
export function sourceSummary(groups: SourceGroup[], value: string[]) {
  if (!value.length) return c.allSources;
  if (value.length > 1) return c.selectedN(value.length);
  return groups.flatMap((g) => g.items).find((x) => x.id === value[0])?.name ?? c.selectedN(1);
}

/**
 * 来源分组勾选列表：收起时是一行摘要（全部来源 / 名称 / 已选 N 个）；展开后按类型分组、可多选、显示卡号后四位，
 * 超过 6 项出现搜索框，列表限高 288px 内部滚动；有已选来源时列表下方出现「清空来源」。value 为空表示不限来源。
 */
export function SourcePicker({ groups, value, onChange, label, defaultOpen = false }: { groups: SourceGroup[]; value: string[]; onChange: (ids: string[]) => void; label: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const summary = sourceSummary(groups, value);
  return (
    <div className="grid gap-2">
      <button type="button" aria-expanded={open} aria-label={c.labelled(label, summary)} onClick={() => setOpen(!open)}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-ctl border border-input bg-card px-3 text-left text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40">
        <span className={cn('min-w-0 truncate', !value.length && 'text-text-2')}>{summary}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-text-2 transition-transform duration-150', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <SourceList groups={groups} value={value} onChange={onChange} label={label} />}
    </div>
  );
}

/** SourcePicker 展开后的那一块：搜索框（超过 6 项）、分组勾选、「清空来源」；统计页放在弹层里直接用 */
export function SourceList({ groups, value, onChange, label }: { groups: SourceGroup[]; value: string[]; onChange: (ids: string[]) => void; label: string }) {
  const [q, setQ] = useState('');
  const all = groups.flatMap((g) => g.items);
  const needle = q.trim().toLowerCase();
  const shown = groups
    .map((g) => ({ ...g, items: needle ? g.items.filter((x) => x.name.toLowerCase().includes(needle) || (x.last4 ?? '').includes(needle)) : g.items }))
    .filter((g) => g.items.length);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <div className="rounded-inner bg-inset p-1.5">
      {all.length > 6 && (
        <label className="relative mb-1 block">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-2" aria-hidden />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={c.searchSources} aria-label={c.searchSources}
            className="h-9 rounded-[9px] pr-2 pl-8 placeholder:text-text-2 md:text-[15px]" />
        </label>
      )}
      <div role="group" aria-label={label} className="max-h-72 overflow-y-auto">
        {shown.map((g) => (
          <div key={g.label} className="not-first:mt-1">
            <p className="px-2.5 pt-1.5 pb-0.5 text-[12px] font-medium text-text-2">{g.label}</p>
            {g.items.map((x) => {
              const on = value.includes(x.id);
              return (
                <button key={x.id} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(x.id)}
                  className={cn('flex h-9 w-full items-center gap-2 rounded-[9px] px-2.5 text-left text-[15px] outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-accent-c', on && 'bg-card')}>
                  <span className="min-w-0 truncate">{x.name}</span>
                  {x.last4 && <span className="num shrink-0 text-[13px] text-text-2">{c.tail(x.last4)}</span>}
                  {on && <Check className="ml-auto size-4 shrink-0 text-accent-text" aria-hidden />}
                </button>
              );
            })}
          </div>
        ))}
        {!shown.length && <p className="px-2.5 py-2 text-[14px] text-text-2">{c.noSourceMatch}</p>}
      </div>
      {value.length > 0 && (
        <button type="button" onClick={() => onChange([])} className="mt-1 px-2.5 py-1 text-[14px] font-medium text-accent-text hover:underline">{c.clearSources}</button>
      )}
    </div>
  );
}

const DESKTOP = '(min-width: 768px)';
/** 桌面用弹层、手机用底部抽屉：跟随视口宽度切换 */
export function useDesktop() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(DESKTOP); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(DESKTOP).matches,
  );
}

/**
 * 「筛选」按钮与面板（交易页、订阅页共用）：桌面弹层（约 380px），手机底部抽屉；条件改了立刻生效，「完成」只是收起。
 * 有条件时按钮变主按钮并带数量；底部「清除条件」只清面板里的条件
 */
export function FilterPanel({ label, countLabel, clearLabel, count, onClear, className, children }: { label: string; countLabel: (n: number) => string; clearLabel: string; count: number; onClear: () => void; className?: string; children: ReactNode }) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const trigger = (
    <>
      <SlidersHorizontal aria-hidden />
      {label}
      {count > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-white/25 px-1.5 text-[13px] font-semibold">{count}</span>}
    </>
  );
  const triggerClass = cn(buttonVariants({ variant: count ? 'default' : 'secondary' }), 'h-11 min-w-0 justify-center', className);
  const name = count ? countLabel(count) : label;
  const footer = (
    <div className="flex shrink-0 items-center justify-between border-t border-sep pt-3">
      <Button variant="ghost" onClick={onClear}>{clearLabel}</Button>
      <Button onClick={() => setOpen(false)}>{t.ui.common.done}</Button>
    </div>
  );
  // 条件区单独滚动，底部「清除条件」「完成」始终在面板里看得到（来源多时出现搜索框，内容会变长）
  const body = <div className="-mx-1 grid min-h-0 flex-1 gap-4 overflow-y-auto px-1 pb-1">{children}</div>;
  if (desktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label={name} className={triggerClass}>{trigger}</PopoverTrigger>
        <PopoverContent align="end" className="max-h-[calc(100dvh-120px)] w-[380px] gap-4 overflow-hidden p-4">
          {body}
          {footer}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <>
      <button type="button" aria-label={name} aria-haspopup="dialog" className={triggerClass} onClick={() => setOpen(true)}>{trigger}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex flex-col overflow-hidden">
          <DialogTitle className="shrink-0 pr-10 text-[19px] font-semibold">{label}</DialogTitle>
          {body}
          {footer}
        </DialogContent>
      </Dialog>
    </>
  );
}
