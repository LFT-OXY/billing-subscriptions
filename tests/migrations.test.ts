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
    // 余额调整 t3 由后面的 0010 迁移删除（见下一组）
    expect(txs.map((x) => [x.id, x.amount, x.accountName]).sort()).toEqual([
      ['t1', 3500, '招行信用卡'],
      ['t2', 100000, '现金'],
    ]);
    db.$client.close();
  });
});

describe('迁移：交易只剩支出、收入、退款', () => {
  it('旧库里的转账与余额调整（连同附件）被删除，未处理的转账草稿丢弃；支出、收入、退款与原币金额原样保留', () => {
    const { file, sqlite } = databaseAt('0009_source_without_balance');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x');
      INSERT INTO ledgers (id, owner_user_id, name) VALUES ('L1', 'u1', 'alice');
      INSERT INTO user_settings (user_id) VALUES ('u1');
      INSERT INTO accounts (id, ledger_id, name, type, currency, sort)
        VALUES ('a-card', 'L1', '招行信用卡', 'credit', 'CNY', 1), ('a-cash', 'L1', '现金', 'cash', 'CNY', 2), ('a-usd', 'L1', '美元卡', 'debit', 'USD', 3);
      INSERT INTO transactions (id, ledger_id, kind, date, amount, currency, account_id, to_account_id, to_amount, to_currency, original_amount, original_currency, merchant_name, source, platform, platform_tx_id, refund_of)
        VALUES ('t-exp', 'L1', 'expense', '2026-11-20', 3500, 'CNY', 'a-card', NULL, NULL, NULL, NULL, NULL, '京东', 'alipay', 'alipay', 'P1', NULL),
               ('t-ref', 'L1', 'refund', '2026-11-22', 1500, 'CNY', 'a-card', NULL, NULL, NULL, NULL, NULL, '京东 退款', 'alipay', 'alipay', 'P1_R1', 't-exp'),
               ('t-inc', 'L1', 'income', '2026-11-25', 100000, 'CNY', 'a-cash', NULL, NULL, NULL, NULL, NULL, '工资', 'manual', NULL, NULL, NULL),
               ('t-usd', 'L1', 'expense', '2026-11-26', 7200, 'CNY', 'a-card', NULL, NULL, NULL, 1000, 'USD', 'Steam', 'manual', NULL, NULL, NULL),
               ('t-tr', 'L1', 'transfer', '2026-11-27', 260000, 'CNY', 'a-cash', 'a-card', 260000, 'CNY', NULL, NULL, '', 'manual', NULL, NULL, NULL),
               ('t-fx', 'L1', 'transfer', '2026-11-28', 7130, 'CNY', 'a-cash', 'a-usd', 1000, 'USD', NULL, NULL, '', 'manual', NULL, NULL, NULL),
               ('t-adj', 'L1', 'adjustment', '2026-11-30', -1200, 'CNY', 'a-card', NULL, NULL, NULL, NULL, NULL, '余额调整', 'manual', NULL, NULL, NULL);
      INSERT INTO drafts (id, ledger_id, kind, source, status, flags, payload)
        VALUES ('d-tr', 'L1', 'transaction', 'alipay', 'pending', '{"unmappedCounterpart":"余额宝"}', '{"kind":"transfer","date":"2026-12-01","amount":5000,"currency":"CNY","accountId":"a-cash","toAccountId":null,"merchantName":"余额宝"}'),
               ('d-exp', 'L1', 'transaction', 'ai', 'pending', '{}', '{"kind":"expense","date":"2026-12-01","amount":800,"currency":"CNY","accountId":"a-cash","merchantName":"瑞幸"}');
      INSERT INTO attachments (id, ledger_id, transaction_id, draft_id, file_name, mime_type, size, content)
        VALUES ('f-exp', 'L1', 't-exp', NULL, '发票.pdf', 'application/pdf', 4, X'25504446'),
               ('f-tr', 'L1', 't-tr', NULL, '还款.png', 'image/png', 4, X'89504e47'),
               ('f-dtr', 'L1', NULL, 'd-tr', '截图.png', 'image/png', 4, X'89504e47'),
               ('f-dexp', 'L1', NULL, 'd-exp', '小票.png', 'image/png', 4, X'89504e47');
    `);
    sqlite.close();

    const db = openDatabase(file);
    const columns = (db.$client.prepare('PRAGMA table_info(transactions)').all() as { name: string }[]).map((c) => c.name);
    for (const c of ['to_account_id', 'to_amount', 'to_currency']) expect(columns).not.toContain(c);
    expect(columns).toEqual(expect.arrayContaining(['original_amount', 'original_currency', 'refund_of', 'kind', 'amount', 'account_id']));
    // 外键仍然完整：附件仍指向交易表，交易仍指向来源
    expect(db.$client.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // 暂存附件用的临时表已删除
    expect(db.$client.prepare(`SELECT name FROM sqlite_master WHERE name = '__tx_attachments'`).all()).toEqual([]);

    const L = new LedgerService(db, { ledgerId: 'L1', userId: 'u1', today: () => '2026-12-05' });
    const txs = L.listTransactions({});
    expect(txs.map((x) => [x.id, x.kind, x.amount]).sort()).toEqual([
      ['t-exp', 'expense', 3500],
      ['t-inc', 'income', 100000],
      ['t-ref', 'refund', 1500],
      ['t-usd', 'expense', 7200],
    ]);
    expect(L.getTransaction('t-ref')).toMatchObject({ refundOf: 't-exp' });
    expect(L.getTransaction('t-usd')).toMatchObject({ originalAmount: 1000, originalCurrency: 'USD' });
    expect(L.getTransaction('t-tr')).toBeUndefined();
    expect(L.getTransaction('t-adj')).toBeUndefined();
    // 统计：支出已扣退款、收入不变，没有余额调整一栏
    const nov = L.monthSummary('2026-11');
    expect(nov).toMatchObject({ expense: 3500 + 7200 - 1500, grossExpense: 3500 + 7200, refund: 1500, income: 100000 });
    expect(nov).not.toHaveProperty('adjustment');
    // 附件：支出的附件保留，转账的附件随转账删除；被丢弃的转账草稿的附件也删除
    expect(L.transactionAttachments('t-exp').map((x) => x.id)).toEqual(['f-exp']);
    expect(L.getAttachment('f-tr')).toBeUndefined();
    expect(L.getAttachment('f-dtr')).toBeUndefined();
    expect(L.getAttachment('f-dexp')).toMatchObject({ draftId: 'd-exp' });
    // 草稿：未处理的转账草稿丢弃，其余草稿不动
    expect(L.listDrafts('all').map((d) => d.id)).toEqual(['d-exp']);
    expect(() => L.confirmDraft('d-tr')).toThrow('这条草稿已经处理过了');
    db.$client.close();
  });
});
