// 汇率历史与批量维护（工单 12-06-billing-p2-reports #10）：服务层用内存 SQLite，接口层用临时库。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { openDatabase } from '../server/db/index.ts';
import { createApp } from '../server/http/app.ts';
import { RuleError } from '../server/services/errors.ts';
import { createTestEnv } from './fixtures/env.ts';

function ruleOf(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    if (e instanceof RuleError) return e as RuleError & { rows?: { index: number; field: string; message: string }[] };
    throw e;
  }
  throw new Error('没有被拒绝');
}

/** 两个用户共用一个库：自动汇率全站共用，手动覆盖按账本 */
function twoLedgers() {
  const a = createTestEnv('2026-12-06');
  const b = createTestEnv('2026-12-06', { db: a.db, username: 'bob' });
  return { a, b, A: a.ledger, B: b.ledger };
}
const dayOf = (days: { date: string }[], date: string) => days.find((d) => d.date === date);

describe('汇率月视图', () => {
  it('给定币种与月份返回该月每天的汇率与来源：自动、手动、缺失；缺失的日子给出实际取用的替代日期', () => {
    const { a, A } = twoLedgers();
    a.setRate('USD', '2026-11-02', 7.1);
    a.setRate('USD', '2026-11-04', 7.2);
    A.setManualRate('2026-11-04', 'USD', 7.25);
    A.setManualRate('2026-11-05', 'USD', 7.3);
    const r = A.fxMonth('USD', '2026-11');
    expect(r.days).toHaveLength(30);
    expect(r.days[0].date).toBe('2026-11-01');
    expect(r.days.at(-1)!.date).toBe('2026-11-30');
    // 11-01：之前之后都没有手动，用之后最早一天的自动汇率
    expect(dayOf(r.days, '2026-11-01')).toMatchObject({ source: 'missing', rate: 7.1, rateDate: '2026-11-02' });
    expect(dayOf(r.days, '2026-11-02')).toMatchObject({ source: 'auto', rate: 7.1, rateDate: '2026-11-02', autoRate: 7.1 });
    expect(dayOf(r.days, '2026-11-03')).toMatchObject({ source: 'missing', rate: 7.1, rateDate: '2026-11-02' });
    // 同一天手动覆盖优先，同时给出被覆盖的自动汇率
    expect(dayOf(r.days, '2026-11-04')).toMatchObject({ source: 'manual', rate: 7.25, rateDate: '2026-11-04', autoRate: 7.2 });
    expect(dayOf(r.days, '2026-11-05')).toMatchObject({ source: 'manual', rate: 7.3, autoRate: null });
    expect(dayOf(r.days, '2026-11-06')).toMatchObject({ source: 'missing', rate: 7.3, rateDate: '2026-11-05' });
  });
  it('一个汇率都没有的币种每天都是缺失、汇率为空；二月按实际天数', () => {
    const { A } = twoLedgers();
    const r = A.fxMonth('JPY', '2028-02');
    expect(r.days).toHaveLength(29);
    expect(r.days.every((d) => d.source === 'missing' && d.rate === null && d.rateDate === null)).toBe(true);
  });
  it('手动覆盖只出现在自己的账本里，自动汇率两个账本都看得到', () => {
    const { a, A, B } = twoLedgers();
    a.setRate('USD', '2026-11-02', 7.1);
    A.setManualRate('2026-11-03', 'USD', 7.4);
    const b = B.fxMonth('USD', '2026-11');
    expect(dayOf(b.days, '2026-11-02')).toMatchObject({ source: 'auto', rate: 7.1 });
    expect(dayOf(b.days, '2026-11-03')).toMatchObject({ source: 'missing', rate: 7.1 });
  });
  it('币种只允许 USD 与 JPY，月份格式不对被拒绝', () => {
    const { A } = twoLedgers();
    expect(ruleOf(() => A.fxMonth('CNY' as 'USD', '2026-11')).field).toBe('currency');
    expect(ruleOf(() => A.fxMonth('EUR' as 'USD', '2026-11')).field).toBe('currency');
    expect(ruleOf(() => A.fxMonth('USD', '2026-13')).field).toBe('month');
    expect(ruleOf(() => A.fxMonth('USD', '2026-1')).field).toBe('month');
  });
});

