// 统计：月度趋势（工单 12-06-billing-p2-reports #02）。服务层用内存 SQLite，接口层用临时库。
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { toMinor } from '../shared/money.ts';
import { monthEnd, monthOf } from '../shared/dates.ts';
import { categories, transactions } from '../server/db/schema.ts';
import { openDatabase } from '../server/db/index.ts';
import { createApp } from '../server/http/app.ts';
import { RuleError } from '../server/services/errors.ts';
import type { MonthSummary } from '../server/domain/stats.ts';
import { createTestEnv } from './fixtures/env.ts';
import { createReportsEnv, REPORT_MONTHS } from './fixtures/reports-scenario.ts';

function simpleLedger() {
  const env = createTestEnv('2026-12-06');
  const L = env.ledger;
  const cash = L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' }).data!.id;
  const food = L.categoryIdByKey('food')!;
  const add = (kind: 'expense' | 'income', amount: number, date: string, extra: Record<string, unknown> = {}) =>
    L.addTransaction({ kind, amount: toMinor(amount), accountId: cash, date, merchantName: '某商户', ...extra });
  add('expense', 100, '2025-06-10', { categoryId: food });
  add('expense', 300, '2026-01-10', { categoryId: food });
  add('expense', 500, '2026-11-02', { categoryId: L.categoryIdByKey('food-coffee') });
  add('income', 2000, '2026-11-05');
  add('expense', 60, '2026-12-01');
  return { env, L, food };
}

describe('月度趋势：近 12 个月', () => {
  it('返回含当月在内的 12 个月，当月标「未结束」并带截至日期', () => {
    const { L } = simpleLedger();
    const r = L.monthlyTrend('12m');
    expect(r.months.map((m) => m.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(r.months.filter((m) => m.partial).map((m) => m.month)).toEqual(['2026-12']);
    expect(r.asOf).toBe('2026-12-06');
  });
  it('合计：支出已扣退款、收入、结余；月均不含未结束的当月', () => {
    const { L } = simpleLedger();
    const r = L.monthlyTrend('12m');
    expect(r.totals).toEqual({ expense: toMinor(860), income: toMinor(2000), net: toMinor(2000 - 860), avgExpense: toMinor(800 / 11), fullMonths: 11 });
    const dec = r.months.at(-1)!;
    expect(dec).toMatchObject({ expense: toMinor(60) });
    expect(dec).not.toHaveProperty('adjustment');
  });
  it('每月给出支出最多的大类，带分类 ID，供跳转交易页筛选', () => {
    const { L, food } = simpleLedger();
    const nov = L.monthlyTrend('12m').months.find((m) => m.month === '2026-11');
    expect(nov?.byCategory).toEqual([{ id: food, name: '餐饮', value: toMinor(500) }]);
  });
});

describe('月度趋势：自然年', () => {
  it('某一年的 1–12 月；已过去的年份没有未结束的月份，月均从首笔交易所在月份算起', () => {
    const { L } = simpleLedger();
    const r = L.monthlyTrend(2025);
    expect(r.months.map((m) => m.month)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12']);
    expect(r.months.some((m) => m.partial)).toBe(false);
    // 首笔交易在 2025-06：月均按 6–12 月共 7 个月平均，¥100 ÷ 7 = ¥14.29
    expect(r.totals).toMatchObject({ expense: toMinor(100), avgExpense: 1429, fullMonths: 7 });
  });
  it('可选的年份从最早一笔交易所在年到今年，新的在前', () => {
    const { L } = simpleLedger();
    expect(L.monthlyTrend('12m').years).toEqual([2026, 2025]);
  });
  it('年份不合法（未来、格式不对）时返回可读的错误', () => {
    const { L } = simpleLedger();
    expect(() => L.monthlyTrend(2027)).toThrow(RuleError);
    expect(() => L.monthlyTrend(Number.NaN)).toThrow(RuleError);
  });
});

describe('月度趋势：空账本', () => {
  it('没有交易时标记为空', () => {
    const env = createTestEnv('2026-12-06');
    const r = env.ledger.monthlyTrend('12m');
    expect(r.empty).toBe(true);
    expect(r.years).toEqual([2026]);
  });
});

/**
 * 工单 04 起导入的扣款不再拿去对订阅，「订阅」一栏只算到期自动记的那几笔：演示数据里只有建行卡上的房租（¥3,200，每月 18 日）打开了自动记账，
 * 10、11 月各记一笔，9 月还没开始追踪，12 月 18 日还没到。其余各栏与改造前一致
 */
const SUBSCRIPTION_NOW: Record<string, number> = { '2026-09': 0, '2026-10': 320000, '2026-11': 320000, '2026-12': 0 };
function withoutAdjustment(months: Record<string, { adjustment?: number; byCategory: { name: string; value: number }[] }>) {
  return Object.fromEntries(Object.entries(months).map(([k, { adjustment: _a, ...m }]) => [k, { ...m, subscription: SUBSCRIPTION_NOW[k] }]));
}

describe('统计口径：交易只剩三种后，支出、收入、退款的月度收支与分类占比与迁移前一致', () => {
  // 迁移前的代码在同一份数据（另有两笔转账、一笔余额调整）上的输出；迁移把转账与余额调整删掉，三种交易不动
  const before = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'fixtures/stats-before-three-kinds.json'), 'utf8')) as {
    months: Record<string, { adjustment?: number; byCategory: { name: string; value: number }[] }>; share: Record<string, unknown>;
  };
  it('每个月的月度收支相同（只少了余额调整一栏）', () => {
    const env = createReportsEnv();
    const months = withoutAdjustment(before.months);
    for (const ym of REPORT_MONTHS) expect(env.ledger.monthSummary(ym)).toEqual(months[ym]);
  });
  // 分类 ID 每次建库随机生成，对照时只保留「有没有 ID」（未分类、未细分为 null）
  const anonymize = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (k, x) => (k === 'id' ? (x === null ? null : 'id') : x));
  it('每个月与整段时间的支出、收入分类占比相同', () => {
    const env = createReportsEnv();
    for (const ym of REPORT_MONTHS) {
      for (const kind of ['expense', 'income']) expect(anonymize(env.ledger.categoryShare(`${ym}-01`, monthEnd(ym), kind))).toEqual(anonymize(before.share[`${ym}:${kind}`]));
    }
    expect(anonymize(env.ledger.categoryShare('2026-09-01', '2026-12-31', 'expense'))).toEqual(anonymize(before.share['all:expense']));
  });
});

