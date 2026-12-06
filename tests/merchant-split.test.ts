// 拆出别名（工单 12-06-billing-p2-reports #08）。服务层用内存 SQLite，接口层用临时库。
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
  return { line: seq, time: '2026-12-04 10:00:00', direction: '支出', goods: '', payMethod: '余额', status: '交易成功', platformTxId: `SP${seq}`, merchantOrderId: `SO${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, amount, counterparty };
}

function setup() {
  const env = createTestEnv('2026-12-05');
  const L = env.ledger;
  const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
  const cat = (k: string) => L.categoryIdByKey(k)!;
  const spend = (merchantName: string, date: string, categoryId?: string) =>
    L.addTransaction({ kind: 'expense', amount: toMinor(20), accountId: card, date, merchantName, categoryId }).data!;
  const merchant = (name: string) => L.listMerchants().find((m) => m.name === name);
  const aliasId = (name: string, alias: string) => merchant(name)!.aliases.find((a) => a.alias === alias)!.id;
  // 导入一行账单并确认入账，返回入账的交易；金额各不相同，免得被当成疑似重复
  const imported = (counterparty: string, categoryId?: string) => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty, 1000 + seq * 7)] });
    const d = L.listDrafts().find((x) => !before.has(x.id))!;
    const r = L.confirmDraft(d.id, { accountId: card, ...(categoryId ? { categoryId } : {}) });
    expect(r.ok).toBe(true);
    return L.getTransaction(r.data!.id!)!;
  };
  // 只导入不确认，返回草稿认到的商户
  const importAs = (counterparty: string) => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty)] });
    const d = L.listDrafts().find((x) => !before.has(x.id))!;
    return (d.payload as { merchantId?: string | null }).merchantId ?? null;
  };
  // 只导入不确认，返回草稿 id
  const pendingImport = (counterparty: string) => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty, 1000 + seq * 7)] });
    return L.listDrafts().find((x) => !before.has(x.id))!.id;
  };
  const draftMerchant = (id: string) => {
    const p = L.listDrafts().find((x) => x.id === id)!.payload as { merchantId: string | null; merchantName: string };
    return { merchantId: p.merchantId, merchantName: p.merchantName };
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
  return { env, L, card, cat, spend, merchant, aliasId, imported, importAs, pendingImport, draftMerchant, rejection };
}

describe('拆出别名', () => {
  it('新建商户并把别名移过去；不选迁移时交易都留在原商户；以后导入含这个别名的账单认到新商户', () => {
    const { L, spend, merchant, aliasId, imported, importAs } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快科技', '美团买菜'] }).id;
    const t1 = imported('北京三快科技有限公司');
    spend('美团', '2026-12-02');

    const r = L.splitMerchant(src, { aliasId: aliasId('美团', '三快科技'), name: '三快科技', moveTransactions: false });
    expect(r.ok).toBe(true);
    expect(r.message).toContain('三快科技');
    const created = merchant('三快科技');
    expect(created).toBeDefined();
    expect(r.data!.id).toBe(created!.id);
    expect(created!.txCount).toBe(0);
    expect(merchant('美团')!.aliases.map((a) => a.alias)).toEqual(['美团买菜']);
    expect(merchant('美团')!.txCount).toBe(2);
    expect(L.getTransaction(t1.id)!.merchantId).toBe(src);
    expect(importAs('北京三快科技有限公司')).toBe(created!.id);
  });

  it('新商户名与别名不同时，新商户既带这个名字也带拆出的别名', () => {
    const { L, merchant, aliasId, importAs } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快科技'] }).id;
    expect(L.splitMerchant(src, { aliasId: aliasId('美团', '三快科技'), name: '三快在线', moveTransactions: false }).ok).toBe(true);
    expect(merchant('三快在线')).toBeDefined();
    expect(merchant('三快在线')!.aliases.map((a) => a.alias)).toEqual(['三快科技']);
    expect(importAs('北京三快科技有限公司')).toBe(merchant('三快在线')!.id);
  });

  it('选择迁移：只迁原商户下来源为导入、对方名称包含该别名（不分大小写）的交易；手动记的、不匹配的、别的商户的都不迁；分类与版本号不变', () => {
    const { L, cat, spend, merchant, aliasId, imported } = setup();
    const other = L.addMerchant({ name: '饿了么', aliases: ['拉扎斯'] }).id;
    const src = L.addMerchant({ name: '美团', aliases: ['美团买菜'] }).id;
    // 原文含这个别名、但在加别名之前就认到了别的商户：用来确认只迁原商户下的交易
    const elsewhere = imported('拉扎斯 Sankuai 合作店');
    expect(L.addMerchantAlias(src, 'Sankuai').ok).toBe(true);
    const hit1 = imported('北京SANKUAI科技有限公司', cat('food-dining'));
    const hit2 = imported('上海sankuai在线');
    const miss = imported('美团买菜');
    const manual = spend('Sankuai', '2026-12-02');
    expect([hit1, hit2, miss, manual].map((x) => x.merchantId)).toEqual([src, src, src, src]);
    expect(elsewhere.merchantId).toBe(other);

    expect(L.splitPreview(src, aliasId('美团', 'Sankuai'))).toEqual({ txCount: 2, draftCount: 0 });
    const r = L.splitMerchant(src, { aliasId: aliasId('美团', 'Sankuai'), name: '三快科技', moveTransactions: true });
    expect(r.ok).toBe(true);
    expect(r.message).toContain('2');
    const to = merchant('三快科技')!.id;
    for (const before of [hit1, hit2]) {
      expect(L.getTransaction(before.id)).toMatchObject({ merchantId: to, categoryId: before.categoryId, version: before.version });
    }
    for (const x of [miss, manual]) expect(L.getTransaction(x.id)!.merchantId).toBe(src);
    expect(L.getTransaction(elsewhere.id)!.merchantId).toBe(other);
    expect(merchant('三快科技')!.txCount).toBe(2);
    expect(merchant('美团')!.txCount).toBe(2);
  });

  it('迁走的交易商户显示名改成新商户名（与合并、改名一致）', () => {
    const { L, merchant, aliasId, imported } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    const x = imported('北京三快科技');
    expect(L.renameMerchant(src, '美团点评').ok).toBe(true);
    expect(L.getTransaction(x.id)!.merchantName).toBe('美团点评');
    expect(L.splitMerchant(src, { aliasId: aliasId('美团点评', '三快'), name: '三快科技', moveTransactions: true }).ok).toBe(true);
    expect(merchant('三快科技')).toBeDefined();
    expect(L.getTransaction(x.id)).toMatchObject({ merchantId: merchant('三快科技')!.id, merchantName: '三快科技' });
  });

  it('预览：将迁走的交易笔数与真正迁移的一致；没有匹配的为 0', () => {
    const { L, aliasId, imported } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快', '美团买菜'] }).id;
    imported('北京三快科技');
    expect(L.splitPreview(src, aliasId('美团', '三快'))).toEqual({ txCount: 1, draftCount: 0 });
    expect(L.splitPreview(src, aliasId('美团', '美团买菜'))).toEqual({ txCount: 0, draftCount: 0 });
  });
});

describe('拆出别名：只按账单原文（对方名称）匹配，待确认的导入草稿一起迁', () => {
  it('「美团外卖」拆出「美团」：只迁对方名称里含「美团」的导入交易，商户显示名含「美团」但原文不含的不迁', () => {
    const { L, merchant, aliasId, imported } = setup();
    const src = L.addMerchant({ name: '美团外卖', aliases: ['美团', '三快科技'] }).id;
    const hit = imported('美团平台商户');
    const viaOther = imported('北京三快科技有限公司');
    expect([hit.merchantId, viaOther.merchantId]).toEqual([src, src]);
    expect(viaOther.merchantName).toBe('美团外卖');

    expect(L.splitPreview(src, aliasId('美团外卖', '美团'))).toEqual({ txCount: 1, draftCount: 0 });
    expect(L.splitMerchant(src, { aliasId: aliasId('美团外卖', '美团'), name: '美团', moveTransactions: true }).ok).toBe(true);
    expect(merchant('美团')).toBeDefined();
    expect(L.getTransaction(hit.id)!.merchantId).toBe(merchant('美团')!.id);
    expect(L.getTransaction(viaOther.id)!.merchantId).toBe(src);
  });

  it('选择迁移时，原商户名下对方名称匹配的待确认导入草稿改指新商户并同步显示名；不匹配的、AI 草稿不动；预览给出草稿数', () => {
    const { L, card, merchant, aliasId, pendingImport, draftMerchant } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快', '美团买菜'] }).id;
    const hit = pendingImport('北京三快科技');
    const miss = pendingImport('美团买菜');
    const ai = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-04', amount: toMinor(9), accountId: card, merchantName: '三快' }).data!.id;
    expect([hit, miss, ai].map((id) => draftMerchant(id).merchantId)).toEqual([src, src, src]);

    expect(L.splitPreview(src, aliasId('美团', '三快'))).toEqual({ txCount: 0, draftCount: 1 });
    const r = L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name: '三快科技', moveTransactions: true });
    expect(r.ok).toBe(true);
    expect(r.message).toContain('1 条待确认草稿');
    const to = merchant('三快科技')?.id;
    expect(draftMerchant(hit)).toEqual({ merchantId: to, merchantName: '三快科技' });
    expect(draftMerchant(miss)).toEqual({ merchantId: src, merchantName: '美团' });
    expect(draftMerchant(ai).merchantId).toBe(src);
  });

  it('不选迁移时草稿也不动', () => {
    const { L, aliasId, pendingImport, draftMerchant } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    const hit = pendingImport('北京三快科技');
    expect(L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name: '三快科技', moveTransactions: false }).ok).toBe(true);
    expect(draftMerchant(hit).merchantId).toBe(src);
  });
});

describe('商户识别：完全相等优先，其次包含的名字最长的，一样长按建立顺序', () => {
  it('从「美团」拆出「美团买菜」后，账单原文「美团买菜」「北京美团买菜科技」与手动记账「美团买菜」都认到新商户；「美团外卖」仍认到「美团」', () => {
    const { L, spend, merchant, aliasId, importAs } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['美团买菜'] }).id;
    expect(L.splitMerchant(src, { aliasId: aliasId('美团', '美团买菜'), name: '美团买菜', moveTransactions: false }).ok).toBe(true);
    const to = merchant('美团买菜')?.id;
    expect(to).toBeDefined();
    expect(importAs('美团买菜')).toBe(to);
    expect(importAs('北京美团买菜科技')).toBe(to);
    expect(spend('美团买菜', '2026-12-03').merchantId).toBe(to);
    expect(importAs('美团外卖')).toBe(src);
  });

  it('完全相等（不分大小写）优先于包含：先建的商户别名被包含，也让给名字完全相等的', () => {
    const { L, importAs } = setup();
    const early = L.addMerchant({ name: '瑞幸', aliases: ['luckin'] }).id;
    const exact = L.addMerchant({ name: 'Luckin Coffee' }).id;
    expect(importAs('LUCKIN COFFEE')).toBe(exact);
    expect(importAs('luckin 门店')).toBe(early);
  });

  it('包含的名字一样长时取先建的；没有冲突的旧场景照常', () => {
    const { L, importAs } = setup();
    const a = L.addMerchant({ name: '甲店', aliases: ['AB'] }).id;
    const b = L.addMerchant({ name: '乙店', aliases: ['CD'] }).id;
    expect(importAs('北京 CD AB 联营')).toBe(a);
    expect(importAs('cd 分店')).toBe(b);
    expect(importAs('没有认识的')).toBeNull();
  });
});

describe('拆出别名：拒绝的情况，什么都不改', () => {
  it('新商户名已是别的商户的名称或别名（不分大小写）时拒绝，提示写在名称字段上', () => {
    const { L, aliasId, rejection } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快', '美团买菜'] }).id;
    L.addMerchant({ name: '饿了么', aliases: ['Lazas'] });
    const before = L.listMerchants();
    for (const name of ['饿了么', 'lazas', '美团', '美团买菜']) {
      const e = rejection(() => L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name, moveTransactions: true }));
      expect(e, name).toMatchObject({ status: 422, field: 'name' });
    }
    expect(rejection(() => L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name: '  ', moveTransactions: false }))).toMatchObject({ status: 422, field: 'name' });
    expect(L.listMerchants()).toEqual(before);
  });

  it('别名不属于这个商户、商户不存在都被拒绝', () => {
    const { L, aliasId, rejection } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    L.addMerchant({ name: '饿了么', aliases: ['拉扎斯'] });
    const before = L.listMerchants();
    expect(rejection(() => L.splitMerchant(src, { aliasId: aliasId('饿了么', '拉扎斯'), name: '拉扎斯网络', moveTransactions: false }))).toMatchObject({ status: 404 });
    expect(rejection(() => L.splitMerchant('nope', { aliasId: aliasId('美团', '三快'), name: '三快科技', moveTransactions: false }))).toMatchObject({ status: 404 });
    expect(rejection(() => L.splitPreview(src, aliasId('饿了么', '拉扎斯')))).toMatchObject({ status: 404 });
    expect(L.listMerchants()).toEqual(before);
  });

  it('中途出错（删除原别名失败）：商户、别名、交易都保持拆分前的样子', () => {
    const { env, L, aliasId, imported } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    imported('北京三快科技');
    const before = { m: L.listMerchants(), tx: L.listTransactions({}) };
    env.db.$client.exec(`CREATE TRIGGER boom BEFORE DELETE ON merchant_aliases BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect(() => L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name: '三快科技', moveTransactions: true })).toThrow('boom');
    expect({ m: L.listMerchants(), tx: L.listTransactions({}) }).toEqual(before);
  });
});