describe('批量写入手动汇率', () => {
  it('日期范围 + 单一汇率：范围内每天都写成手动覆盖，返回写入天数', () => {
    const { A } = twoLedgers();
    const r = A.setManualRates('USD', { from: '2026-11-28', to: '2026-12-02', rate: 7.05 });
    expect(r).toMatchObject({ ok: true, data: { count: 5 } });
    const nov = A.fxMonth('USD', '2026-11').days.filter((d) => d.source === 'manual').map((d) => d.date);
    const dec = A.fxMonth('USD', '2026-12').days.filter((d) => d.source === 'manual').map((d) => d.date);
    expect([...nov, ...dec]).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(A.convertToCNY(100, 'USD', '2026-11-30')).toMatchObject({ value: 705, rateDate: '2026-11-30' });
  });
  it('日期 → 汇率列表：逐条写入，已有的手动覆盖被更新', () => {
    const { A } = twoLedgers();
    A.setManualRate('2026-11-03', 'JPY', 0.05);
    const r = A.setManualRates('JPY', { items: [{ date: '2026-11-03', rate: 0.048 }, { date: '2026-11-04', rate: 0.0482 }] });
    expect(r).toMatchObject({ ok: true, data: { count: 2 } });
    const days = A.fxMonth('JPY', '2026-11').days;
    expect(dayOf(days, '2026-11-03')).toMatchObject({ source: 'manual', rate: 0.048 });
    expect(dayOf(days, '2026-11-04')).toMatchObject({ source: 'manual', rate: 0.0482 });
  });
  it('列表里任一条无效则整批拒绝，返回逐行错误（行号、字段、原因），一条也不写', () => {
    const { A } = twoLedgers();
    const e = ruleOf(() => A.setManualRates('USD', { items: [
      { date: '2026-11-01', rate: 7.1 },
      { date: '2026-02-30', rate: 7.1 },
      { date: '2026-11-03', rate: 0 },
      { date: '2026-11-04', rate: -1 },
      { date: '2026-11-05', rate: '7.2' },
      { date: '2026-11-01', rate: 7.3 },
    ] }));
    expect(e.status).toBe(422);
    expect(e.field).toBe('items');
    expect(e.rows).toEqual([
      { index: 1, field: 'date', message: expect.any(String) },
      { index: 2, field: 'rate', message: expect.any(String) },
      { index: 3, field: 'rate', message: expect.any(String) },
      { index: 4, field: 'rate', message: expect.any(String) },
      { index: 5, field: 'date', message: expect.any(String) },
    ]);
    expect(A.fxMonth('USD', '2026-11').days.some((d) => d.source === 'manual')).toBe(false);
  });
  it('币种只允许 USD 与 JPY', () => {
    const { A } = twoLedgers();
    expect(ruleOf(() => A.setManualRates('CNY' as 'USD', { items: [{ date: '2026-11-01', rate: 1 }] })).field).toBe('currency');
    expect(ruleOf(() => A.setManualRates('EUR' as 'USD', { from: '2026-11-01', to: '2026-11-01', rate: 7 })).field).toBe('currency');
  });
  it('单次上限 366 条：367 条的列表或 367 天的范围被拒绝；正好 366 条可以', () => {
    const { A } = twoLedgers();
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), rate: 7 }));
    expect(ruleOf(() => A.setManualRates('USD', { items: items(367) })).field).toBe('items');
    expect(ruleOf(() => A.setManualRates('USD', { from: '2025-01-01', to: '2026-01-02', rate: 7 })).field).toBe('to');
    expect(A.setManualRates('USD', { from: '2024-01-01', to: '2024-12-31', rate: 7 })).toMatchObject({ ok: true, data: { count: 366 } });
    expect(A.setManualRates('USD', { items: items(366) })).toMatchObject({ ok: true, data: { count: 366 } });
  });
  it('范围：日期不合法、开始晚于结束、汇率不为正都被拒绝并指向字段；空列表被拒绝', () => {
    const { A } = twoLedgers();
    expect(ruleOf(() => A.setManualRates('USD', { from: '2026-11-31', to: '2026-12-01', rate: 7 })).field).toBe('from');
    expect(ruleOf(() => A.setManualRates('USD', { from: '2026-12-02', to: '2026-12-01', rate: 7 })).field).toBe('to');
    expect(ruleOf(() => A.setManualRates('USD', { from: '2026-12-01', to: '2026-12-02', rate: 0 })).field).toBe('rate');
    expect(ruleOf(() => A.setManualRates('USD', { items: [] })).field).toBe('items');
    expect(A.fxMonth('USD', '2026-12').days.some((d) => d.source === 'manual')).toBe(false);
  });
});

