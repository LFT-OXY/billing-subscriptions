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
import { exportChannels } from '../server/services/notify.ts';
import { getSettings } from '../server/services/accounts-admin.ts';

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
    expect(columns).toEqual(expect.arrayContaining(['name', 'type', 'currency', 'last4', 'archived']));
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

describe('迁移：订阅变成提醒清单', () => {
  it('订阅的「到期自动记一笔」取来源原「无账单导入」；各期按新规则归为已记账 / 已跳过 / 试用 / 已排期；删掉的列与价格变化表不在了，期与订阅附件保留', () => {
    const { file, sqlite } = databaseAt('0011_import_skipped_malformed');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x');
      INSERT INTO ledgers (id, owner_user_id, name) VALUES ('L1', 'u1', 'alice');
      INSERT INTO user_settings (user_id) VALUES ('u1');
      INSERT INTO accounts (id, ledger_id, name, type, currency, no_bill_import, sort)
        VALUES ('a-oxy', 'L1', 'oxy', 'debit', 'CNY', 1, 1), ('a-card', 'L1', '招行信用卡', 'credit', 'CNY', 0, 2);
      INSERT INTO transactions (id, ledger_id, kind, date, amount, currency, account_id, merchant_name, source)
        VALUES ('t-auto', 'L1', 'expense', '2026-11-03', 3000, 'CNY', 'a-oxy', '百度网盘 SVIP', 'subscription-auto'),
               ('t-match', 'L1', 'expense', '2026-11-06', 2100, 'CNY', 'a-card', 'iCloud', 'alipay'),
               ('t-manual', 'L1', 'expense', '2026-10-06', 2100, 'CNY', 'a-card', '苹果服务', 'manual');
      INSERT INTO subscriptions (id, ledger_id, name, amount, currency, account_id, cycle_unit, cycle_every, start_date, anchor_day, track_from, keywords, tolerance_pct, early_days, late_days, grace_days, remind_days)
        VALUES ('s-pan', 'L1', '百度网盘 SVIP', 3000, 'CNY', 'a-oxy', 'month', 1, '2026-10-03', 3, '2026-10-03', '["百度网盘"]', 7.5, 2, 7, 3, 1),
               ('s-icloud', 'L1', 'iCloud+', 2100, 'CNY', 'a-card', 'month', 1, '2026-10-06', 6, '2026-10-06', '["icloud"]', 10, 1, 5, 2, 2);
      INSERT INTO subscription_periods (id, ledger_id, subscription_id, due, expected, currency, trial, state, matched_tx_id, actual, matched_by, auto_post_dismissed)
        VALUES ('p-auto', 'L1', 's-pan', '2026-11-03', 3000, 'CNY', 0, 'paid', 't-auto', 3000, 'auto-post', 0),
               ('p-dismissed', 'L1', 's-pan', '2026-10-03', 3000, 'CNY', 0, 'scheduled', NULL, NULL, NULL, 1),
               ('p-future', 'L1', 's-pan', '2026-12-03', 3000, 'CNY', 0, 'scheduled', NULL, NULL, NULL, 0),
               ('p-match', 'L1', 's-icloud', '2026-11-06', 2100, 'CNY', 0, 'paid', 't-match', 2100, 'auto', 0),
               ('p-manual', 'L1', 's-icloud', '2026-10-06', 2100, 'CNY', 0, 'paid', 't-manual', 2100, 'manual', 0),
               ('p-skip', 'L1', 's-icloud', '2026-12-06', 2100, 'CNY', 0, 'skipped', NULL, NULL, NULL, 0),
               ('p-trial', 'L1', 's-icloud', '2026-09-06', 0, 'CNY', 1, 'trial', NULL, NULL, NULL, 0);
      INSERT INTO price_changes (id, ledger_id, subscription_id, period_id, from_amount, to_amount, on_date, applied)
        VALUES ('pc1', 'L1', 's-icloud', 'p-match', 2100, 2500, '2026-11-06', 0);
      INSERT INTO attachments (id, ledger_id, subscription_id, file_name, mime_type, size, content)
        VALUES ('f-sub', 'L1', 's-icloud', '订阅截图.png', 'image/png', 4, X'89504e47');
    `);
    sqlite.close();

    const db = openDatabase(file);
    const cols = (table: string) => (db.$client.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols('accounts')).not.toContain('no_bill_import');
    const subCols = cols('subscriptions');
    for (const c of ['keywords', 'tolerance_pct', 'early_days', 'late_days', 'grace_days']) expect(subCols).not.toContain(c);
    expect(subCols).toEqual(expect.arrayContaining(['auto_post', 'remind_days', 'trial_end', 'trial_amount', 'status', 'ends_on', 'track_from']));
    const periodCols = cols('subscription_periods');
    for (const c of ['actual', 'matched_by', 'auto_post_dismissed']) expect(periodCols).not.toContain(c);
    expect(periodCols).toEqual(expect.arrayContaining(['state', 'matched_tx_id', 'expected', 'trial']));
    expect(db.$client.prepare(`SELECT name FROM sqlite_master WHERE name IN ('price_changes', '__sub_periods', '__sub_attachments')`).all()).toEqual([]);
    expect(db.$client.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // 新建订阅时「提前几天提醒」的库默认值为 3
    const remindDefault = (db.$client.prepare('PRAGMA table_info(subscriptions)').all() as { name: string; dflt_value: string | null }[]).find((c) => c.name === 'remind_days')!.dflt_value;
    expect(remindDefault).toBe('3');

    const L = new LedgerService(db, { ledgerId: 'L1', userId: 'u1', today: () => '2026-11-20' });
    const subs = L.listSubscriptions();
    expect(subs.map((s) => [s.id, s.autoPost, s.remindDays])).toEqual([['s-pan', true, 1], ['s-icloud', false, 2]]);
    const state = (id: string) => L.periodsOf(id === 'p-match' || id === 'p-manual' || id === 'p-skip' || id === 'p-trial' ? 's-icloud' : 's-pan').find((p) => p.id === id);
    expect([state('p-auto')?.state, state('p-auto')?.matchedTxId]).toEqual(['paid', 't-auto']);
    // 关联只记自动记的那一笔：原来对上、手动关联的期仍是已记账，但不再关联导入或手记的交易
    expect([state('p-match')?.state, state('p-match')?.matchedTxId]).toEqual(['paid', null]);
    expect([state('p-manual')?.state, state('p-manual')?.matchedTxId]).toEqual(['paid', null]);
    expect(state('p-skip')?.state).toBe('skipped');
    expect(state('p-trial')?.state).toBe('trial');
    expect(state('p-future')?.state).toBe('scheduled');
    // 撤销过自动记账、还没记账的期：转为已跳过，不会被补记
    expect(state('p-dismissed')?.state).toBe('skipped');
    const labels = Object.fromEntries(L.subscriptionPeriodViews('s-icloud').map((v) => [v.id, v.label]));
    expect(labels).toMatchObject({ 'p-match': '已记账', 'p-manual': '已记账', 'p-skip': '已跳过', 'p-trial': '试用中' });
    expect(L.subscriptionDetail('s-icloud')!.attachments.map((a) => a.id)).toEqual(['f-sub']);
    expect(L.subscriptionDetail('s-icloud')).not.toHaveProperty('priceChanges');
    // 删掉原来对上的导入交易与手记交易，期仍是已记账；删掉自动记的那一笔，期转为已跳过
    L.deleteTransaction('t-match');
    L.deleteTransaction('t-manual');
    expect([state('p-match')?.state, state('p-manual')?.state]).toEqual(['paid', 'paid']);
    L.deleteTransaction('t-auto');
    expect(state('p-auto')?.state).toBe('skipped');
    db.$client.close();
  });
});

describe('迁移：提醒只保留 3 类', () => {
  it('删掉价格变化、宽限期、可能漏扣、还款日、余额校准的未读提醒（已读的与保留类型不动）；渠道开关去掉这几类，保留类型的开关不变', () => {
    const { file, sqlite } = databaseAt('0012_subscriptions_as_reminders');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x');
      INSERT INTO reminders (id, user_id, kind, ref_key, title, read_at)
        VALUES ('r-price', 'u1', 'price-change', 'k1', '金额变化', NULL),
               ('r-grace', 'u1', 'grace', 'k2', '宽限期', NULL),
               ('r-missed', 'u1', 'missed', 'k3', '可能漏扣', NULL),
               ('r-repay', 'u1', 'repayment', 'k4', '还款日', NULL),
               ('r-calib', 'u1', 'calibrate', 'k5', '余额校准', NULL),
               ('r-read', 'u1', 'grace', 'k6', '已读的宽限期', '2026-12-01T00:00:00.000Z'),
               ('r-due', 'u1', 'due-tomorrow', 'k7', '明天扣费', NULL),
               ('r-trial', 'u1', 'trial', 'k8', '试用转正', NULL),
               ('r-auto', 'u1', 'auto-posted', 'k9', '已自动记账', NULL),
               ('r-fx', 'u1', 'fx-failed', 'k10', '汇率拉取失败', NULL);
      INSERT INTO notify_channels (id, user_id, type, status, config, types)
        VALUES ('c1', 'u1', 'bark', 'enabled', '{"server":"https://api.day.app","deviceKey":"K"}',
                '{"due":true,"trial":false,"price-change":false,"grace":true,"auto-posted":true,"repayment":false,"calibrate":true,"fx-failed":false}');
    `);
    sqlite.close();

    const db = openDatabase(file);
    const ids = (db.$client.prepare('SELECT id FROM reminders ORDER BY id').all() as { id: string }[]).map((r) => r.id);
    expect(ids).toEqual(['r-auto', 'r-due', 'r-fx', 'r-read', 'r-trial']);
    expect(exportChannels(db, 'u1')).toEqual([{ type: 'bark', server: 'https://api.day.app', types: { due: true, trial: false, 'auto-posted': true, 'fx-failed': false, 'backup-failed': true } }]);
    db.$client.close();
  });
});