describe('「本月汇总」改为复用按时间段汇总，结果与改造前一致', () => {
  // 工单 03 删除了余额调整一栏，其余字段仍须与改造前相同
  const before = withoutAdjustment(JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'fixtures/month-summary-before.json'), 'utf8')).months);
  const legacyShape = (m: Omit<MonthSummary, 'byCategory'> & { byCategory: { name: string; value: number }[] }) => {
    const { byCategory, ...rest } = m;
    return { ...rest, byCategory: byCategory.map(({ name, value }) => ({ name, value })) };
  };
  it('演示数据上每个月的本月汇总与改造前完全相同（含返回形状）', () => {
    const env = createReportsEnv();
    for (const ym of REPORT_MONTHS) expect(env.ledger.monthSummary(ym)).toEqual(before[ym]);
  });
  it('趋势序列里同一个月的数字与本月汇总相同', () => {
    const env = createReportsEnv();
    const trend = env.ledger.monthlyTrend(2026);
    for (const ym of REPORT_MONTHS.filter((m) => m.startsWith('2026'))) {
      const found = trend.months.find((x) => x.month === ym);
      expect(found).toBeDefined();
      const { partial: _p, ...m } = found!;
      expect(legacyShape(m)).toEqual(before[ym]);
    }
  });
  it('退款冲减到原支出分类：12 月京东退款后「购物」只剩当月其他购物', () => {
    const env = createReportsEnv();
    const dec = env.ledger.monthlyTrend('12m').months.at(-1);
    expect(dec?.refund).toBe(toMinor(129));
    expect(dec?.byCategory.find((c) => c.name === '购物')?.value).toBe(before['2026-12'].byCategory.find((c) => c.name === '购物')!.value);
  });
});