describe('批量删除手动覆盖', () => {
  it('删除勾选的日期后恢复使用自动汇率，没勾选的保留，返回删除条数', () => {
    const { a, A } = twoLedgers();
    a.setRate('USD', '2026-11-02', 7.1);
    A.setManualRates('USD', { from: '2026-11-02', to: '2026-11-04', rate: 7.5 });
    const r = A.deleteManualRates('USD', ['2026-11-02', '2026-11-03']);
    expect(r).toMatchObject({ ok: true, data: { count: 2 } });
    const days = A.fxMonth('USD', '2026-11').days;
    expect(dayOf(days, '2026-11-02')).toMatchObject({ source: 'auto', rate: 7.1 });
    expect(dayOf(days, '2026-11-03')).toMatchObject({ source: 'missing', rate: 7.1, rateDate: '2026-11-02' });
    expect(dayOf(days, '2026-11-04')).toMatchObject({ source: 'manual', rate: 7.5 });
  });
  it('只删自己账本、所选币种的手动覆盖', () => {
    const { A, B } = twoLedgers();
    A.setManualRates('USD', { from: '2026-11-02', to: '2026-11-02', rate: 7.5 });
    A.setManualRates('JPY', { from: '2026-11-02', to: '2026-11-02', rate: 0.05 });
    expect(B.deleteManualRates('USD', ['2026-11-02'])).toMatchObject({ data: { count: 0 } });
    expect(A.deleteManualRates('USD', ['2026-11-02'])).toMatchObject({ data: { count: 1 } });
    expect(dayOf(A.fxMonth('JPY', '2026-11').days, '2026-11-02')).toMatchObject({ source: 'manual', rate: 0.05 });
  });
  it('日期不合法、空列表、超过 366 条、币种不对被拒绝，什么都不删', () => {
    const { A } = twoLedgers();
    A.setManualRates('USD', { from: '2026-11-02', to: '2026-11-02', rate: 7.5 });
    expect(ruleOf(() => A.deleteManualRates('USD', ['2026-11-02', 'x'])).field).toBe('dates');
    expect(ruleOf(() => A.deleteManualRates('USD', [])).field).toBe('dates');
    expect(ruleOf(() => A.deleteManualRates('USD', Array.from({ length: 367 }, () => '2026-11-02'))).field).toBe('dates');
    expect(ruleOf(() => A.deleteManualRates('CNY' as 'USD', ['2026-11-02'])).field).toBe('currency');
    expect(dayOf(A.fxMonth('USD', '2026-11').days, '2026-11-02')).toMatchObject({ source: 'manual' });
  });
});

