import { and, desc, eq, lte } from 'drizzle-orm';
import type { Currency } from '../../shared/money.ts';
import type { DB } from '../db/index.ts';
import { fxOverrides, fxRates } from '../db/schema.ts';

export function setAutoRate(db: DB, date: string, currency: Currency, rate: number, source = 'auto') {
  db.insert(fxRates).values({ date, currency, rate, source }).onConflictDoUpdate({ target: [fxRates.date, fxRates.currency], set: { rate, source } }).run();
}

export interface RateFact {
  rate: number;
  rateDate: string;
  source: 'auto' | 'manual';
}
/** 取某天的汇率：同一天手动覆盖优先；当天没有就用之前最近一天（都没有时用之后最早一天） */
export function rateFor(db: DB, ledgerId: string, currency: Currency, date: string): RateFact | null {
  if (currency === 'CNY') return { rate: 1, rateDate: date, source: 'auto' };
  const o = db.select().from(fxOverrides).where(and(eq(fxOverrides.ledgerId, ledgerId), eq(fxOverrides.currency, currency), lte(fxOverrides.date, date))).orderBy(desc(fxOverrides.date)).limit(1).get();
  const a = db.select().from(fxRates).where(and(eq(fxRates.currency, currency), lte(fxRates.date, date))).orderBy(desc(fxRates.date)).limit(1).get();
  const best = o && (!a || o.date >= a.date) ? { rate: o.rate, rateDate: o.date, source: 'manual' as const } : a ? { rate: a.rate, rateDate: a.date, source: 'auto' as const } : null;
  if (best) return best;
  const later = db.select().from(fxRates).where(eq(fxRates.currency, currency)).orderBy(fxRates.date).limit(1).get();
  return later ? { rate: later.rate, rateDate: later.date, source: 'auto' } : null;
}

/** 月视图里的一天：source 只看当天有没有手动覆盖或自动汇率；rate/rateDate 是这天实际取用的汇率（缺失时为替代日期的） */
export interface FxDay {
  date: string;
  source: 'auto' | 'manual' | 'missing';
  rate: number | null;
  rateDate: string | null;
  autoRate: number | null;
}