describe('月度趋势接口', () => {
  async function setup() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-reports-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-06T02:00:00Z') });
    const client = () => {
      let cookie = '';
      const req = async (method: string, url: string, body?: unknown) => {
        const h: Record<string, string> = { origin: 'http://localhost', 'content-type': 'application/json' };
        if (cookie) h.cookie = cookie;
        const res = await app.request(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        return { status: res.status, data: (await res.json()) as any };
      };
      return { get: (u: string) => req('GET', u), post: (u: string, b: unknown = {}) => req('POST', u, b) };
    };
    const admin = client();
    await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' });
    const user = async (name: string) => {
      await admin.post('/api/admin/users', { username: name, password: `${name} password 123`, role: 'user' });
      const c = client();
      await c.post('/api/auth/login', { username: name, password: `${name} password 123` });
      return c;
    };
    return { dir, admin, user, anon: client() };
  }

  it('只统计当前用户自己的账本', async () => {
    const s = await setup();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      expect((await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '午饭', date: '2026-12-02' })).status).toBe(200);
      const ra = await a.get('/api/stats/trend?range=12m');
      expect(ra.status).toBe(200);
      expect(ra.data.totals).toMatchObject({ expense: 1200 });
      const rb = await b.get('/api/stats/trend?range=12m');
      expect(rb.status).toBe(200);
      expect(rb.data).toMatchObject({ empty: true, totals: { expense: 0, income: 0 } });
      expect((await s.admin.get('/api/stats/trend?range=12m')).data.totals).toMatchObject({ expense: 0 });
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
  it('范围参数：默认近 12 个月；自然年；不合法的返回 422 与可读错误；未登录 401', async () => {
    const s = await setup();
    try {
      const a = await s.user('alice');
      const def = await a.get('/api/stats/trend');
      expect(def.status).toBe(200);
      expect(def.data.range).toBe('12m');
      const y = await a.get('/api/stats/trend?range=2025');
      expect(y.status).toBe(200);
      expect(y.data.months[0]?.month).toBe('2025-01');
      const bad = await a.get('/api/stats/trend?range=abc');
      expect(bad.status).toBe(422);
      expect(bad.data.error.message).toMatch(/[一-龥]/);
      expect((await s.anon.get('/api/stats/trend')).status).toBe(401);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});

// 分类占比（工单 12-06-billing-p2-reports #03）
describe('分类占比：服务层', () => {
  function twoLevelLedger() {
    const env = createTestEnv('2026-12-06');
    const L = env.ledger;
    const cash = L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' }).data!.id;
    const id = (k: string) => L.categoryIdByKey(k)!;
    const add = (kind: 'expense' | 'income', amount: number, date: string, categoryId?: string) =>
      L.addTransaction({ kind, amount: toMinor(amount), accountId: cash, date, merchantName: `商户${amount}`, ...(categoryId ? { categoryId } : {}) });
    add('expense', 50, '2026-11-03', id('food'));
    add('expense', 30, '2026-11-04', id('food-coffee'));
    add('expense', 20, '2026-11-05', id('food-delivery'));
    add('expense', 80, '2026-11-06', id('transport-taxi'));
    add('expense', 10, '2026-11-07');
    add('expense', 999, '2026-10-31', id('food'));
    add('income', 3000, '2026-11-10', id('income-salary'));
    return { env, L, id };
  }
  it('只算起止日期内的交易；大类按金额排，子类在大类内，直接记在大类上的为「（未细分）」，无分类为「未分类」', () => {
    const { L, id } = twoLevelLedger();
    const r = L.categoryShare('2026-11-01', '2026-11-30', 'expense');
    expect(r.total).toBe(toMinor(190));
    expect(r.categories).toEqual([
      { id: id('food'), name: '餐饮', value: toMinor(100), children: [
        { id: null, name: '（未细分）', value: toMinor(50) },
        { id: id('food-coffee'), name: '咖啡茶饮', value: toMinor(30) },
        { id: id('food-delivery'), name: '外卖', value: toMinor(20) },
      ] },
      { id: id('transport'), name: '交通', value: toMinor(80), children: [{ id: id('transport-taxi'), name: '打车', value: toMinor(80) }] },
      { id: null, name: '未分类', value: toMinor(10), children: [] },
    ]);
  });
  it('收入：只算收入', () => {
    const { L, id } = twoLevelLedger();
    const r = L.categoryShare('2026-11-01', '2026-11-30', 'income');
    expect(r.total).toBe(toMinor(3000));
    expect(r.categories).toEqual([{ id: id('income'), name: '收入', value: toMinor(3000), children: [{ id: id('income-salary'), name: '工资', value: toMinor(3000) }] }]);
  });
  it('合计等于同时段的支出（已扣退款）与收入；大类金额与本月汇总一致', () => {
    const env = createReportsEnv();
    for (const ym of REPORT_MONTHS) {
      const m = env.ledger.monthSummary(ym);
      const exp = env.ledger.categoryShare(`${ym}-01`, monthEnd(ym), 'expense');
      expect(exp.total).toBe(m.expense);
      expect(exp.categories.map((c) => [c.name, c.value])).toEqual(m.byCategory.filter((c) => c.value !== 0).map((c) => [c.name, c.value]));
      expect(env.ledger.categoryShare(`${ym}-01`, monthEnd(ym), 'income').total).toBe(m.income);
    }
  });
  it('点分类打开的交易页能对上：退款本身没有分类时，也按原支出的分类出现在筛选结果里', () => {
    const env = createReportsEnv();
    const L = env.ledger;
    const refund = L.listTransactions({ kinds: ['refund'] }).find((x) => x.refundOf);
    expect(refund).toBeDefined();
    expect(L.editTransaction(refund!.id, { categoryId: null }, refund!.version).ok).toBe(true);
    const from = `${monthOf(refund!.date)}-01`;
    const to = monthEnd(monthOf(refund!.date));
    const share = L.categoryShare(from, to, 'expense');
    const orig = L.getTransaction(refund!.refundOf!)!;
    const origCat = L.listCategories().find((c) => c.id === orig.categoryId)!;
    const top = share.categories.find((c) => c.id === (origCat.parentId ?? origCat.id));
    expect(top).toBeDefined();
    const listed = L.listTransactions({ from, to, categoryId: top!.id! });
    expect(listed.map((x) => x.id)).toContain(refund!.id);
    // 列表里分类仍是退款自己的（未分类），旁边另给按哪个原支出分类归集
    const row = listed.find((x) => x.id === refund!.id)!;
    expect(row.categoryLabel).toBe('未分类');
    expect(row.refundCategoryLabel).toBe(L.categoryPath(orig.categoryId));
    expect(row.refundCategoryLabel).toMatch(/ \/ /);
    expect(listed.filter((x) => x.kind !== 'refund').every((x) => x.refundCategoryLabel === null)).toBe(true);
    const net = listed.reduce((n, x) => n + (x.kind === 'refund' ? -x.amountCNY : x.kind === 'expense' ? x.amountCNY : 0), 0);
    expect(net).toBe(top!.value);
  });
  it('子分类移到别的大类后，统计按新大类归集（工单 05 未完成，直接改数据构造）', () => {
    const { env, L, id } = twoLevelLedger();
    env.db.update(categories).set({ parentId: id('transport') }).where(eq(categories.id, id('food-coffee'))).run();
    const r = L.categoryShare('2026-11-01', '2026-11-30', 'expense');
    expect(r.categories.find((c) => c.id === id('transport'))).toMatchObject({ value: toMinor(110), children: expect.arrayContaining([{ id: id('food-coffee'), name: '咖啡茶饮', value: toMinor(30) }]) });
    expect(r.categories.find((c) => c.id === id('food'))?.value).toBe(toMinor(70));
  });
  it('起止日期或收支类型不合法时返回可读的错误', () => {
    const { L } = twoLevelLedger();
    expect(() => L.categoryShare('2026-13-01', '2026-11-30', 'expense')).toThrow(RuleError);
    expect(() => L.categoryShare('', '2026-11-30', 'expense')).toThrow(RuleError);
    expect(() => L.categoryShare('2026-12-01', '2026-11-30', 'expense')).toThrow(RuleError);
    expect(() => L.categoryShare('2026-11-01', '2026-11-30', 'transfer')).toThrow(RuleError);
  });
});

describe('分类占比接口', () => {
  async function setup() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-share-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-06T02:00:00Z') });
    const client = () => {
      let cookie = '';
      const req = async (method: string, url: string, body?: unknown) => {
        const h: Record<string, string> = { origin: 'http://localhost', 'content-type': 'application/json' };
        if (cookie) h.cookie = cookie;
        const res = await app.request(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        return { status: res.status, data: (await res.json()) as any };
      };
      return { get: (u: string) => req('GET', u), post: (u: string, b: unknown = {}) => req('POST', u, b) };
    };
    const admin = client();
    await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' });
    const user = async (name: string) => {
      await admin.post('/api/admin/users', { username: name, password: `${name} password 123`, role: 'user' });
      const c = client();
      await c.post('/api/auth/login', { username: name, password: `${name} password 123` });
      return c;
    };
    return { dir, user, anon: client() };
  }
  it('只统计当前用户自己的账本；默认看支出；参数不合法 422 与可读错误；未登录 401', async () => {
    const s = await setup();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      expect((await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '午饭', date: '2026-12-02' })).status).toBe(200);
      const q = '/api/stats/categories?from=2026-12-01&to=2026-12-31';
      const ra = await a.get(q);
      expect(ra.status).toBe(200);
      expect(ra.data).toMatchObject({ kind: 'expense', total: 1200 });
      expect(ra.data.categories).toHaveLength(1);
      const rb = await b.get(q);
      expect(rb.status).toBe(200);
      expect(rb.data).toMatchObject({ total: 0, categories: [] });
      const inc = await a.get(`${q}&kind=income`);
      expect(inc.status).toBe(200);
      expect(inc.data).toMatchObject({ kind: 'income', total: 0 });
      for (const bad of ['/api/stats/categories?from=2026-12-31&to=2026-12-01', '/api/stats/categories?from=abc&to=2026-12-01', '/api/stats/categories', `${q}&kind=transfer`]) {
        const r = await a.get(bad);
        expect(r.status).toBe(422);
        expect(r.data.error.message).toMatch(/[一-龥]/);
      }
      expect((await s.anon.get(q)).status).toBe(401);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});

describe('订阅成本：服务层', () => {
  function costLedger() {
    const env = createTestEnv('2026-12-06');
    const L = env.ledger;
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY' }).data!.id;
    const add = (name: string, amount: number, currency: 'CNY' | 'USD' | 'JPY', extra: Record<string, unknown> = {}) =>
      L.addSubscription({ name, amount, currency, accountId: acc, startDate: '2026-11-20', cycle: { unit: 'month', every: 1 }, ...extra }).data!;
    return { env, L, add };
  }
  it('扣费中的订阅折合成每月、每年人民币；外币按最新汇率并给出汇率日期；从未取到汇率的不计入合计', () => {
    const { env, L, add } = costLedger();
    env.setRate('USD', '2026-11-01', 7.0);
    env.setRate('USD', '2026-12-05', 7.2);
    const rent = add('房租', toMinor(3500), 'CNY');
    const gpt = add('ChatGPT Plus', 2000, 'USD');
    const ns = add('Nintendo Switch Online', 2400, 'JPY', { cycle: { unit: 'year', every: 1 } });
    const r = L.subscriptionCostReport();
    expect(r.asOf).toBe('2026-12-06');
    expect(r.items.map((x) => x.id)).toEqual([rent.id, gpt.id, ns.id]);
    expect(r.items[1]).toMatchObject({ name: 'ChatGPT Plus', currency: 'USD', monthlyCNY: 14400, yearlyCNY: 172800, fxDate: '2026-12-05', missingRate: false });
    expect(r.items[2]).toMatchObject({ monthlyCNY: null, missingRate: true });
    expect(r.totals).toEqual({ count: 2, monthlyCNY: toMinor(3500) + 14400, yearlyCNY: toMinor(42000) + 172800 });
  });
  it('不续费的到期前计入并带到期日，到期后不计；已退订的不计', () => {
    const { env, L, add } = costLedger();
    const video = add('腾讯视频 VIP', 2500, 'CNY', { startDate: '2026-11-26' });
    const gone = add('爱奇艺', 1900, 'CNY');
    L.setSubscriptionStatus(video.id, 'no-renew', video.version);
    L.setSubscriptionStatus(gone.id, 'cancelled', gone.version);
    const r = L.subscriptionCostReport();
    expect(r.items.map((x) => x.id)).toEqual([video.id]);
    expect(r.items[0]).toMatchObject({ status: 'no-renew', endsOn: '2026-12-26', monthlyCNY: 2500 });
    env.clock.set('2026-12-27');
    expect(L.subscriptionCostReport()).toMatchObject({ items: [], totals: { count: 0, monthlyCNY: 0, yearlyCNY: 0 } });
  });
  it('试用中的按转正价计，并标试用中', () => {
    const { L, add } = costLedger();
    add('网易云音乐', 1500, 'CNY', { trialEnd: '2026-12-20', trialAmount: 0 });
    expect(L.subscriptionCostReport().items[0]).toMatchObject({ monthlyCNY: 1500, yearlyCNY: 18000, trial: true });
  });
});

describe('订阅成本接口', () => {
  it('只算当前用户自己的订阅；未登录 401', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-subcost-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-06T02:00:00Z') });
    const client = () => {
      let cookie = '';
      const req = async (method: string, url: string, body?: unknown) => {
        const h: Record<string, string> = { origin: 'http://localhost', 'content-type': 'application/json' };
        if (cookie) h.cookie = cookie;
        const res = await app.request(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        return { status: res.status, data: (await res.json()) as any };
      };
      return { get: (u: string) => req('GET', u), post: (u: string, b: unknown = {}) => req('POST', u, b) };
    };
    try {
      const admin = client();
      await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' });
      const user = async (name: string) => {
        await admin.post('/api/admin/users', { username: name, password: `${name} password 123`, role: 'user' });
        const c = client();
        await c.post('/api/auth/login', { username: name, password: `${name} password 123` });
        return c;
      };
      const a = await user('alice');
      const b = await user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      expect((await a.post('/api/subscriptions', { name: '房租', amount: 350000, currency: 'CNY', accountId: acc.id, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } })).status).toBe(200);
      const ra = await a.get('/api/stats/subscriptions');
      expect(ra.status).toBe(200);
      expect(ra.data.totals).toEqual({ count: 1, monthlyCNY: 350000, yearlyCNY: 4200000 });
      expect(ra.data.items).toHaveLength(1);
      expect(ra.data.items[0]).toMatchObject({ name: '房租', monthlyCNY: 350000 });
      const rb = await b.get('/api/stats/subscriptions');
      expect(rb.status).toBe(200);
      expect(rb.data).toMatchObject({ items: [], totals: { count: 0, monthlyCNY: 0, yearlyCNY: 0 } });
      expect((await client().get('/api/stats/subscriptions')).status).toBe(401);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// 统计按来源筛选（12-07-flow-and-subscriptions 工单 07）：月度收支与分类占比可只看一个或几个来源，缺省为全部；订阅成本不受影响
function threeSourceLedger() {
  const env = createTestEnv('2026-12-06');
  const L = env.ledger;
  const src = (name: string, type: 'cash' | 'credit' | 'platform') => L.addAccount({ name, type, currency: 'CNY' }).data!.id;
  const cash = src('现金', 'cash');
  const card = src('招行信用卡', 'credit');
  const wechat = src('微信', 'platform');
  const id = (k: string) => L.categoryIdByKey(k)!;
  const add = (kind: 'expense' | 'income', amount: number, accountId: string, date: string, categoryId?: string) =>
    L.addTransaction({ kind, amount: toMinor(amount), accountId, date, merchantName: `商户${amount}`, ...(categoryId ? { categoryId } : {}) });
  add('expense', 100, cash, '2026-11-03', id('food'));
  add('expense', 200, card, '2026-11-04', id('transport-taxi'));
  add('expense', 40, card, '2026-12-02', id('food-coffee'));
  add('expense', 7, wechat, '2026-11-05', id('food-coffee'));
  add('income', 3000, card, '2026-11-10', id('income-salary'));
  add('expense', 50, cash, '2025-03-01', id('food'));
  return { env, L, id, cash, card, wechat };
}

describe('统计按来源筛选：服务层', () => {
  it('月度收支：只看一个来源时合计与每月只含该来源；几个来源时为它们之和；不传为全部', () => {
    const { L, cash, card, wechat } = threeSourceLedger();
    const one = L.monthlyTrend('12m', [card]);
    expect(one.totals).toMatchObject({ expense: toMinor(240), income: toMinor(3000) });
    expect(one.months.find((m) => m.month === '2026-11')).toMatchObject({ expense: toMinor(200), income: toMinor(3000) });
    const two = L.monthlyTrend('12m', [card, wechat]);
    expect(two.totals).toMatchObject({ expense: toMinor(247), income: toMinor(3000) });
    const all = L.monthlyTrend('12m');
    expect(all.totals).toMatchObject({ expense: toMinor(347), income: toMinor(3000) });
    expect(L.monthlyTrend('12m', []).totals).toEqual(all.totals);
    expect(L.monthlyTrend('12m', [cash]).totals).toMatchObject({ expense: toMinor(100), income: 0 });
  });
  it('月度收支：所选来源从没有交易时标记为空；可选年份仍按整个账本，不随来源变', () => {
    const { L } = threeSourceLedger();
    const none = L.addAccount({ name: '花呗', type: 'credit', currency: 'CNY' }).data!.id;
    const r = L.monthlyTrend('12m', [none]);
    expect(r.empty).toBe(true);
    expect(r.totals).toMatchObject({ expense: 0, income: 0 });
    expect(r.years).toEqual([2026, 2025]);
    expect(L.monthlyTrend('12m').empty).toBe(false);
  });
  it('月度收支：所选来源在这段范围内没有交易时也标记为空，换到有交易的年份就不空', () => {
    const { L } = threeSourceLedger();
    const old = L.addAccount({ name: '旧卡', type: 'debit', currency: 'CNY' }).data!.id;
    L.addTransaction({ kind: 'expense', amount: toMinor(30), accountId: old, date: '2025-02-01', merchantName: '旧店' });
    expect(L.monthlyTrend('12m', [old])).toMatchObject({ empty: true, totals: { expense: 0 } });
    expect(L.monthlyTrend(2025, [old])).toMatchObject({ empty: false, totals: { expense: toMinor(30) } });
    // 不选来源时仍只在整个账本没有交易时才为空
    expect(L.monthlyTrend(2024).empty).toBe(false);
  });
  it('月度收支：按来源筛选时月均从所选来源的首笔交易所在月份算起，不按整个账本', () => {
    const { L, card } = threeSourceLedger();
    // 信用卡首笔在 2026-11；整个账本首笔在 2025-03。近 12 个月里已结束的只有 11 月一个月算进月均
    expect(L.monthlyTrend('12m', [card]).totals).toMatchObject({ avgExpense: toMinor(200), fullMonths: 1 });
  });
  it('退款按它自己的来源计入：关联到别的来源上的原支出时，只冲减退款所在来源', () => {
    const { env, L, id, card, wechat } = threeSourceLedger();
    const orig = L.listTransactions({ accountIds: [card], kinds: ['expense'] }).find((x) => x.date === '2026-12-02')!;
    // 记一笔不能直接记退款（退款来自账单导入），这里先记一笔再改成关联原支出的退款
    const refund = L.addTransaction({ kind: 'expense', amount: toMinor(5), accountId: wechat, date: '2026-12-03', merchantName: '退款' }).data!.id;
    env.db.update(transactions).set({ kind: 'refund', refundOf: orig.id }).where(eq(transactions.id, refund)).run();
    expect(L.monthlyTrend('12m', [card]).totals.expense).toBe(toMinor(240));
    expect(L.monthlyTrend('12m', [wechat]).totals.expense).toBe(toMinor(2));
    // 退款归到原支出的分类（咖啡茶饮所在的餐饮），但算在微信上
    expect(L.categoryShare('2026-11-01', '2026-12-31', 'expense', [wechat]).categories.find((c) => c.id === id('food'))?.value).toBe(toMinor(2));
    expect(L.categoryShare('2026-11-01', '2026-12-31', 'expense', [card]).categories.find((c) => c.id === id('food'))?.value).toBe(toMinor(40));
  });
  it('分类占比：只算所选来源的交易；几个来源时合并；不传为全部', () => {
    const { L, id, card, wechat } = threeSourceLedger();
    const one = L.categoryShare('2026-11-01', '2026-12-31', 'expense', [card]);
    expect(one.total).toBe(toMinor(240));
    expect(one.categories.map((c) => [c.id, c.value])).toEqual([[id('transport'), toMinor(200)], [id('food'), toMinor(40)]]);
    const two = L.categoryShare('2026-11-01', '2026-12-31', 'expense', [card, wechat]);
    expect(two.total).toBe(toMinor(247));
    expect(two.categories.find((c) => c.id === id('food'))?.value).toBe(toMinor(47));
    expect(L.categoryShare('2026-11-01', '2026-12-31', 'expense').total).toBe(toMinor(347));
    expect(L.categoryShare('2026-11-01', '2026-12-31', 'income', [wechat])).toMatchObject({ total: 0, categories: [] });
  });
});

describe('统计按来源筛选：接口', () => {
  async function setup() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-src-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-06T02:00:00Z') });
    let cookie = '';
    const req = async (method: string, url: string, body?: unknown) => {
      const h: Record<string, string> = { origin: 'http://localhost', 'content-type': 'application/json' };
      if (cookie) h.cookie = cookie;
      const res = await app.request(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, data: (await res.json()) as any };
    };
    const get = (u: string) => req('GET', u);
    const post = (u: string, b: unknown = {}) => req('POST', u, b);
    await post('/api/setup', { username: 'admin', password: 'admin password 123' });
    const acc = async (name: string, type: string) => (await post('/api/accounts', { name, type, currency: 'CNY' })).data.data.id as string;
    const cash = await acc('现金', 'cash');
    const card = await acc('招行信用卡', 'credit');
    const wechat = await acc('微信', 'platform');
    for (const [amount, accountId, kind] of [[10000, cash, 'expense'], [20000, card, 'expense'], [700, wechat, 'expense'], [300000, card, 'income']] as const) {
      expect((await post('/api/transactions', { kind, amount, accountId, merchantName: `商户${amount}`, date: '2026-12-02' })).status).toBe(200);
    }
    await post('/api/subscriptions', { name: 'iCloud', amount: 2100, currency: 'CNY', cycle: { unit: 'month', every: 1 }, startDate: '2026-12-20', accountId: card, autoPost: false });
    return { dir, get, cash, card, wechat };
  }
  it('月度收支：单个来源、重复的 accountId 多个来源、不传为全部', async () => {
    const s = await setup();
    try {
      const one = await s.get(`/api/stats/trend?range=12m&accountId=${s.card}`);
      expect(one.status).toBe(200);
      expect(one.data.totals).toMatchObject({ expense: 20000, income: 300000 });
      const two = await s.get(`/api/stats/trend?range=12m&accountId=${s.card}&accountId=${s.wechat}`);
      expect(two.status).toBe(200);
      expect(two.data.totals).toMatchObject({ expense: 20700, income: 300000 });
      const all = await s.get('/api/stats/trend?range=12m');
      expect(all.status).toBe(200);
      expect(all.data.totals).toMatchObject({ expense: 30700, income: 300000 });
      expect((await s.get('/api/stats/trend?range=12m&accountId=')).data.totals).toMatchObject({ expense: 30700 });
      // 所选来源在这段范围内没有交易：标记为空
      const none = await s.get(`/api/stats/trend?range=2025&accountId=${s.card}`);
      expect(none.status).toBe(200);
      expect(none.data).toMatchObject({ empty: true, totals: { expense: 0 } });
      expect((await s.get('/api/stats/trend?range=2025')).data.empty).toBe(false);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
  it('分类占比：单个来源、多个来源、不传为全部', async () => {
    const s = await setup();
    try {
      const q = '/api/stats/categories?from=2026-12-01&to=2026-12-31';
      const one = await s.get(`${q}&accountId=${s.cash}`);
      expect(one.status).toBe(200);
      expect(one.data).toMatchObject({ kind: 'expense', total: 10000 });
      const two = await s.get(`${q}&accountId=${s.cash}&accountId=${s.wechat}`);
      expect(two.status).toBe(200);
      expect(two.data.total).toBe(10700);
      const all = await s.get(q);
      expect(all.status).toBe(200);
      expect(all.data.total).toBe(30700);
      const inc = await s.get(`${q}&kind=income&accountId=${s.cash}`);
      expect(inc.status).toBe(200);
      expect(inc.data).toMatchObject({ total: 0, categories: [] });
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
  it('订阅成本不受来源参数影响', async () => {
    const s = await setup();
    try {
      const plain = await s.get('/api/stats/subscriptions');
      expect(plain.status).toBe(200);
      expect(plain.data.totals).toMatchObject({ count: 1, monthlyCNY: 2100 });
      const filtered = await s.get(`/api/stats/subscriptions?accountId=${s.cash}`);
      expect(filtered.data.totals).toEqual(plain.data.totals);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});
