import { addDays } from '../../shared/dates.ts';
import { openDatabase, type DB } from '../../server/db/index.ts';
import { createUserWithLedger } from '../../server/services/users.ts';
import { LedgerService } from '../../server/services/ledger.ts';
import { setAutoRate } from '../../server/services/fx.ts';

export interface TestClock {
  today: () => string;
  set: (d: string) => void;
  advance: (days: number) => void;
}
export function makeClock(start: string): TestClock {
  let d = start;
  return { today: () => d, set: (x) => (d = x), advance: (n) => (d = addDays(d, n)) };
}

/** 内存 SQLite + 一个用户与账本，时间可控 */
export function createTestEnv(today = '2026-12-05', opts: { db?: DB; username?: string; password?: string; role?: 'admin' | 'user' } = {}) {
  const db: DB = opts.db ?? openDatabase(':memory:');
  const clock = makeClock(today);
  const { user, ledger } = createUserWithLedger(db, { username: opts.username ?? 'alice', password: opts.password ?? 'correct horse battery', role: opts.role ?? 'user' });
  const svc = new LedgerService(db, { ledgerId: ledger.id, userId: user.id, today: clock.today });
  return { db, clock, user, ledger: svc, setRate: (currency: 'USD' | 'JPY', date: string, rate: number) => setAutoRate(db, date, currency, rate) };
}
export type TestEnv = ReturnType<typeof createTestEnv>;