describe('拆出别名与合并', () => {
  it('拆分不写合并记录；拆出的商户可以再合并回去，交易与别名都回到原商户', () => {
    const { L, merchant, aliasId, imported } = setup();
    const src = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    const x = imported('北京三快科技');
    const to = L.splitMerchant(src, { aliasId: aliasId('美团', '三快'), name: '三快科技', moveTransactions: true }).data!.id;
    expect(L.listMerges()).toEqual([]);
    expect(merchant('三快科技')?.id).toBe(to);
    expect(L.mergeMerchants(src, [src, to]).ok).toBe(true);
    expect(merchant('三快科技')).toBeUndefined();
    expect(merchant('美团')!.aliases.map((a) => a.alias).sort()).toEqual(['三快', '三快科技'].sort());
    expect(L.getTransaction(x.id)!.merchantId).toBe(src);
  });

  it('拆出的是某次未撤销合并并入的别名：撤销那次合并被拒绝并说明撞上了新商户；从新商户去掉这个别名后可以撤销，拆走的交易留在新商户', () => {
    const { L, merchant, aliasId, imported, rejection } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    const x = imported('北京三快科技');
    expect(x.merchantId).toBe(gone);
    const mergeId = L.mergeMerchants(keep, [keep, gone]).data!.id;
    const to = L.splitMerchant(keep, { aliasId: aliasId('美团外卖', '三快'), name: '三快科技', moveTransactions: true }).data!.id;
    expect(L.getTransaction(x.id)!.merchantId).toBe(to);

    const e = rejection(() => L.undoMerge(mergeId));
    expect(e).toMatchObject({ status: 422 });
    expect(e!.message).toContain('三快科技');
    expect(merchant('美团')).toBeUndefined();

    expect(L.removeMerchantAlias(to, aliasId('三快科技', '三快')).ok).toBe(true);
    expect(L.undoMerge(mergeId).ok).toBe(true);
    expect(merchant('美团')!.aliases.map((a) => a.alias)).toEqual(['三快']);
    expect(L.getTransaction(x.id)!.merchantId).toBe(to);
  });
});

