import { useId, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { cn } from 'cn';
import { Money } from '@/components/common';
import type { Currency } from '@/lib/i18n';
import { EASE_OUT, SWAP_S, useGrow } from '@/lib/motion';

// 横向条形排行（design-system.md「数据图表」）：统计页的月度明细、分类占比用整个 RankBars；
// 订阅成本的行要放图标、状态标签、勾选框，自己排版，只复用单根条 RankBar 与比例尺 rankBarWidths。
// 单一系列，条只用支出色（系统蓝），子项用它 55% 透明度；文字与数值只用文字色令牌。

export type RankItem = {
  key: string;
  label: ReactNode;
  /** 金额，最小单位 */
  value: number;
  /** 整行作为链接 */
  to?: string;
  /** 整行作为按钮 */
  onClick?: () => void;
  /** 子项：有子项时整行是展开按钮（只展开一层） */
  children?: RankItem[];
  /** 有子项时，展开后在子项末尾给一个跳到整个大类的链接 */
  allLink?: { to: string; label: ReactNode };
};

/** 条长不足 2% 时仍画出 2%，避免很小的值看不见 */
const MIN_VISIBLE = 2;

/** 各值的条长百分比：最大值占满，其余按比例；零与负值不画条 */
export function rankBarWidths(values: number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (v > 0 && max > 0 ? Math.max(MIN_VISIBLE, Math.round((v / max) * 1000) / 10) : 0));
}

/**
 * 单根条：按 max 等比，填满父元素的高度；非零最短 20px（12px 在手机上看着像圆点），零值条长为 0。
 * tone="sub" 为子项（主色 55% 透明度）；dim 为暂不计入的行（变淡）。
 * 宽度直接是最终值，长出与长短变化只用 scaleX（从左端起），见 useGrow。
 */
export function RankBar({ id, value, max, tone = 'main', dim }: { id: string; value: number; max: number; tone?: 'main' | 'sub'; dim?: boolean }) {
  const w = rankBarWidths([max, value])[1];
  const ref = useGrow<HTMLSpanElement>('x', w);
  return (
    <span ref={ref} data-rank-bar={id} className={cn('block h-full origin-left rounded-full transition-opacity duration-150', tone === 'sub' ? 'bg-chart-expense/55' : 'bg-chart-expense', w > 0 && 'min-w-5', dim && 'opacity-30')}
      style={{ width: `${w}%` }} />
  );
}

/** 占比保留 1 位小数；大于 0 但不到 0.1% 的写「<0.1%」，避免旁边画着条却写 0.0% */
const share = (v: number, of: number) => {
  if (of <= 0) return '—';
  const pct = (v / of) * 100;
  return pct > 0 && pct < 0.1 ? '<0.1%' : `${pct.toFixed(1)}%`;
};

