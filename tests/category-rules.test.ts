// 「商户 → 分类」规则（工单 12-06-billing-p2-reports #09）：列表、新建、改分类、删除，学习不覆盖手动规则。服务层用内存 SQLite，接口层用临时库。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { openDatabase } from '../server/db/index.ts';
import { createApp } from '../server/http/app.ts';
import { RuleError } from '../server/services/errors.ts';
import type { StandardRow } from '../server/domain/types.ts';
import { createTestEnv } from './fixtures/env.ts';

let seq = 0;
function row(counterparty: string, direction: '支出' | '收入' = '支出'): StandardRow {
  seq += 1;
  return { line: seq, time: '2026-12-04 10:00:00', direction, goods: '', payMethod: '余额', status: '交易成功', platformTxId: `CR${seq}`, merchantOrderId: `CM${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, amount: 1000, counterparty };
}

function setup() {
  const env = createTestEnv('2026-12-05');
  const L = env.ledger;
  const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
  const cat = (k: string) => L.categoryIdByKey(k)!;
  // 用这个商户名提交一条 AI 草稿，返回草稿自动填的分类
  const draftCategory = (merchantName: string) => {
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date: env.clock.today(), amount: toMinor(5), accountId: card, merchantName }).data!;
    return (L.listDrafts().find((x) => x.id === d.id)!.payload as { categoryId: string | null }).categoryId;
  };
  // 确认一条该商户的 AI 草稿并选分类（选的与草稿自动填的不同时才会学习）
  const confirmWith = (merchantName: string, categoryId: string, date = env.clock.today()) => {
    const prev = env.clock.today();
    env.clock.set(date);
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date, amount: toMinor(5), accountId: card, merchantName }).data!;
    const res = L.confirmDraft(d.id, { categoryId });
    env.clock.set(prev);
    return res;
  };
  const ruleOf = (merchantName: string) => L.listRules().find((r) => r.merchantName === merchantName);
  // 先断言规则存在，空壳时失败落在这条断言上
  const mustRule = (merchantName: string) => {
    const r = ruleOf(merchantName);
    expect(r, `「${merchantName}」应有规则`).toBeDefined();
    return r!;
  };
  const rejection = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError) return { status: e.status, message: e.message, field: e.field };
      throw e;
    }
    return null;
  };
  return { env, L, card, cat, draftCategory, confirmWith, ruleOf, mustRule, rejection };
}

describe('规则列表', () => {
  it('每条规则给出商户、分类、来源与日期；学到的规则来源为 learned，日期为学到那天', () => {
    const { L, cat, confirmWith, ruleOf } = setup();
    L.addMerchant({ name: '瑞幸咖啡' });
    expect(confirmWith('瑞幸咖啡', cat('food-coffee'), '2026-11-28').ok).toBe(true);
    expect(L.listRules()).toHaveLength(1);
    expect(ruleOf('瑞幸咖啡')).toMatchObject({ categoryId: cat('food-coffee'), categoryLabel: '餐饮 / 咖啡茶饮', source: 'learned', learnedOn: '2026-11-28' });
  });
  it('没有规则时列表为空', () => {
    const { L } = setup();
    expect(L.listRules()).toEqual([]);
  });
});

describe('新建规则', () => {
  it('为没有规则的商户新建：来源为手动、日期为今天，之后的草稿按它填分类', () => {
    const { L, cat, draftCategory, ruleOf } = setup();
    const id = L.addMerchant({ name: '滴滴出行' }).id;
    const res = L.addRule({ merchantId: id, categoryId: cat('transport-taxi') });
    expect(res.ok).toBe(true);
    expect(ruleOf('滴滴出行')).toMatchObject({ merchantId: id, categoryId: cat('transport-taxi'), source: 'manual', learnedOn: '2026-12-05' });
    expect(draftCategory('滴滴出行')).toBe(cat('transport-taxi'));
  });
  it('商户已有规则时拒绝，提示去修改那条规则，原规则不变', () => {
    const { L, cat, confirmWith, ruleOf, rejection } = setup();
    const id = L.addMerchant({ name: '瑞幸咖啡' }).id;
    confirmWith('瑞幸咖啡', cat('food-coffee'), '2026-11-28');
    const r = rejection(() => L.addRule({ merchantId: id, categoryId: cat('food-dining') }));
    expect(r).toMatchObject({ status: 422, field: 'merchantId' });
    expect(r?.message).toContain('瑞幸咖啡');
    expect(r?.message).toContain('修改');
    expect(ruleOf('瑞幸咖啡')).toMatchObject({ categoryId: cat('food-coffee'), source: 'learned', learnedOn: '2026-11-28' });
  });
  it('没选商户或分类时拒绝并指出字段；商户或分类不存在时 404', () => {
    const { L, cat, rejection } = setup();
    const id = L.addMerchant({ name: '京东' }).id;
    expect(rejection(() => L.addRule({ merchantId: '', categoryId: cat('food-dining') }))).toMatchObject({ status: 422, field: 'merchantId' });
    expect(rejection(() => L.addRule({ merchantId: id, categoryId: '' }))).toMatchObject({ status: 422, field: 'categoryId' });
    expect(rejection(() => L.addRule({ merchantId: 'nope', categoryId: cat('food-dining') }))).toMatchObject({ status: 404 });
    expect(rejection(() => L.addRule({ merchantId: id, categoryId: 'nope' }))).toMatchObject({ status: 404 });
    expect(L.listRules()).toEqual([]);
  });
});

describe('修改与删除规则', () => {
  it('改分类后来源变为手动、日期为今天；已入账交易的分类不变，之后的草稿与记一笔按新分类填', () => {
    const { L, card, cat, confirmWith, draftCategory, ruleOf, mustRule } = setup();
    L.addMerchant({ name: '美团外卖' });
    confirmWith('美团外卖', cat('food-delivery'), '2026-11-30');
    const posted = L.listTransactions({}).find((x) => x.merchantName === '美团外卖')!;
    const rule = mustRule('美团外卖');
    expect(L.updateRule(rule.id, cat('food-dining')).ok).toBe(true);
    expect(ruleOf('美团外卖')).toMatchObject({ id: rule.id, categoryId: cat('food-dining'), source: 'manual', learnedOn: '2026-12-05' });
    const again = L.listTransactions({}).find((x) => x.id === posted.id)!;
    expect(again).toMatchObject({ categoryId: cat('food-delivery'), version: posted.version });
    expect(draftCategory('美团外卖')).toBe(cat('food-dining'));
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(30), accountId: card, date: '2026-12-05', merchantName: '美团外卖' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBe(cat('food-dining'));
  });
  it('删除后已入账交易的分类不变；同时清空商户默认分类，导入草稿与记一笔都不再自动填分类（prd 用户故事 57，2026-12-07 改口径）', () => {
    const { L, card, cat, confirmWith, draftCategory, mustRule } = setup();
    L.addMerchant({ name: '面包房', categoryId: cat('food-dining') });
    L.addMerchant({ name: '京东' });
    L.addMerchant({ name: '盒马', categoryId: cat('food-grocery') });
    confirmWith('面包房', cat('food-grocery'));
    confirmWith('京东', cat('shopping-online'));
    const posted = L.listTransactions({}).find((x) => x.merchantName === '面包房')!;
    expect(L.deleteRule(mustRule('面包房').id).ok).toBe(true);
    expect(L.deleteRule(mustRule('京东').id).ok).toBe(true);
    expect(L.listRules()).toEqual([]);
    expect(L.listTransactions({}).find((x) => x.id === posted.id)!.categoryId).toBe(cat('food-grocery'));
    expect(draftCategory('面包房')).toBeNull();
    expect(draftCategory('京东')).toBeNull();
    // 导入草稿
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row('面包房')] });
    const imported = L.listDrafts().find((x) => !before.has(x.id));
    expect(imported, '应生成一条草稿').toBeDefined();
    expect((imported!.payload as { categoryId: string | null }).categoryId).toBeNull();
    // 记一笔
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(12), accountId: card, date: '2026-12-05', merchantName: '面包房' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBeNull();
    // 商户列表的默认分类为空；没有规则的商户默认分类不受影响
    const merchant = (name: string) => L.listMerchants().find((m) => m.name === name);
    expect(merchant('面包房')).toMatchObject({ categoryId: null, autoCategoryId: null, autoCategoryLabel: null });
    expect(merchant('盒马')).toMatchObject({ categoryId: cat('food-grocery') });
  });
  it('删除后再次确认时改了分类，又会学到规则', () => {
    const { L, cat, confirmWith, ruleOf, mustRule } = setup();
    L.addMerchant({ name: '京东' });
    confirmWith('京东', cat('shopping-online'));
    L.deleteRule(mustRule('京东').id);
    expect(confirmWith('京东', cat('food-grocery'), '2026-12-06').message).toContain('并记住「京东」');
    expect(ruleOf('京东')).toMatchObject({ categoryId: cat('food-grocery'), source: 'learned', learnedOn: '2026-12-06' });
  });
  it('改或删不存在的规则 404；分类为空时拒绝并指出字段', () => {
    const { L, cat, confirmWith, mustRule, rejection } = setup();
    L.addMerchant({ name: '京东' });
    confirmWith('京东', cat('shopping-online'));
    expect(rejection(() => L.updateRule('nope', cat('food-dining')))).toMatchObject({ status: 404 });
    expect(rejection(() => L.deleteRule('nope'))).toMatchObject({ status: 404 });
    expect(rejection(() => L.updateRule(mustRule('京东').id, ''))).toMatchObject({ status: 422, field: 'categoryId' });
    expect(rejection(() => L.updateRule(mustRule('京东').id, 'nope'))).toMatchObject({ status: 404 });
  });
  it('只作用于自己的账本：别的账本看不到、改不了、删不了这里的规则，也不能给这里的商户建规则', () => {
    const { env, L, cat, confirmWith, ruleOf, mustRule, rejection } = setup();
    const id = L.addMerchant({ name: '京东' }).id;
    confirmWith('京东', cat('shopping-online'));
    const other = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    const rule = mustRule('京东');
    expect(other.listRules()).toEqual([]);
    expect(rejection(() => other.updateRule(rule.id, other.categoryIdByKey('food-dining')!))).toMatchObject({ status: 404 });
    expect(rejection(() => other.deleteRule(rule.id))).toMatchObject({ status: 404 });
    expect(rejection(() => other.addRule({ merchantId: id, categoryId: other.categoryIdByKey('food-dining')! }))).toMatchObject({ status: 404 });
    // 也不能把规则指向别的账本的分类
    expect(rejection(() => L.updateRule(rule.id, other.categoryIdByKey('food-dining')!))).toMatchObject({ status: 404 });
    expect(ruleOf('京东')).toMatchObject({ categoryId: cat('shopping-online'), source: 'learned' });
  });
  it('往返：新建、改、删后导出的备份能在空账号恢复，规则与导出前一致', () => {
    const { env, L, cat, confirmWith, mustRule } = setup();
    const a = L.addMerchant({ name: '滴滴出行' }).id;
    L.addMerchant({ name: '京东' });
    L.addMerchant({ name: '美团外卖' });
    L.addRule({ merchantId: a, categoryId: cat('transport-taxi') });
    confirmWith('京东', cat('shopping-online'));
    confirmWith('美团外卖', cat('food-delivery'));
    L.updateRule(mustRule('京东').id, cat('food-grocery'));
    L.deleteRule(mustRule('美团外卖').id);
    const target = createTestEnv('2026-12-05', { db: env.db, username: 'carol' }).ledger;
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    const view = (X: typeof L) => X.listRules().map((r) => [r.merchantName, r.categoryLabel, r.source, r.learnedOn]).sort();
    expect(view(target)).toEqual([['京东', '餐饮 / 买菜', 'manual', '2026-12-05'], ['滴滴出行', '交通 / 打车', 'manual', '2026-12-05']]);
  });
});

describe('学习不覆盖手动规则（P1 行为变化：原来确认时改了分类会无条件覆盖）', () => {
  it('来源为手动的规则：确认草稿时改了分类，交易用所选分类，规则不变，提示里不说「记住」', () => {
    const { L, cat, confirmWith, ruleOf } = setup();
    const id = L.addMerchant({ name: '滴滴出行' }).id;
    L.addRule({ merchantId: id, categoryId: cat('transport-taxi') });
    const res = confirmWith('滴滴出行', cat('food-dining'), '2026-12-06');
    expect(res.ok).toBe(true);
    expect(res.message).not.toContain('记住');
    expect(ruleOf('滴滴出行')).toMatchObject({ categoryId: cat('transport-taxi'), source: 'manual', learnedOn: '2026-12-05' });
    expect(L.listTransactions({}).find((x) => x.merchantName === '滴滴出行')!.categoryId).toBe(cat('food-dining'));
  });
  it('改成手动的规则同样不被学习覆盖', () => {
    const { L, cat, confirmWith, ruleOf, mustRule } = setup();
    L.addMerchant({ name: '京东' });
    confirmWith('京东', cat('shopping-online'), '2026-12-01');
    L.updateRule(mustRule('京东').id, cat('food-grocery'));
    confirmWith('京东', cat('food-dining'), '2026-12-06');
    expect(ruleOf('京东')).toMatchObject({ categoryId: cat('food-grocery'), source: 'manual', learnedOn: '2026-12-05' });
  });
  it('来源为学到的规则照常被更新：分类与日期换成这次的', () => {
    const { L, cat, confirmWith, ruleOf } = setup();
    L.addMerchant({ name: '京东' });
    confirmWith('京东', cat('shopping-online'), '2026-12-01');
    const res = confirmWith('京东', cat('food-grocery'), '2026-12-06');
    expect(res.message).toContain('并记住「京东」以后归为「餐饮 / 买菜」');
    expect(ruleOf('京东')).toMatchObject({ categoryId: cat('food-grocery'), source: 'learned', learnedOn: '2026-12-06' });
  });
});

describe('自动填分类按交易类型匹配（用户 2026-12-06 决定）', () => {
  // 导入一行账单，返回它生成的草稿
  const importDraft = (L: ReturnType<typeof setup>['L'], counterparty: string, direction: '支出' | '收入' = '支出') => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty, direction)] });
    const d = L.listDrafts().find((x) => !before.has(x.id));
    expect(d, '应生成一条草稿').toBeDefined();
    return d!.payload as { kind: string; merchantId: string | null; categoryId: string | null };
  };
  it('规则配了收入分类：导入这个商户的支出账单，草稿不填这个分类', () => {
    const { L, cat } = setup();
    const id = L.addMerchant({ name: '闲鱼' }).id;
    L.addRule({ merchantId: id, categoryId: cat('income-other') });
    const p = importDraft(L, '闲鱼');
    expect(p).toMatchObject({ kind: 'expense', merchantId: id });
    expect(p.categoryId).toBeNull();
  });
  it('规则配了收入分类：手动记一笔支出时同样不填', () => {
    const { L, card, cat } = setup();
    const id = L.addMerchant({ name: '闲鱼' }).id;
    L.addRule({ merchantId: id, categoryId: cat('income-other') });
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(30), accountId: card, date: '2026-12-05', merchantName: '闲鱼' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBeNull();
  });
  it('规则配了收入分类：收入交易照常填这个分类（记一笔与导入草稿）', () => {
    const { L, card, cat } = setup();
    const id = L.addMerchant({ name: '闲鱼' }).id;
    L.addRule({ merchantId: id, categoryId: cat('income-other') });
    const tx = L.addTransaction({ kind: 'income', amount: toMinor(30), accountId: card, date: '2026-12-05', merchantName: '闲鱼' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBe(cat('income-other'));
    expect(importDraft(L, '闲鱼', '收入')).toMatchObject({ kind: 'income', categoryId: cat('income-other') });
  });
  it('规则的收支类型对不上时，改用类型对得上的商户默认分类', () => {
    const { L, card, cat } = setup();
    const id = L.addMerchant({ name: '闲鱼', categoryId: cat('shopping-online') }).id;
    L.addRule({ merchantId: id, categoryId: cat('income-other') });
    expect(importDraft(L, '闲鱼').categoryId).toBe(cat('shopping-online'));
    const tx = L.addTransaction({ kind: 'income', amount: toMinor(30), accountId: card, date: '2026-12-05', merchantName: '闲鱼' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBe(cat('income-other'));
  });
  it('商户默认分类是支出分类、没有规则：收入交易不填', () => {
    const { L, card, cat } = setup();
    L.addMerchant({ name: '闲鱼', categoryId: cat('shopping-online') });
    const tx = L.addTransaction({ kind: 'income', amount: toMinor(30), accountId: card, date: '2026-12-05', merchantName: '闲鱼' }).data!;
    expect(L.listTransactions({}).find((x) => x.id === tx.id)!.categoryId).toBeNull();
  });
});

describe('与撤销合并的交互', () => {
  it('改指保留商户的规则在合并后被改了分类：撤销时改过的规则留在保留商户（手动），被并入商户恢复原规则', () => {
    const { L, cat, confirmWith, ruleOf, mustRule } = setup();
    const keep = L.addMerchant({ name: '瑞幸咖啡' }).id;
    L.addMerchant({ name: 'luckin' });
    confirmWith('luckin', cat('food-grocery'), '2026-12-01');
    const gone = mustRule('luckin').merchantId;
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    L.updateRule(mustRule('瑞幸咖啡').id, cat('food-coffee'));
    expect(L.undoMerge(id).ok).toBe(true);
    expect(ruleOf('瑞幸咖啡')).toMatchObject({ categoryId: cat('food-coffee'), source: 'manual', learnedOn: '2026-12-05' });
    expect(ruleOf('luckin')).toMatchObject({ categoryId: cat('food-grocery'), source: 'learned', learnedOn: '2026-12-01' });
  });
  it('改指保留商户的规则在合并后被删了：撤销时被并入商户恢复原规则，保留商户没有规则', () => {
    const { L, cat, confirmWith, ruleOf, mustRule } = setup();
    const keep = L.addMerchant({ name: '瑞幸咖啡' }).id;
    L.addMerchant({ name: 'luckin' });
    confirmWith('luckin', cat('food-grocery'), '2026-12-01');
    const gone = mustRule('luckin').merchantId;
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    L.deleteRule(mustRule('瑞幸咖啡').id);
    expect(L.undoMerge(id).ok).toBe(true);
    expect(ruleOf('瑞幸咖啡')).toBeUndefined();
    expect(ruleOf('luckin')).toMatchObject({ categoryId: cat('food-grocery'), source: 'learned', learnedOn: '2026-12-01' });
  });
});

describe('规则接口：只作用于自己的账本', () => {
  async function server() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-rules-'));
    const app = createApp({ db: openDatabase(':memory:'), config: { dataDir: dir, trustProxy: false, cookieSecure: 'auto', maxUploadBytes: 1024 * 1024 }, now: () => new Date('2026-12-05T02:00:00Z') });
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
      return { get: (u: string) => req('GET', u), post: (u: string, b: unknown = {}) => req('POST', u, b), put: (u: string, b: unknown = {}) => req('PUT', u, b), del: (u: string) => req('DELETE', u) };
    };
    const admin = client();
    await admin.post('/api/setup', { username: 'admin', password: 'admin password 123' });
    const user = async (name: string) => {
      await admin.post('/api/admin/users', { username: name, password: `${name} password 123`, role: 'user' });
      const c = client();
      await c.post('/api/auth/login', { username: name, password: `${name} password 123` });
      return c;
    };
    return { dir, user };
  }
  it('B 看不到、改不了、删不了 A 的规则，也不能给 A 的商户建规则；A 自己新建、改、删照常可用', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY', openingBalance: 10000 })).data.data;
      await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '咖啡馆', date: '2026-12-04' });
      const merchantId = (await a.get('/api/merchants')).data.items[0].id as string;
      const catsA = (await a.get('/api/categories')).data.items as { id: string; name: string }[];
      const catsB = (await b.get('/api/categories')).data.items as { id: string; name: string }[];
      const coffee = catsA.find((c) => c.name === '咖啡茶饮')!.id;
      const dining = catsA.find((c) => c.name === '正餐')!.id;

      const created = await a.post('/api/rules', { merchantId, categoryId: coffee });
      expect(created.status).toBe(200);
      const list = async (c: typeof a) => (await c.get('/api/rules')).data.items as { id: string; merchantName: string; categoryLabel: string; source: string; learnedOn: string }[];
      const [rule] = await list(a);
      expect(rule).toMatchObject({ merchantName: '咖啡馆', categoryLabel: '餐饮 / 咖啡茶饮', source: 'manual', learnedOn: '2026-12-05' });
      expect(await list(b)).toEqual([]);

      const dup = await a.post('/api/rules', { merchantId, categoryId: dining });
      expect(dup.status).toBe(422);
      expect(dup.data.error.field).toBe('merchantId');

      expect((await b.post('/api/rules', { merchantId, categoryId: catsB[0].id })).status).toBe(404);
      expect((await b.put(`/api/rules/${rule.id}`, { categoryId: catsB[0].id })).status).toBe(404);
      expect((await b.del(`/api/rules/${rule.id}`)).status).toBe(404);
      expect((await list(a))[0]).toMatchObject({ id: rule.id, categoryLabel: '餐饮 / 咖啡茶饮' });

      expect((await a.put(`/api/rules/${rule.id}`, { categoryId: dining })).status).toBe(200);
      expect((await list(a))[0]).toMatchObject({ categoryLabel: '餐饮 / 正餐', source: 'manual' });
      expect((await a.del(`/api/rules/${rule.id}`)).status).toBe(200);
      expect(await list(a)).toEqual([]);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});