describe('批量改汇率后统计与总览立即用新汇率', () => {
  function usdLedger() {
    const env = createTestEnv('2026-12-06');
    const L = env.ledger;
    env.setRate('USD', '2026-11-01', 7);
    const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD', openingBalance: toMinor(1000), openingDate: '2025-01-01' }).data!.id;
    L.addTransaction({ kind: 'expense', amount: toMinor(10), accountId: usd, date: '2026-11-10', merchantName: '某商户', categoryId: L.categoryIdByKey('food') });
    return { env, L };
  }
  const novExpense = (L: ReturnType<typeof usdLedger>['L']) => L.monthlyTrend('12m').months.find((m) => m.month === '2026-11')!.expense;
  it('范围写入后月度趋势、本月汇总、分类占比按新汇率折算；删除后按替代规则回到自动汇率', () => {
    const { L } = usdLedger();
    expect(novExpense(L)).toBe(toMinor(70));
    L.setManualRates('USD', { from: '2026-11-01', to: '2026-11-30', rate: 7.5 });
    expect(novExpense(L)).toBe(toMinor(75));
    expect(L.monthSummary('2026-11').expense).toBe(toMinor(75));
    expect(L.categoryShare('2026-11-01', '2026-11-30', 'expense').total).toBe(toMinor(75));
    // 替代规则不变：只删 11-10 后当天没有汇率，取之前最近一天，即 11-09 的手动汇率（比 11-01 的自动汇率近）
    L.deleteManualRates('USD', ['2026-11-10']);
    expect(novExpense(L)).toBe(toMinor(75));
    L.deleteManualRates('USD', L.fxMonth('USD', '2026-11').days.filter((d) => d.source === 'manual').map((d) => d.date));
    expect(novExpense(L)).toBe(toMinor(70));
    expect(L.monthSummary('2026-11').expense).toBe(toMinor(70));
  });
  it('列表写入后交易的人民币折算跟着变', () => {
    const { L } = usdLedger();
    L.setManualRates('USD', { items: [{ date: '2026-11-10', rate: 6.9 }] });
    expect(novExpense(L)).toBe(toMinor(69));
    expect(L.monthSummary('2026-11').expense).toBe(toMinor(69));
  });
});

describe('批量改汇率后订阅成本立即用新汇率', () => {
  it('外币订阅按最新汇率折算：批量写入今天的手动汇率后用它，删除后回到自动汇率', () => {
    const env = createTestEnv('2026-12-06');
    const L = env.ledger;
    env.setRate('USD', '2026-12-05', 7.2);
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0, openingDate: '2025-01-01' }).data!.id;
    L.addSubscription({ name: 'ChatGPT Plus', amount: 2000, currency: 'USD', accountId: acc, startDate: '2026-11-20', cycle: { unit: 'month', every: 1 } });
    const gpt = () => L.subscriptionCostReport().items.find((x) => x.name === 'ChatGPT Plus')!;
    expect(gpt()).toMatchObject({ monthlyCNY: 14400, fxDate: '2026-12-05' });
    L.setManualRates('USD', { from: '2026-12-01', to: '2026-12-06', rate: 7.5 });
    expect(gpt()).toMatchObject({ monthlyCNY: 15000, yearlyCNY: 180000, fxDate: '2026-12-06' });
    expect(L.subscriptionCostReport().totals.monthlyCNY).toBe(15000);
    L.deleteManualRates('USD', ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(gpt()).toMatchObject({ monthlyCNY: 14400, fxDate: '2026-12-05' });
  });
});

describe('以后月份的手动汇率', () => {
  it('月视图给出该币种最晚一条手动汇率的日期，界面据此能翻到以后的月份；以后月份里填过的日子是手动', () => {
    const { A } = twoLedgers();
    expect(A.fxMonth('USD', '2026-12').lastManual).toBeNull();
    A.setManualRates('USD', { from: '2027-02-10', to: '2027-02-11', rate: 7.4 });
    A.setManualRates('JPY', { from: '2027-05-01', to: '2027-05-01', rate: 0.05 });
    expect(A.fxMonth('USD', '2026-12').lastManual).toBe('2027-02-11');
    const feb = A.fxMonth('USD', '2027-02').days;
    expect(dayOf(feb, '2027-02-10')).toMatchObject({ source: 'manual', rate: 7.4 });
    A.deleteManualRates('USD', ['2027-02-10', '2027-02-11']);
    expect(A.fxMonth('USD', '2026-12').lastManual).toBeNull();
  });
});