export function RankBars({ items, currency = 'CNY', total, showPercent = true, labelSize = 'md', defaultExpanded = [], className }: {
  items: RankItem[];
  currency?: Currency;
  /** 百分比的分母，默认是各项之和 */
  total?: number;
  showPercent?: boolean;
  /** 名称字号：md 为 15px 中粗（默认）；sm 为 14px 常规，用于月度明细这类次级排行 */
  labelSize?: 'md' | 'sm';
  defaultExpanded?: string[];
  className?: string;
}) {
  const [expanded, setExpanded] = useState(() => new Set(defaultExpanded));
  const baseId = useId();
  const sum = total ?? items.reduce((s, x) => s + x.value, 0);
  const expandable = items.some((x) => x.children?.length);
  // 子项与大类共用同一把尺子（大类最大值），条长才可比
  const max = Math.max(0, ...items.map((x) => x.value));
  // 每行同一套列：[展开箭头] 名称 | 条 | 百分比 | 金额，保证跨行对齐；
  // 窄屏放不下四列，条换到名称下面一行，避免被挤成零宽；不显示百分比时三列放得下，窄屏也保持一行
  const wrapNarrow = showPercent;
  const cols = cn(
    'grid items-center gap-x-2.5 gap-y-1.5',
    !wrapNarrow ? (expandable ? 'grid-cols-[1rem_minmax(0,5.5rem)_minmax(0,1fr)_auto] md:grid-cols-[1rem_minmax(0,7.5rem)_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)_auto] md:grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto]')
      : expandable ? 'grid-cols-[1rem_minmax(0,1fr)_auto] md:grid-cols-[1rem_minmax(0,7.5rem)_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_auto]',
  );
  const barCell = cn(wrapNarrow && 'max-md:order-last', wrapNarrow && (expandable ? 'max-md:col-start-2 max-md:col-end-[-1]' : 'max-md:col-span-full'));
  const nums = (v: number, of: number, sub?: boolean) => (
    <span className="num flex items-baseline justify-end gap-2.5 text-right">
      {showPercent && <span className="w-[3.25rem] text-[13px] text-text-2">{share(v, of)}</span>}
      <Money value={v} currency={currency} rolling="appear" className={cn('min-w-[6.5rem] text-[14px]', sub ? 'text-text-2' : 'text-text')} />
    </span>
  );
  const rowCls = 'w-full rounded-[10px] px-1.5 text-left outline-offset-2 transition-colors duration-150 focus-visible:outline-2';
  // 只在名次变化时做换位（FLIP）；展开子项等其他布局变化照旧直接到位
  const order = items.map((x) => x.key).join('|');

  return (
    <ul className={cn('grid gap-0.5', className)}>
      {items.map((item) => {
        const subs = item.children ?? [];
        const isOpen = subs.length > 0 && expanded.has(item.key);
        const subId = `${baseId}-${item.key}`;
        const content = (
          <>
            {expandable && (subs.length ? <ChevronDown className={cn('size-4 text-text-2 transition-transform duration-150', !isOpen && '-rotate-90')} aria-hidden /> : <span />)}
            <span className={cn('truncate text-text', labelSize === 'sm' ? 'text-[14px]' : 'text-[15px] font-medium')}>{item.label}</span>
            <span className={cn(barCell, 'h-2.5')}><RankBar id={item.key} value={item.value} max={max} /></span>
            {nums(item.value, sum)}
          </>
        );
        const interactive = cn(rowCls, cols, 'py-2 hover:bg-fill');
        let row: ReactNode;
        if (subs.length) {
          row = (
            <button type="button" data-rank-row={item.key} aria-expanded={isOpen} aria-controls={isOpen ? subId : undefined} className={interactive}
              onClick={() => setExpanded((prev) => { const next = new Set(prev); if (next.has(item.key)) next.delete(item.key); else next.add(item.key); return next; })}>
              {content}
            </button>
          );
        } else if (item.to) {
          row = <Link to={item.to} data-rank-row={item.key} className={interactive}>{content}</Link>;
        } else if (item.onClick) {
          row = <button type="button" data-rank-row={item.key} onClick={item.onClick} className={interactive}>{content}</button>;
        } else {
          row = <div data-rank-row={item.key} className={cn(rowCls, cols, 'py-2')}>{content}</div>;
        }
        return (
          <motion.li key={item.key} layout="position" layoutDependency={order} transition={{ layout: { duration: SWAP_S, ease: EASE_OUT } }}>
            {row}
            {isOpen && (
              <ul id={subId} className="mb-1 grid gap-0.5">
                {subs.map((s) => {
                  const subContent = (
                    <>
                      {expandable && <span />}
                      <span className="truncate pl-2 text-[14px] text-text-2">{s.label}</span>
                      <span className={cn(barCell, 'h-2')}><RankBar id={s.key} value={s.value} max={max} tone="sub" /></span>
                      {nums(s.value, item.value, true)}
                    </>
                  );
                  const subCls = cn(rowCls, cols, 'py-1.5');
                  return (
                    <li key={s.key}>
                      {s.to ? <Link to={s.to} data-rank-row={s.key} className={cn(subCls, 'hover:bg-fill')}>{subContent}</Link>
                        : s.onClick ? <button type="button" data-rank-row={s.key} onClick={s.onClick} className={cn(subCls, 'hover:bg-fill')}>{subContent}</button>
                        : <div data-rank-row={s.key} className={subCls}>{subContent}</div>}
                    </li>
                  );
                })}
                {item.allLink && (
                  <li>
                    <Link to={item.allLink.to} data-rank-all={item.key} className={cn(rowCls, 'block py-1.5 text-[14px] font-medium text-accent-text hover:bg-fill', expandable && 'pl-10')}>
                      {item.allLink.label}
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </motion.li>
        );
      })}
    </ul>
  );
}
