// 汇率拉取与整库备份
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../server/db/index.ts';
import { reminders } from '../server/db/schema.ts';
import { listBackups, runBackup } from '../server/services/backup.ts';
import { fetchRates } from '../server/services/fx-fetch.ts';
import { createUserWithLedger } from '../server/services/users.ts';
import { LedgerService } from '../server/services/ledger.ts';
import { createScheduler } from '../server/jobs/scheduler.ts';
import { settingsLink } from '../shared/settings.ts';

let db: DB;
let dir: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  dir = mkdtempSync(path.join(tmpdir(), 'bs-jobs-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ok = (rates: Record<string, number>) => new Response(JSON.stringify({ rates: Object.fromEntries(Object.entries(rates).map(([d, r]) => [d, { CNY: r }])) }), { status: 200 });

describe('汇率拉取', () => {
  it('每天拉取 USD、JPY 对人民币；请求里只有币种和日期，不含账本数据', async () => {
    const { user, ledger } = createUserWithLedger(db, { username: 'alice', password: 'correct horse battery', role: 'user' });
    const L = new LedgerService(db, { ledgerId: ledger.id, userId: user.id, today: () => '2026-12-05' });
    L.addAccount({ name: '招商银行信用卡 秘密备注', type: 'credit', currency: 'CNY' });
    const seen: { url: string; init?: RequestInit }[] = [];
    const r = await fetchRates(db, new Date('2026-12-05T01:00:00Z'), {
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return ok(url.includes('base=USD') ? { '2026-12-04': 7.12 } : { '2026-12-04': 0.0493 });
      },
    });
    expect(r.ok).toBe(true);
    expect(seen.map((s) => s.url)).toEqual([
      'https://api.frankfurter.dev/v1/2026-11-25..2026-12-05?base=USD&symbols=CNY',
      'https://api.frankfurter.dev/v1/2026-11-25..2026-12-05?base=JPY&symbols=CNY',
    ]);
    expect(seen.every((s) => !s.init?.body && !JSON.stringify(s.init?.headers ?? {}).includes('招商'))).toBe(true);
    expect(L.convertToCNY(1000, 'USD', '2026-12-05')).toEqual({ value: 7120, rate: 7.12, rateDate: '2026-12-04', fallback: true });
  });
  it('拉取失败时提醒中心出现提示（同一天只提示一次）', async () => {
    const { user } = createUserWithLedger(db, { username: 'alice', password: 'correct horse battery', role: 'user' });
    const fail = async () => new Response('down', { status: 503 });
    await fetchRates(db, new Date('2026-12-05T01:00:00Z'), { fetchImpl: fail });
    await fetchRates(db, new Date('2026-12-05T03:00:00Z'), { fetchImpl: fail });
    const rs = db.select().from(reminders).all().filter((x) => x.userId === user.id);
    expect(rs.map((x) => [x.kind, x.title])).toEqual([['fx-failed', '今天的汇率拉取失败，外币金额暂用最近一天的汇率']]);
    // 点提醒直接到设置页「汇率」组
    expect(rs[0].link).toBe('/settings?section=fx');
    expect(rs[0].link).toBe(settingsLink('fx'));
  });
});

describe('整库备份', () => {
  it('写到数据目录 backups/，超出保留份数时删除最旧的', async () => {
    for (let i = 0; i < 4; i++) expect((await runBackup(db, dir, new Date(Date.UTC(2026, 11, 1 + i, 3)), 2)).ok).toBe(true);
    const files = readdirSync(path.join(dir, 'backups')).sort();
    expect(files).toEqual(['billing-20261203-030000.db', 'billing-20261204-030000.db']);
  });
  it('同一时刻连续备份两次、保留 1 份：只剩 1 个文件，且对应最新的那条记录', async () => {
    const now = new Date('2026-12-05T03:00:00Z');
    const first = await runBackup(db, dir, now, 1);
    const second = await runBackup(db, dir, now, 1);
    if (!first.ok || !second.ok) throw new Error('备份应成功');
    const files = readdirSync(path.join(dir, 'backups'));
    const records = listBackups(db);
    expect(files).toHaveLength(1);
    expect(records).toHaveLength(1);
    expect(records[0].fileName).toBe(second.fileName);
    expect(files[0]).toBe(records[0].fileName);
  });
  it('备份失败时管理员的提醒中心出现提示', async () => {
    const { user: admin } = createUserWithLedger(db, { username: 'admin', password: 'admin password 123', role: 'admin' });
    const { user: other } = createUserWithLedger(db, { username: 'bob', password: 'bob password 123', role: 'user' });
    const r = await runBackup(db, dir, new Date('2026-12-05T03:00:00Z'), 7, async () => { throw new Error('磁盘已满'); });
    expect(r.ok).toBe(false);
    const rs = db.select().from(reminders).all();
    expect(rs.filter((x) => x.userId === admin.id).map((x) => [x.kind, x.title])).toEqual([['backup-failed', '整库备份失败：磁盘已满']]);
    expect(rs.find((x) => x.userId === admin.id)!.link).toBe('/settings?section=admin');
    expect(rs.find((x) => x.userId === admin.id)!.link).toBe(settingsLink('admin'));
    expect(rs.filter((x) => x.userId === other.id)).toEqual([]);
  });
});

describe('定时任务', () => {
  it('按用户时区每天跑一次、拉汇率、按间隔备份', async () => {
    const { user, ledger } = createUserWithLedger(db, { username: 'alice', password: 'correct horse battery', role: 'admin' });
    const L = new LedgerService(db, { ledgerId: ledger.id, userId: user.id, today: () => '2026-12-05' });
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY' }).data!.id;
    L.addSubscription({ name: '视频会员', amount: 3000, currency: 'CNY', accountId: acc, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });
    let now = new Date('2026-12-05T01:00:00Z');
    let fetches = 0;
    const s = createScheduler({ db, dataDir: dir, now: () => now, fetchImpl: async () => { fetches++; return ok({ '2026-12-04': 7.1 }); } });
    await s.tick();
    await s.tick();
    expect(fetches).toBe(2); // USD + JPY，同一天不重复
    expect(existsSync(path.join(dir, 'backups'))).toBe(true);
    now = new Date('2026-12-06T02:00:00Z');
    await s.tick();
    expect(fetches).toBe(4);
    expect(readdirSync(path.join(dir, 'backups'))).toHaveLength(2);
    // 每日核对跑过：生成了明天扣费的提醒
    expect(db.select().from(reminders).all().some((r) => r.kind === 'due-tomorrow')).toBe(true);
  });
  it('同一轮里先拉汇率、再跑每日核对：外币订阅当天按新汇率自动记账', async () => {
    const { user, ledger } = createUserWithLedger(db, { username: 'alice', password: 'correct horse battery', role: 'user' });
    const L = new LedgerService(db, { ledgerId: ledger.id, userId: user.id, today: () => '2026-12-05' });
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY' }).data!.id;
    L.addSubscription({ name: 'ChatGPT Plus', amount: 2000, currency: 'USD', accountId: acc, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });
    const s = createScheduler({ db, dataDir: dir, now: () => new Date('2026-12-06T01:00:00Z'), fetchImpl: async () => ok({ '2026-12-05': 7.1 }) });
    await s.tick();
    expect(L.listTransactions({}).filter((x) => x.source === 'subscription-auto').map((x) => [x.date, x.amount])).toEqual([['2026-12-06', 14200]]);
  });
});