describe('迁移：个人设置加液态玻璃色调', () => {
  it('已有用户迁移后色调为默认清透，主题、减少动效与时区原样保留', () => {
    const { file, sqlite } = databaseAt('0014_ai_catalog_ops');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x'), ('u2', 'bob', 'x');
      INSERT INTO user_settings (user_id, timezone, theme, reduce_motion) VALUES ('u1', 'Asia/Tokyo', 'dark', 1), ('u2', 'Asia/Shanghai', 'system', 0);
    `);
    sqlite.close();

    const db = openDatabase(file);
    const columns = (db.$client.prepare('PRAGMA table_info(user_settings)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toContain('glass_tint');
    expect(getSettings(db, 'u1')).toEqual({ userId: 'u1', timezone: 'Asia/Tokyo', theme: 'dark', reduceMotion: true, glassTint: 'clear', reimbursementsEnabled: false });
    expect(getSettings(db, 'u2')).toEqual({ userId: 'u2', timezone: 'Asia/Shanghai', theme: 'system', reduceMotion: false, glassTint: 'clear', reimbursementsEnabled: false });
    db.$client.close();
  });
});

describe('迁移：独立公司报销', () => {
  it('已有用户默认关闭，旧设置不变，新表只归属用户而非账本', () => {
    const { file, sqlite } = databaseAt('0016_subscription_icons');
    sqlite.exec(`
      INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'x');
      INSERT INTO user_settings (user_id, timezone, theme, reduce_motion, glass_tint) VALUES ('u1', 'Asia/Tokyo', 'dark', 1, 'warm');
    `);
    sqlite.close();
    const db = openDatabase(file);
    try {
      expect(getSettings(db, 'u1')).toEqual({ userId: 'u1', timezone: 'Asia/Tokyo', theme: 'dark', reduceMotion: true, glassTint: 'warm', reimbursementsEnabled: false });
      const columns = (db.$client.prepare('PRAGMA table_info(reimbursements)').all() as { name: string }[]).map(row => row.name);
      expect(columns).toContain('user_id');
      for (const name of ['ledger_id', 'transaction_id', 'account_id', 'category_id', 'subscription_id']) expect(columns).not.toContain(name);
      expect(db.$client.prepare('PRAGMA foreign_key_list(reimbursements)').all()).toEqual([expect.objectContaining({ table: 'users', from: 'user_id', to: 'id', on_delete: 'CASCADE' })]);
      db.$client.prepare(`INSERT INTO reimbursements (id, user_id, title, purpose, amount, submitted_on) VALUES ('r1', 'u1', '出差', 'travel', 100, '2026-12-01')`).run();
      expect(db.$client.prepare('SELECT version, note, paid_on FROM reimbursements').get()).toEqual({ version: 1, note: '', paid_on: null });
      expect(db.$client.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      db.$client.prepare(`DELETE FROM users WHERE id = 'u1'`).run();
      expect(db.$client.prepare('SELECT id FROM reimbursements').all()).toEqual([]);
    } finally {
      db.$client.close();
    }
  });
});
