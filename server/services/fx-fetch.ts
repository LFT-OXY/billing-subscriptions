// 每日拉取 USD、JPY 对人民币汇率。请求只含币种代码与日期，不发送任何账本数据。
// 数据源：Frankfurter（欧洲央行参考汇率，工作日更新，2026-12-06 核实可用）；可用 FX_SOURCE_URL 改为兼容接口。
import { randomUUID } from 'node:crypto';
import { addDays } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { settingsLink } from '../../shared/settings.ts';
import type { DB } from '../db/index.ts';
import { reminders, users } from '../db/schema.ts';
import { eq } from 'drizzle-orm';
import { setAutoRate } from './fx.ts';

const DEFAULT_FX_SOURCE = 'https://api.frankfurter.dev/v1';
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchRates(db: DB, now: Date, opts: { source?: string; fetchImpl?: Fetch } = {}) {
  const source = (opts.source ?? DEFAULT_FX_SOURCE).replace(/\/$/, '');
  const f = opts.fetchImpl ?? fetch;
  const end = now.toISOString().slice(0, 10);
  const start = addDays(end, -10);
  try {
    for (const cur of ['USD', 'JPY'] as const) {
      const res = await f(`${source}/${start}..${end}?base=${cur}&symbols=CNY`, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { rates?: Record<string, { CNY?: number }> };
      const entries = Object.entries(body.rates ?? {}).filter(([, r]) => typeof r.CNY === 'number' && r.CNY > 0);
      if (!entries.length) throw new Error('empty');
      for (const [date, r] of entries) setAutoRate(db, date, cur, r.CNY!);
    }
    return { ok: true as const };
  } catch (e) {
    for (const u of db.select().from(users).where(eq(users.status, 'active')).all()) {
      db.insert(reminders).values({ id: randomUUID(), userId: u.id, ledgerId: null, kind: 'fx-failed', refKey: `fx:${end}`, title: t.reminder.fxFailed, link: settingsLink('fx'), tone: 'warning' }).onConflictDoNothing().run();
    }
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
}