describe('批量写入的汇率随导出恢复', () => {
  it('批量写入、删除一部分后导出，恢复到空账号月视图一致', () => {
    const { A } = twoLedgers();
    A.setManualRates('USD', { from: '2026-11-01', to: '2026-11-05', rate: 7.2 });
    A.deleteManualRates('USD', ['2026-11-03']);
    const target = createTestEnv('2026-12-06', { username: 'carol' }).ledger;
    expect(target.restoreAll(A.exportAll()).ok).toBe(true);
    const manual = (L: typeof A) => L.fxMonth('USD', '2026-11').days.filter((d) => d.source === 'manual').map((d) => [d.date, d.rate]);
    expect(manual(target)).toEqual(manual(A));
    expect(manual(target)).toHaveLength(4);
  });
});

describe('汇率批量接口', () => {
  async function withApp(fn: (u: (name: string) => Promise<(method: string, url: string, body?: unknown) => Promise<{ status: number; data: any }>>) => Promise<void>) {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-fx-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-05T02:00:00Z') });
    const client = () => {
      let cookie = '';
      return async (method: string, url: string, body?: unknown) => {
        const h: Record<string, string> = { origin: 'http://localhost', 'content-type': 'application/json' };
        if (cookie) h.cookie = cookie;
        const res = await app.request(url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        return { status: res.status, data: (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text() };
      };
    };
    const admin = client();
    await admin('POST', '/api/setup', { username: 'admin', password: 'admin password 123' });
    const user = async (name: string) => {
      await admin('POST', '/api/admin/users', { username: name, password: `${name} password 123`, role: 'user' });
      const c = client();
      expect((await c('POST', '/api/auth/login', { username: name, password: `${name} password 123` })).status).toBe(200);
      return c;
    };
    try {
      await fn(user);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  it('A 批量写入的手动汇率 B 的月视图看不到，B 批量删除也删不掉', async () => {
    await withApp(async (user) => {
      const a = await user('alice');
      const b = await user('bob');
      expect((await a('POST', '/api/fx/batch', { currency: 'USD', from: '2026-11-01', to: '2026-11-03', rate: 7.3 })).status).toBe(200);
      const am = await a('GET', '/api/fx/month?currency=USD&month=2026-11');
      expect(am.status).toBe(200);
      expect(am.data.days.filter((d: { source: string }) => d.source === 'manual')).toHaveLength(3);
      const bm = await b('GET', '/api/fx/month?currency=USD&month=2026-11');
      expect(bm.status).toBe(200);
      expect(bm.data.days.filter((d: { source: string }) => d.source === 'manual')).toHaveLength(0);
      expect((await b('POST', '/api/fx/batch-delete', { currency: 'USD', dates: ['2026-11-01'] })).data).toMatchObject({ data: { count: 0 } });
      expect((await a('POST', '/api/fx/batch-delete', { currency: 'USD', dates: ['2026-11-01', '2026-11-02'] })).data).toMatchObject({ ok: true, data: { count: 2 } });
      const after = await a('GET', '/api/fx/month?currency=USD&month=2026-11');
      expect(after.data.days.filter((d: { source: string }) => d.source === 'manual').map((d: { date: string }) => d.date)).toEqual(['2026-11-03']);
    });
  });
  it('列表里有无效行时整批 422，带逐行错误', async () => {
    await withApp(async (user) => {
      const a = await user('alice');
      const r = await a('POST', '/api/fx/batch', { currency: 'JPY', items: [{ date: '2026-11-01', rate: 0.05 }, { date: '2026-11-31', rate: 0.05 }, { date: '2026-11-02', rate: 0 }] });
      expect(r.status).toBe(422);
      expect(r.data.error).toMatchObject({ field: 'items', rows: [{ index: 1, field: 'date' }, { index: 2, field: 'rate' }] });
      const m = await a('GET', '/api/fx/month?currency=JPY&month=2026-11');
      expect(m.data.days.filter((d: { source: string }) => d.source === 'manual')).toHaveLength(0);
    });
  });
  it('月视图的币种或月份不对返回 422 与字段名', async () => {
    await withApp(async (user) => {
      const a = await user('alice');
      const r = await a('GET', '/api/fx/month?currency=EUR&month=2026-11');
      expect(r.status).toBe(422);
      expect(r.data.error.field).toBe('currency');
      expect((await a('GET', '/api/fx/month?currency=USD&month=abc')).data.error.field).toBe('month');
    });
  });
});
