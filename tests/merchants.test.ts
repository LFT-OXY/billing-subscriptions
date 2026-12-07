// 商户与别名管理（工单 12-06-billing-p2-reports #06）：列表、改名、增删别名、删除没有交易的商户。服务层用内存 SQLite，接口层用临时库。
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
function row(counterparty: string, amount = 1000): StandardRow {
  seq += 1;
  return { line: seq, time: '2026-12-04 10:00:00', direction: '支出', goods: '', payMethod: '余额', status: '交易成功', platformTxId: `MT${seq}`, merchantOrderId: `MM${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, amount, counterparty };
}

function setup() {
  const env = createTestEnv('2026-12-05');
  const L = env.ledger;
  const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY' }).data!.id;
  const cat = (k: string) => L.categoryIdByKey(k)!;
  const spend = (merchantName: string, date: string, amount = 20, categoryId?: string) =>
    L.addTransaction({ kind: 'expense', amount: toMinor(amount), accountId: card, date, merchantName, categoryId }).data!;
  const merchant = (name: string) => L.listMerchants().find((m) => m.name === name);
  // 导入一行账单，返回它生成的草稿认到的商户
  const importAs = (counterparty: string) => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty)] });
    const d = L.listDrafts().find((x) => !before.has(x.id))!;
    return { merchantId: (d.payload as { merchantId?: string | null }).merchantId ?? null, unknown: d.flags.unknownMerchant ?? null, draft: d };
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
  return { env, L, card, cat, spend, merchant, importAs, rejection };
}

describe('商户列表：别名、默认分类、交易笔数、最近一笔日期', () => {
  it('每个商户带自己的别名（不含与名称相同的那一个）、默认分类路径、交易笔数与最近一笔日期', () => {
    const { L, cat, spend, merchant } = setup();
    L.addMerchant({ name: '美团外卖', aliases: ['美团', '北京三快在线科技有限公司'], categoryId: cat('food-delivery') });
    L.addMerchant({ name: '阿里云' });
    spend('美团外卖', '2026-11-20');
    spend('美团外卖', '2026-12-03');
    spend('美团外卖', '2026-12-01');
    const m = merchant('美团外卖')!;
    expect(m.aliases.map((a) => a.alias).sort()).toEqual(['北京三快在线科技有限公司', '美团']);
    expect(m.autoCategoryLabel).toBe('餐饮 / 外卖');
    expect(m.txCount).toBe(3);
    expect(m.lastDate).toBe('2026-12-03');
    const idle = merchant('阿里云')!;
    expect(idle).toMatchObject({ txCount: 0, lastDate: null, autoCategoryId: null, autoCategoryLabel: null, aliases: [] });
  });
  it('默认分类显示导入时实际会自动选的分类：有规则时用规则的分类', () => {
    const { L, cat, card, merchant } = setup();
    L.addMerchant({ name: '面包房', categoryId: cat('food-dining') });
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房' }).data!;
    expect(L.confirmDraft(d.id, { categoryId: cat('food-grocery') }).ok).toBe(true);
    // 商户表存的分类与自动选的分类分开给出，后者的 id 与名称指向同一个分类
    expect(merchant('面包房')).toMatchObject({ categoryId: cat('food-dining'), autoCategoryId: cat('food-grocery'), autoCategoryLabel: '餐饮 / 买菜' });
  });
  it('列表按建立顺序返回（交易页商户筛选下拉沿用这个顺序），不按最近日期重排', () => {
    const { L, spend } = setup();
    L.addMerchant({ name: '甲' });
    L.addMerchant({ name: '乙' });
    L.addMerchant({ name: '丙' });
    spend('丙', '2026-12-04');
    spend('乙', '2026-12-01');
    expect(L.listMerchants().map((m) => m.name)).toEqual(['甲', '乙', '丙']);
  });
});

describe('商户改名', () => {
  it('改名后该商户交易的显示名同步，交易版本号不变', () => {
    const { L, spend, merchant } = setup();
    const tx = spend('三快科技', '2026-12-02');
    spend('三快科技', '2026-12-03');
    spend('盒马', '2026-12-03');
    const id = merchant('三快科技')!.id;
    expect(L.renameMerchant(id, '  美团外卖 ').ok).toBe(true);
    const names = L.listTransactions({}).map((x) => x.merchantName).sort();
    expect(names).toEqual(['盒马', '美团外卖', '美团外卖'].sort());
    expect(L.getTransaction(tx.id)!.version).toBe(tx.version);
    expect(merchant('美团外卖')!.id).toBe(id);
    expect(merchant('三快科技')).toBeUndefined();
  });
  it('改名后旧名字留作别名：账单里还是旧名字时仍认到这个商户；新名字也能认出', () => {
    const { L, merchant, importAs } = setup();
    const id = L.addMerchant({ name: '北京三快在线科技有限公司' }).id;
    expect(L.renameMerchant(id, '美团外卖').ok).toBe(true);
    expect(merchant('美团外卖')!.aliases.map((a) => a.alias)).toEqual(['北京三快在线科技有限公司']);
    expect(importAs('北京三快在线科技有限公司').merchantId).toBe(id);
    expect(importAs('美团外卖-订单').merchantId).toBe(id);
  });
  it('改成账本里已有的商户名被拒绝并提示改用合并；空名字被拒绝；改名不影响其他商户', () => {
    const { L, merchant, rejection } = setup();
    const a = L.addMerchant({ name: '美团' }).id;
    L.addMerchant({ name: '美团外卖' });
    const r = rejection(() => L.renameMerchant(a, '美团外卖'));
    expect(r).toMatchObject({ status: 422, field: 'name' });
    expect(r!.message).toContain('合并');
    expect(rejection(() => L.renameMerchant(a, '  '))).toMatchObject({ status: 422, field: 'name' });
    expect(merchant('美团')!.id).toBe(a);
    // 改成自己现在的名字不算冲突
    expect(L.renameMerchant(a, '美团').ok).toBe(true);
  });
  it('查重不分大小写，别的商户的别名也算冲突，都提示改用合并；改成自己的别名可以', () => {
    const { L, merchant, rejection } = setup();
    L.addMerchant({ name: 'Starbucks' });
    L.addMerchant({ name: '饿了么', aliases: ['拉扎斯'] });
    const a = L.addMerchant({ name: '咖啡店', aliases: ['小咖'] }).id;
    const upper = rejection(() => L.renameMerchant(a, 'starbucks'));
    expect(upper).toMatchObject({ status: 422, field: 'name' });
    expect(upper!.message).toContain('Starbucks');
    expect(upper!.message).toContain('合并');
    const alias = rejection(() => L.renameMerchant(a, '拉扎斯'));
    expect(alias).toMatchObject({ status: 422, field: 'name' });
    expect(alias!.message).toContain('饿了么');
    expect(merchant('咖啡店')!.id).toBe(a);
    expect(L.renameMerchant(a, '小咖').ok).toBe(true);
  });
  it('待确认草稿里认到这个商户的，显示名一起改；退款草稿保留「退款」后缀', () => {
    const { L, importAs } = setup();
    const id = L.addMerchant({ name: '滴滴', aliases: ['小桔科技'] }).id;
    const { draft } = importAs('北京小桔科技有限公司');
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'r.csv', rows: [{ ...row('滴滴', 500), direction: '收入', status: '退款成功' }] });
    L.renameMerchant(id, '滴滴出行');
    const names = L.listDrafts().map((d) => [d.id === draft.id, (d.payload as { merchantName: string }).merchantName]);
    expect(names).toContainEqual([true, '滴滴出行']);
    expect(names).toContainEqual([false, '滴滴出行 退款']);
  });
});

describe('别名增删：以后导入与记账按新别名识别', () => {
  it('加了别名后，导入含这个别名的账单被认到该商户；手动记账也认到', () => {
    const { L, merchant, importAs, spend } = setup();
    const id = L.addMerchant({ name: '瑞幸咖啡' }).id;
    expect(importAs('luckin coffee 上海店').merchantId).toBeNull();
    expect(L.addMerchantAlias(id, ' luckin coffee ').ok).toBe(true);
    expect(merchant('瑞幸咖啡')!.aliases.map((a) => a.alias)).toEqual(['luckin coffee']);
    expect(importAs('LUCKIN COFFEE 北京店').merchantId).toBe(id);
    spend('luckin coffee', '2026-12-04');
    expect(merchant('瑞幸咖啡')!.txCount).toBe(1);
  });
  it('删了别名后，导入含这个别名的账单不再认到该商户', () => {
    const { L, merchant, importAs } = setup();
    const id = L.addMerchant({ name: '滴滴出行', aliases: ['小桔科技'] }).id;
    expect(importAs('北京小桔科技有限公司').merchantId).toBe(id);
    expect(merchant('滴滴出行')!.aliases.map((a) => a.alias)).toEqual(['小桔科技']);
    const alias = merchant('滴滴出行')!.aliases.find((a) => a.alias === '小桔科技')!;
    expect(L.removeMerchantAlias(id, alias.id).ok).toBe(true);
    expect(merchant('滴滴出行')!.aliases).toEqual([]);
    const after = importAs('北京小桔科技有限公司');
    expect(after.merchantId).toBeNull();
    expect(after.unknown).toBe('北京小桔科技有限公司');
  });
  it('空别名、本商户已有的别名、已属于别的商户的名称或别名都被拒绝', () => {
    const { L, merchant, rejection } = setup();
    const id = L.addMerchant({ name: '美团外卖', aliases: ['美团'] }).id;
    L.addMerchant({ name: '饿了么', aliases: ['拉扎斯'] });
    expect(rejection(() => L.addMerchantAlias(id, ' '))).toMatchObject({ status: 422, field: 'alias' });
    expect(rejection(() => L.addMerchantAlias(id, '美团'))).toMatchObject({ status: 422, field: 'alias' });
    const taken = rejection(() => L.addMerchantAlias(id, '拉扎斯'));
    expect(taken).toMatchObject({ status: 422, field: 'alias' });
    expect(taken!.message).toContain('饿了么');
    expect(rejection(() => L.addMerchantAlias(id, '饿了么'))).toMatchObject({ status: 422, field: 'alias' });
    expect(merchant('美团外卖')!.aliases.map((a) => a.alias)).toEqual(['美团']);
  });
  it('删除别名时别名必须属于这个商户', () => {
    const { L, merchant, rejection } = setup();
    const a = L.addMerchant({ name: '美团外卖', aliases: ['美团'] }).id;
    L.addMerchant({ name: '饿了么', aliases: ['拉扎斯'] });
    expect(merchant('饿了么')!.aliases).toHaveLength(1);
    const other = merchant('饿了么')!.aliases[0];
    expect(rejection(() => L.removeMerchantAlias(a, other.id))).toMatchObject({ status: 404 });
    expect(merchant('饿了么')!.aliases).toHaveLength(1);
  });
});

describe('删除商户', () => {
  it('有交易的商户不能删除，提示先合并；商户、别名都还在', () => {
    const { L, spend, merchant, rejection } = setup();
    L.addMerchant({ name: '京东', aliases: ['京东商城'] });
    spend('京东', '2026-12-01');
    const id = merchant('京东')!.id;
    const r = rejection(() => L.deleteMerchant(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r!.message).toContain('合并');
    expect(merchant('京东')!.aliases.map((a) => a.alias)).toEqual(['京东商城']);
  });
  it('没有交易的商户删除后，它的别名与规则一起删除，以后导入不再认到它', () => {
    const { L, card, cat, merchant, importAs } = setup();
    const id = L.addMerchant({ name: '面包房', aliases: ['好利来'] }).id;
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房' }).data!;
    expect(L.confirmDraft(d.id, { categoryId: cat('food-grocery') }).ok).toBe(true);
    // 交易改到别的商户名，面包房只剩别名与规则
    const tx = L.listTransactions({}).find((x) => x.merchantName === '面包房')!;
    L.editTransaction(tx.id, { merchantName: '路边摊' }, tx.version);
    expect(merchant('面包房')!.txCount).toBe(0);
    expect(L.exportAll().data.categoryRules.some((r) => r.merchantId === id)).toBe(true);

    expect(L.deleteMerchant(id).ok).toBe(true);
    expect(merchant('面包房')).toBeUndefined();
    const data = L.exportAll().data;
    expect(data.merchantAliases.some((a) => a.merchantId === id)).toBe(false);
    expect(data.categoryRules.some((r) => r.merchantId === id)).toBe(false);
    expect(importAs('好利来蛋糕').merchantId).toBeNull();
  });
  it('待确认草稿认到被删商户的，改为未知商户（不留指向已删商户的引用）', () => {
    const { L, importAs } = setup();
    const id = L.addMerchant({ name: '好利来' }).id;
    const { draft } = importAs('好利来');
    expect(L.deleteMerchant(id).ok).toBe(true);
    const after = L.listDrafts().find((x) => x.id === draft.id)!;
    expect((after.payload as { merchantId: string | null }).merchantId).toBeNull();
    expect(after.flags.unknownMerchant).toBe('好利来');
  });
  it('往返：改名、增删别名、删除商户之后导出的备份能在空账号恢复，商户与别名与导出前一致', () => {
    const { env, L, spend, merchant } = setup();
    const a = L.addMerchant({ name: '三快', aliases: ['美团'] }).id;
    spend('三快', '2026-12-02');
    expect(L.renameMerchant(a, '美团外卖').ok).toBe(true);
    L.addMerchantAlias(a, '北京三快在线科技有限公司');
    L.removeMerchantAlias(a, merchant('美团外卖')!.aliases.find((x) => x.alias === '美团')!.id);
    L.deleteMerchant(L.addMerchant({ name: '临时商户', aliases: ['临时'] }).id);
    const target = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    const view = (X: typeof L) => X.listMerchants().map((m) => [m.name, m.aliases.map((x) => x.alias).sort(), m.txCount]);
    expect(view(L)).toEqual([['美团外卖', ['三快', '北京三快在线科技有限公司'], 1]]);
    expect(view(target)).toEqual(view(L));
  });
});

describe('商户接口：只作用于自己的账本', () => {
  async function server() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-mer-'));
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
  it('B 看不到、改不了、删不了 A 的商户与别名；A 自己的改名、增删别名、删除照常可用', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      expect((await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '咖啡馆', date: '2026-12-04' })).status).toBe(200);
      expect((await a.post('/api/transactions', { kind: 'expense', amount: 800, accountId: acc.id, merchantName: '早餐铺', date: '2026-12-03' })).status).toBe(200);
      const list = async (c: typeof a) => (await c.get('/api/merchants')).data.items as { id: string; name: string; txCount: number; lastDate: string | null; aliases: { id: string; alias: string }[] }[];
      const cafe = (await list(a)).find((m) => m.name === '咖啡馆')!;
      expect(cafe).toMatchObject({ txCount: 1, lastDate: '2026-12-04', aliases: [] });
      expect(await list(b)).toEqual([]);

      expect((await b.put(`/api/merchants/${cafe.id}`, { name: '改掉' })).status).toBe(404);
      expect((await b.post(`/api/merchants/${cafe.id}/aliases`, { alias: '别名' })).status).toBe(404);
      expect((await b.del(`/api/merchants/${cafe.id}`)).status).toBe(404);

      expect((await a.post(`/api/merchants/${cafe.id}/aliases`, { alias: '星巴克' })).status).toBe(200);
      const alias = (await list(a)).find((m) => m.id === cafe.id)!.aliases[0];
      expect(alias.alias).toBe('星巴克');
      expect((await b.del(`/api/merchants/${cafe.id}/aliases/${alias.id}`)).status).toBe(404);
      expect((await list(a)).find((m) => m.id === cafe.id)!.aliases).toHaveLength(1);

      const taken = await a.put(`/api/merchants/${cafe.id}`, { name: '早餐铺' });
      expect(taken.status).toBe(422);
      expect(taken.data.error.field).toBe('name');
      expect((await a.put(`/api/merchants/${cafe.id}`, { name: '星巴克咖啡' })).status).toBe(200);
      expect((await a.get('/api/transactions')).data.items.map((x: { merchantName: string }) => x.merchantName).sort()).toEqual(['早餐铺', '星巴克咖啡']);
      expect((await a.del(`/api/merchants/${cafe.id}/aliases/${alias.id}`)).status).toBe(200);
      expect((await a.del(`/api/merchants/${cafe.id}`)).status).toBe(422);

      const idle = (await a.post('/api/merchants/x/aliases', { alias: 'y' })).status;
      expect(idle).toBe(404);
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});

describe('别名长度（工单 12-07-flow-and-subscriptions #09）', () => {
  it('别名最多 60 个字，超出被拒、什么都不加', () => {
    const { L, spend, merchant, rejection } = setup();
    spend('盒马', '2026-12-01');
    const m = merchant('盒马')!;
    expect(rejection(() => L.addMerchantAlias(m.id, '名'.repeat(61)))).toEqual({ status: 422, message: '别名最多 60 个字', field: 'alias' });
    expect(merchant('盒马')!.aliases).toEqual([]);
    expect(L.addMerchantAlias(m.id, '名'.repeat(60)).ok).toBe(true);
  });
});
