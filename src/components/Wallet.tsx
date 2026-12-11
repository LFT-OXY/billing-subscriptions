import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { cn } from 'cn';
import { Money, PeriodTag, SubIcon, mdw } from '@/components/common';
import { MarkPaidButton } from '@/components/MarkPaid';
import { t } from '@/lib/i18n';
import type { PeriodView } from '@/lib/types';

const VISIBLE = 5;
/** 悬停展开时各张卡依次错开（沿用原值，规范未写） */
const FAN_STAGGER_MS = 30;
/** 钱包式叠放卡片：下一笔在最上面（已到期未付的期排最前，最上面那张可直接点「已支付」），后面的卡片错层露出；悬停、聚焦或横向滑动时扇形展开 */
export function Wallet({ items }: { items: PeriodView[] }) {
  const shown = items.length > 6 ? items.slice(0, VISIBLE) : items.slice(0, 6);
  const [fanned, setFanned] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const navigate = useNavigate();
  const mid = (shown.length - 1) / 2;
  return (
    <div
      data-wallet
      className="group/wallet grid touch-pan-y"
      style={{ marginBottom: (shown.length - 1) * -10 }}
      onPointerDown={(e) => (start.current = { x: e.clientX, y: e.clientY })}
      onPointerUp={(e) => {
        const s = start.current;
        if (s && Math.abs(e.clientX - s.x) > 30 && Math.abs(e.clientX - s.x) > Math.abs(e.clientY - s.y)) setFanned((f) => !f);
        start.current = null;
      }}
      data-fanned={fanned || undefined}
    >
      {shown.map((v, i) => {
        const top = i === 0;
        return (
          // 卡片本身不是按钮：点卡片进详情由铺满整张卡的透明按钮负责（卡上文字与图标不接收点击，免得挡住它），「已支付」浮在上层（按钮不能套按钮）
          <div
            key={v.id}
            className={cn(
              'relative flex w-full items-center gap-3 rounded-2xl bg-wcard text-left shadow-wcard',
              'transition-[transform,box-shadow] duration-(--dur-l) ease-(--ease-out) hover:shadow-[0_2px_4px_rgba(0,0,0,.06),0_12px_28px_rgba(0,0,0,.14)]',
              '[transform:translateY(calc(var(--i)*-10px))_scale(calc(1-var(--i)*.028))]',
              'group-hover/wallet:[transform:translateY(calc(var(--i)*-5px))_translateX(calc((var(--i)-var(--mid))*4px))_rotate(calc((var(--i)-var(--mid))*.9deg))]',
              'group-focus-within/wallet:[transform:translateY(calc(var(--i)*-5px))_translateX(calc((var(--i)-var(--mid))*4px))_rotate(calc((var(--i)-var(--mid))*.9deg))]',
              'group-data-fanned/wallet:[transform:translateY(calc(var(--i)*-5px))_translateX(calc((var(--i)-var(--mid))*4px))_rotate(calc((var(--i)-var(--mid))*.9deg))]',
              '[html.rm_&]:![transform:translateY(calc(var(--i)*-5px))]',
              top ? 'p-4' : 'px-3.5 py-2.5',
            )}
            style={{ ['--i' as string]: i, ['--mid' as string]: mid, zIndex: 30 - i, transitionDelay: `${i * FAN_STAGGER_MS}ms` }}
          >
            <button
              type="button"
              aria-label={t.ui.overview.walletCardAria(v.name, mdw(v.due), v.label)}
              onClick={() => navigate(`/subscriptions/${v.subscriptionId}`)}
              className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <SubIcon className="pointer-events-none" name={v.name} icon={v.icon} categoryName={v.categoryName} size={top ? 46 : 34} layoutId={top ? `sub-icon-${v.subscriptionId}` : undefined} />
            <span className="pointer-events-none grid min-w-0 flex-1 gap-0.5">
              <span className={cn('truncate font-semibold', top ? 'text-[19px]' : 'text-[16px]')}>{v.name}</span>
              <span className="num truncate text-[14px] text-text-2">{mdw(v.due)}<span className="max-sm:hidden"> · {v.accountName}</span></span>
            </span>
            <span className="pointer-events-none grid shrink-0 justify-items-end gap-1">
              <Money value={v.expected} currency={v.currency} className={cn('font-semibold', top ? 'text-[18px]' : 'text-[16px]')} />
              <PeriodTag v={v} />
              {top && v.canMarkPaid && <MarkPaidButton v={v} className="pointer-events-auto mt-1" />}
            </span>
          </div>
        );
      })}
    </div>
  );
}