describe('拆分接口：只作用于自己的账本', () => {
  async function server() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-split-'));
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
    return { dir, user };
  }
  it('B 预览不了、拆不了 A 的商户；A 自己预览、拆分照常可用，重名时 422 带字段', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY', openingBalance: 10000 })).data.data;
      await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '美团', date: '2026-12-04' });
      const ms = () => a.get('/api/merchants').then((r) => r.data.items as { id: string; name: string; aliases: { id: string; alias: string }[] }[]);
      const src = (await ms()).find((m) => m.name === '美团')!.id;
      const added = await a.post(`/api/merchants/${src}/aliases`, { alias: '三快' });
      expect(added.status).toBe(200);
      const aliasId = added.data.data.id as string;

      expect((await b.post(`/api/merchants/${src}/split/preview`, { aliasId })).status).toBe(404);
      expect((await b.post(`/api/merchants/${src}/split`, { aliasId, name: '三快科技', moveTransactions: true })).status).toBe(404);

      const preview = await a.post(`/api/merchants/${src}/split/preview`, { aliasId });
      expect(preview.status).toBe(200);
      expect(preview.data).toEqual({ txCount: 0, draftCount: 0 });
      const taken = await a.post(`/api/merchants/${src}/split`, { aliasId, name: '美团', moveTransactions: true });
      expect(taken.status).toBe(422);
      expect(taken.data.error.field).toBe('name');
      const done = await a.post(`/api/merchants/${src}/split`, { aliasId, name: '三快科技', moveTransactions: true });
      expect(done.status).toBe(200);
      expect((await ms()).map((m) => m.name).sort()).toEqual(['三快科技', '美团'].sort());
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});
