// 数据库迁移：在上一版结构的库上执行迁移，断言迁移后服务查询结果符合迁移规则。
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/index.ts';
import { LedgerService } from '../server/services/ledger.ts';

const MIGRATIONS = path.resolve('server/db/migrations');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** 只执行到 lastTag（含）为止的迁移，得到「上一版结构」的数据库文件 */
function databaseAt(lastTag: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'billing-migrate-'));
  dirs.push(dir);
  const folder = path.join(dir, 'migrations');
  cpSync(MIGRATIONS, folder, { recursive: true });
  const journalFile = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { tag: string }[] };
  const cut = journal.entries.findIndex((e) => e.tag === lastTag);
  if (cut < 0) throw new Error(`没有迁移 ${lastTag}`);
  journal.entries = journal.entries.slice(0, cut + 1);
  writeFileSync(journalFile, JSON.stringify(journal));
  const file = path.join(dir, 'billing.db');
  const sqlite = new Database(file);
  sqlite.pragma('foreign_keys = ON');
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  return { file, sqlite };
}

describe('迁移：来源去掉余额相关列', () => {
  it('含期初余额、还款日与校准记录的旧库迁移后，来源列表与交易不丢失，来源不再带余额相关字段', () => {
    const { file, sqlite } = databaseAt('0008_telegram_digest_ledger');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x');
      INSERT INTO ledgers (id, owner_user_id, name) VALUES ('L1', 'u1', 'alice');
      INSERT INTO user_settings (user_id) VALUES ('u1');
      INSERT INTO accounts (id, ledger_id, name, type, currency, opening_balance, opening_date, last4, repayment_day, no_bill_import, archived, last_calibrated_on, sort)
        VALUES ('a-card', 'L1', '招行信用卡', 'credit', 'CNY', -260000, '2026-10-01', '0123', 18, 0, 0, '2026-11-30', 1),
               ('a-cash', 'L1', '现金', 'cash', 'CNY', 30000, '2026-10-01', NULL, NULL, 1, 0, NULL, 2),
               ('a-old', 'L1', '旧钱包', 'cash', 'USD', 500, '2026-10-01', NULL, NULL, 0, 1, '2026-11-01', 3);
      INSERT INTO transactions (id, ledger_id, kind, date, amount, currency, account_id, merchant_name, source)
        VALUES ('t1', 'L1', 'expense', '2026-11-20', 3500, 'CNY', 'a-card', '盒马', 'manual'),
               ('t2', 'L1', 'income', '2026-11-25', 100000, 'CNY', 'a-cash', '工资', 'manual'),
               ('t3', 'L1', 'adjustment', '2026-11-30', -1200, 'CNY', 'a-card', '余额调整', 'manual');
    `);
    sqlite.close();

    const db = openDatabase(file);
    const columns = (db.$client.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]).map((c) => c.name);
    for (const c of ['opening_balance', 'opening_date', 'repayment_day', 'last_calibrated_on']) expect(columns).not.toContain(c);
    // 无账单导入留给工单 04 的迁移
    expect(columns).toEqual(expect.arrayContaining(['name', 'type', 'currency', 'last4', 'archived', 'no_bill_import']));
    const L = new LedgerService(db, { ledgerId: 'L1', userId: 'u1', today: () => '2026-12-05' });
    const all = L.listAccounts({ includeArchived: true });
    expect(all.map((a) => a.name)).toEqual(['招行信用卡', '现金', '旧钱包']);
    expect(all[0]).toMatchObject({ id: 'a-card', type: 'credit', currency: 'CNY', last4: '0123', archived: false });
    expect(all[2]).toMatchObject({ id: 'a-old', currency: 'USD', archived: true });
    for (const a of all) {
      for (const k of ['openingBalance', 'openingDate', 'repaymentDay', 'lastCalibratedOn', 'balance', 'balanceCNY']) expect(a).not.toHaveProperty(k);
    }
    expect(L.listAccounts().map((a) => a.name)).toEqual(['招行信用卡', '现金']);
    const txs = L.listTransactions({});
    expect(txs.map((x) => [x.id, x.amount, x.accountName]).sort()).toEqual([
      ['t1', 3500, '招行信用卡'],
      ['t2', 100000, '现金'],
      ['t3', -1200, '招行信用卡'],
    ]);
    db.$client.close();
  });
});
