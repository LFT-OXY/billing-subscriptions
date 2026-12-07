// 分类完整管理（工单 12-06-billing-p2-reports #05）：调整顺序、移动子分类、迁移并删除。服务层用内存 SQLite，接口层用临时库。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { openDatabase } from '../server/db/index.ts';
import { createApp } from '../server/http/app.ts';
import { RuleError } from '../server/services/errors.ts';
import { createTestEnv } from './fixtures/env.ts';

function setup() {
  const env = createTestEnv('2026-12-05');
  const L = env.ledger;
  const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY' }).data!.id;
  const id = (k: string) => L.categoryIdByKey(k)!;
  const names = (parentId: string | null, kind: 'expense' | 'income' = 'expense') =>
    L.listCategories().filter((c) => c.parentId === parentId && c.kind === kind).map((c) => c.name);
  const rejection = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError) return { status: e.status, message: e.message, field: e.field };
      throw e;
    }
    return null;
  };
  const spend = (categoryId: string, amount = 20, merchantName = '星巴克') =>
    L.addTransaction({ kind: 'expense', amount: toMinor(amount), accountId: card, date: '2026-12-02', merchantName, categoryId }).data!;
  const subOn = (categoryId: string) =>
    L.addSubscription({ name: '咖啡月卡', amount: toMinor(30), currency: 'CNY', accountId: card, startDate: '2026-12-20', cycle: { unit: 'month', every: 1 }, categoryId }).data!;
  // 确认草稿时把分类改成 categoryId，学到「面包房 → categoryId」的规则；生成的交易改到别的分类，不占交易引用
  const ruleOn = (categoryId: string, elsewhere: string) => {
    L.addMerchant({ name: '面包房' });
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房' }).data!;
    expect(L.confirmDraft(d.id, { categoryId }).ok).toBe(true);
    const tx = L.listTransactions({}).find((x) => x.merchantName === '面包房')!;
    L.editTransaction(tx.id, { categoryId: elsewhere }, tx.version);
  };
  const rulesOf = () => L.exportAll().data.categoryRules.map((r) => r.categoryId);
  return { env, L, card, id, names, rejection, spend, subOn, ruleOn, rulesOf };
}

describe('分类顺序：同层级内调整并持久化', () => {
  it('调整大类顺序后，分类列表（各处下拉的数据源）按新顺序返回', () => {
    const { L, id, names } = setup();
    const order = ['insurance', 'food', 'digital', 'transport', 'shopping', 'housing'].map(id);
    expect(L.reorderCategories(order).ok).toBe(true);
    expect(names(null)).toEqual(['保险', '餐饮', '数字订阅', '交通', '购物', '居住']);
  });
  it('调整同一大类下子分类的顺序，其他大类的子分类顺序不变', () => {
    const { L, id, names } = setup();
    expect(L.reorderCategories(['food-dining', 'food-coffee', 'food-delivery', 'food-grocery'].map(id)).ok).toBe(true);
    expect(names(id('food'))).toEqual(['正餐', '咖啡茶饮', '外卖', '买菜']);
    expect(names(id('transport'))).toEqual(['地铁公交', '打车', '单车']);
  });
  it('调整顺序后新建的子分类排在同层最后', () => {
    const { L, id, names } = setup();
    L.reorderCategories(['food-dining', 'food-coffee', 'food-delivery', 'food-grocery'].map(id));
    L.addCategory({ name: '烘焙', parentId: id('food') });
    expect(names(id('food'))).toEqual(['正餐', '咖啡茶饮', '外卖', '买菜', '烘焙']);
  });
  it('调整收入大类的顺序后，分类列表仍是支出在前、收入在后（交易筛选把两种一起列）', () => {
    const { L, id } = setup();
    const invest = L.addCategory({ name: '投资收益', kind: 'income' }).data!.id;
    expect(L.reorderCategories([invest, id('income')]).ok).toBe(true);
    const tops = L.listCategories().filter((c) => !c.parentId).map((c) => c.name);
    expect(tops).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '保险', '投资收益', '收入']);
  });
  it('混入不同层级、不同收支类型、或少了同层分类时被拒绝，顺序不变', () => {
    const { L, id, names, rejection } = setup();
    const before = names(null);
    expect(rejection(() => L.reorderCategories(['food', 'transport', 'shopping', 'housing', 'digital', 'insurance', 'food-coffee'].map(id)))?.status).toBe(422);
    expect(rejection(() => L.reorderCategories(['food', 'transport', 'shopping', 'housing', 'digital', 'insurance', 'income'].map(id)))?.status).toBe(422);
    expect(rejection(() => L.reorderCategories(['transport', 'food'].map(id)))?.status).toBe(422);
    expect(names(null)).toEqual(before);
  });
});

describe('移动子分类：只能移到同收支类型的大类', () => {
  it('子分类移到另一个大类后排在该大类最后，它的交易按新大类统计', () => {
    const { L, id, names, spend } = setup();
    spend(id('food-coffee'), 30);
    spend(id('food-dining'), 70);
    expect(L.moveCategory(id('food-coffee'), id('transport')).ok).toBe(true);
    expect(names(id('transport'))).toEqual(['地铁公交', '打车', '单车', '咖啡茶饮']);
    expect(names(id('food'))).not.toContain('咖啡茶饮');
    const share = L.categoryShare('2026-12-01', '2026-12-31', 'expense').categories;
    expect(share.find((c) => c.id === id('transport'))).toMatchObject({ value: toMinor(30), children: [{ id: id('food-coffee'), name: '咖啡茶饮', value: toMinor(30) }] });
    expect(share.find((c) => c.id === id('food'))?.value).toBe(toMinor(70));
  });
  it('大类不能变成子类，子类不能变成大类，不能移到子分类下或收入大类下；被拒后位置不变', () => {
    const { L, id, rejection } = setup();
    const parentOf = (k: string) => L.listCategories().find((c) => c.id === id(k))!.parentId;
    expect(rejection(() => L.moveCategory(id('insurance'), id('food')))?.status).toBe(422);
    expect(rejection(() => L.moveCategory(id('food-coffee'), null))?.status).toBe(422);
    expect(rejection(() => L.moveCategory(id('food-coffee'), id('transport-taxi')))?.status).toBe(422);
    expect(rejection(() => L.moveCategory(id('food-coffee'), id('income')))?.status).toBe(422);
    expect([parentOf('insurance'), parentOf('food-coffee')]).toEqual([null, id('food')]);
  });
});

describe('分类重名与名称长度：新建、改名、移动时同一层不能重名（工单 12-07-flow-and-subscriptions #09）', () => {
  it('新建大类与同收支类型的大类重名被拒（不分大小写、去掉首尾空格），与收入大类或子分类同名可以', () => {
    const { L, names, rejection } = setup();
    expect(rejection(() => L.addCategory({ name: ' 餐饮 ', kind: 'expense' }))).toEqual({ status: 422, message: '已经有叫「餐饮」的支出大类', field: 'name' });
    L.addCategory({ name: 'Apple', kind: 'expense' });
    expect(rejection(() => L.addCategory({ name: 'apple', kind: 'expense' }))?.message).toBe('已经有叫「apple」的支出大类');
    expect(L.addCategory({ name: '餐饮', kind: 'income' }).ok).toBe(true);
    expect(L.addCategory({ name: '外卖', kind: 'expense' }).ok).toBe(true);
    expect(names(null).filter((n) => n === '餐饮')).toEqual(['餐饮']);
  });
  it('新建子分类与同一大类下的子分类重名被拒，别的大类下同名可以', () => {
    const { L, id, names, rejection } = setup();
    expect(rejection(() => L.addCategory({ name: '外卖', parentId: id('food') }))).toEqual({ status: 422, message: '「餐饮」下已经有叫「外卖」的子分类', field: 'name' });
    expect(names(id('food'))).toEqual(['外卖', '咖啡茶饮', '买菜', '正餐']);
    expect(L.addCategory({ name: '外卖', parentId: id('shopping') }).ok).toBe(true);
  });
  it('改名与同层其他分类重名被拒，分类不变；改成自己原来的名字照常', () => {
    const { L, id, rejection } = setup();
    expect(rejection(() => L.renameCategory(id('food-coffee'), '正餐'))).toEqual({ status: 422, message: '「餐饮」下已经有叫「正餐」的子分类', field: 'name' });
    expect(rejection(() => L.renameCategory(id('transport'), '餐饮'))).toEqual({ status: 422, message: '已经有叫「餐饮」的支出大类', field: 'name' });
    expect(L.listCategories().find((c) => c.id === id('food-coffee'))?.name).toBe('咖啡茶饮');
    expect(L.renameCategory(id('food-coffee'), '咖啡茶饮').ok).toBe(true);
    expect(L.renameCategory(id('transport'), '收入').ok).toBe(true);
  });
  it('移动子分类时目标大类下已有同名子分类被拒，分类留在原处', () => {
    const { L, id, rejection } = setup();
    const extra = L.addCategory({ name: '打车', parentId: id('food') }).data!.id;
    expect(rejection(() => L.moveCategory(extra, id('transport')))).toEqual({ status: 422, message: '「交通」下已经有叫「打车」的子分类', field: 'parentId' });
    expect(L.listCategories().find((c) => c.id === extra)?.parentId).toBe(id('food'));
  });
  it('新建子分类时给了与大类相反的收支类型被拒；给一样的或不给照常', () => {
    const { L, id, rejection } = setup();
    expect(rejection(() => L.addCategory({ name: '奖金', parentId: id('food'), kind: 'income' }))).toEqual({ status: 422, message: '子分类的收支类型跟随大类「餐饮」（支出），kind 不用填或填成一样的', field: 'kind' });
    expect(L.addCategory({ name: '烘焙', parentId: id('food'), kind: 'expense' }).ok).toBe(true);
    expect(L.addCategory({ name: '奖金', parentId: id('income') }).ok).toBe(true);
  });
  it('分类名称最多 20 个字，新建与改名超出被拒', () => {
    const { L, id, rejection } = setup();
    const long = '长'.repeat(21);
    expect(rejection(() => L.addCategory({ name: long, kind: 'expense' }))).toEqual({ status: 422, message: '分类名称最多 20 个字', field: 'name' });
    expect(rejection(() => L.renameCategory(id('food'), long))?.message).toBe('分类名称最多 20 个字');
    expect(L.addCategory({ name: '长'.repeat(20), kind: 'expense' }).ok).toBe(true);
  });
});

describe('删除分类：没在用直接删，在用时先迁到目标分类', () => {
  it('没有交易、订阅、规则在用的分类直接删除', () => {
    const { L, id } = setup();
    expect(L.deleteCategory(id('food-grocery')).ok).toBe(true);
    expect(L.listCategories().map((c) => c.id)).not.toContain(id('food-grocery'));
  });
  it('有交易、订阅或规则在用且没给目标时，返回各类数量，什么都不改', () => {
    const { L, id, spend, subOn, ruleOn, rulesOf } = setup();
    const cat = id('food-coffee');
    spend(cat);
    spend(cat, 25, '瑞幸');
    subOn(cat);
    ruleOn(cat, id('food-dining'));
    const r = L.deleteCategory(cat);
    expect(r.ok).toBe(false);
    expect(r.data).toEqual({ usage: { transactions: 2, subscriptions: 1, rules: 1 } });
    expect(r.message).toBe('分类「咖啡茶饮」还有 2 条交易、1 个订阅、1 条规则在用，请选一个分类把它们迁过去再删除');
    expect(L.listCategories().map((c) => c.id)).toContain(cat);
    expect(rulesOf()).toEqual([cat]);
  });
  it('给了目标时，交易、订阅、商户默认分类、规则、待确认草稿都改指目标，然后删除', () => {
    const { L, card, id, spend, subOn, ruleOn, rulesOf } = setup();
    const cat = id('food-coffee');
    const target = id('food-dining');
    const tx = spend(cat);
    const sub = subOn(cat);
    ruleOn(cat, id('food-grocery'));
    L.addMerchant({ name: '咖啡馆', categoryId: cat });
    const draft = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-04', amount: toMinor(18), accountId: card, merchantName: '路边咖啡', categoryId: cat }).data!.id;
    const proposal = L.proposeModify('ai', spend(id('food-grocery'), 9, '菜场').id, { categoryId: cat }, '').data!.id;
    const r = L.deleteCategory(cat, target);
    expect(r.ok).toBe(true);
    expect(L.listCategories().map((c) => c.id)).not.toContain(cat);
    expect(L.getTransaction(tx.id)!.categoryId).toBe(target);
    expect(L.listSubscriptions().find((s) => s.id === sub.id)!.categoryId).toBe(target);
    expect(L.listMerchants().find((m) => m.name === '咖啡馆')!.categoryId).toBe(target);
    expect(rulesOf()).toEqual([target]);
    const drafts = L.listDrafts();
    expect(drafts.find((d) => d.id === draft)!.payload.categoryId).toBe(target);
    expect((drafts.find((d) => d.id === proposal)!.payload.after as { categoryId: string }).categoryId).toBe(target);
  });
  it('迁移不改交易、订阅的版本号（系统整理不算用户修改），迁移后撤销导入照样撤掉导入的交易', () => {
    const { L, id, spend, subOn } = setup();
    const alipay = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY' }).data!.id;
    L.addMerchant({ name: '京东', categoryId: id('shopping-online') });
    L.mapPayMethod('alipay', '余额', alipay);
    const row = { line: 1, time: '2026-12-01 10:00', amount: 1000, counterparty: '京东', platformTxId: 'U1', direction: '支出', goods: '', payMethod: '余额', status: '交易成功', merchantOrderId: '', txType: '', note: '', raw: {} };
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row] });
    expect(L.confirmDraft(L.listDrafts('all')[0].id).ok).toBe(true);
    const imported = L.listTransactions({}).find((x) => x.platformTxId === 'U1')!;
    const manual = spend(id('shopping-online'));
    const sub = subOn(id('shopping-online'));
    expect(L.deleteCategory(id('shopping-online'), id('shopping-store')).ok).toBe(true);
    expect([L.getTransaction(imported.id)!.version, L.getTransaction(manual.id)!.version]).toEqual([imported.version, manual.version]);
    expect(L.getTransaction(imported.id)!.categoryId).toBe(id('shopping-store'));
    expect(L.listSubscriptions().find((s) => s.id === sub.id)!.version).toBe(sub.version);
    expect(L.undoBatch(L.listBatches()[0].id).data).toMatchObject({ deleted: 1, kept: 0 });
    expect(L.getTransaction(imported.id)).toBeFalsy();
  });
  it('指向被迁移交易的修改提议：before 与 after 里的分类都改指目标，确认时不算冲突', () => {
    const { L, id, spend } = setup();
    const cat = id('food-coffee');
    const target = id('food-dining');
    const tx = spend(cat);
    const proposal = L.proposeModify('ai', tx.id, { categoryId: cat, note: '补备注' }, '').data!.id;
    expect(L.deleteCategory(cat, target).ok).toBe(true);
    const p = L.listDrafts().find((d) => d.id === proposal)!.payload as unknown as { before: { categoryId: string }; after: { categoryId: string } };
    expect([p.before.categoryId, p.after.categoryId]).toEqual([target, target]);
    expect(L.confirmDraft(proposal).ok).toBe(true);
    expect(L.getTransaction(tx.id)).toMatchObject({ categoryId: target, note: '补备注' });
  });
  it('没给目标直接删除时，待确认草稿里引用这个分类的分类置空', () => {
    const { L, card, id } = setup();
    const cat = id('food-grocery');
    const draft = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-04', amount: toMinor(18), accountId: card, merchantName: '菜场', categoryId: cat }).data!.id;
    expect(L.deleteCategory(cat).ok).toBe(true);
    expect(L.listDrafts().find((d) => d.id === draft)!.payload.categoryId).toBeNull();
  });
  it('目标跨收支类型、是自己、或是自己的子分类时被拒绝，什么都不改', () => {
    const { L, id, spend, rejection } = setup();
    const tx = spend(id('food-coffee'));
    expect(rejection(() => L.deleteCategory(id('food-coffee'), id('income-salary')))?.status).toBe(422);
    expect(rejection(() => L.deleteCategory(id('food-coffee'), id('food-coffee')))?.status).toBe(422);
    expect(rejection(() => L.deleteCategory(id('food'), id('food-coffee')))?.status).toBe(422);
    expect(L.getTransaction(tx.id)!.categoryId).toBe(id('food-coffee'));
    expect(L.listCategories().map((c) => c.id)).toEqual(expect.arrayContaining([id('food'), id('food-coffee')]));
  });
  it('有子分类的大类不能删除，提示先移走或删除子分类', () => {
    const { L, id, rejection } = setup();
    expect(rejection(() => L.deleteCategory(id('housing'), id('food')))).toEqual({ status: 422, message: '「居住」下还有 2 个子分类，先把它们移到别的大类或删除' });
    expect(rejection(() => L.deleteCategory(id('housing')))?.status).toBe(422);
  });
  it('往返：迁移并删除后导出的备份能在空账号恢复，交易、订阅、规则的分类与导出前一致', () => {
    const { env, L, id, spend, subOn, ruleOn } = setup();
    const cat = id('food-coffee');
    spend(cat);
    subOn(cat);
    ruleOn(cat, id('food-grocery'));
    expect(L.deleteCategory(cat, id('food-dining')).ok).toBe(true);
    const target = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    const view = (X: typeof L) => {
      const name = new Map(X.listCategories().map((c) => [c.id, c.name]));
      return {
        tx: X.listTransactions({}).map((x) => [x.merchantName, x.categoryLabel]).sort(),
        subs: X.listSubscriptions().map((s) => [s.name, name.get(s.categoryId!)]),
        rules: X.exportAll().data.categoryRules.map((r) => name.get(r.categoryId as string)),
      };
    };
    expect(view(L)).toEqual({ tx: [['星巴克', '餐饮 / 正餐'], ['面包房', '餐饮 / 买菜']], subs: [['咖啡月卡', '正餐']], rules: ['正餐'] });
    expect(view(target)).toEqual(view(L));
  });
});

describe('分类接口：只作用于自己的账本', () => {
  async function server() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-cat-'));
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
  it('列表带每个分类的交易、订阅、规则数量；B 改不动、移不动、删不了 A 的分类，也不能把 A 的分类当迁移目标', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const catsOf = async (c: typeof a) => (await c.get('/api/categories')).data.items as { id: string; name: string; parentId: string | null; usage: { transactions: number } }[];
      const aCats = await catsOf(a);
      const coffee = aCats.find((c) => c.name === '咖啡茶饮')!;
      const dining = aCats.find((c) => c.name === '正餐')!;
      const transport = aCats.find((c) => c.name === '交通')!;
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      expect((await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '咖啡', categoryId: coffee.id })).status).toBe(200);
      expect((await catsOf(a)).find((c) => c.id === coffee.id)!.usage).toEqual({ transactions: 1, subscriptions: 0, rules: 0 });

      expect((await b.put(`/api/categories/${coffee.id}`, { name: '改掉' })).status).toBe(404);
      expect((await b.post(`/api/categories/${coffee.id}/move`, { parentId: transport.id })).status).toBe(404);
      expect((await b.post('/api/categories/reorder', { ids: aCats.filter((c) => !c.parentId && c.name !== '收入').map((c) => c.id) })).status).toBe(404);
      expect((await b.del(`/api/categories/${coffee.id}`)).status).toBe(404);
      const bDining = (await catsOf(b)).find((c) => c.name === '正餐')!;
      const bCoffee = (await catsOf(b)).find((c) => c.name === '咖啡茶饮')!;
      expect((await b.del(`/api/categories/${bCoffee.id}?targetId=${dining.id}`)).status).toBe(404);
      expect((await catsOf(b)).map((c) => c.id)).toContain(bCoffee.id);
      expect(bDining.id).not.toBe(dining.id);

      // A 自己：在用且没给目标返回 409 与数量；给目标后删除
      const r = await a.del(`/api/categories/${coffee.id}`);
      expect(r.status).toBe(409);
      expect(r.data.data).toEqual({ usage: { transactions: 1, subscriptions: 0, rules: 0 } });
      expect((await a.del(`/api/categories/${coffee.id}?targetId=${dining.id}`)).status).toBe(200);
      expect((await a.get('/api/transactions')).data.items[0].categoryId).toBe(dining.id);
      expect((await catsOf(a)).find((c) => c.name === '咖啡茶饮')).toBeUndefined();
      expect((await catsOf(b)).find((c) => c.name === '咖啡茶饮')).toBeDefined();
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
  it('调整顺序与移动子分类的接口照常可用', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const cats = (await a.get('/api/categories')).data.items as { id: string; name: string; parentId: string | null; kind: string }[];
      const tops = cats.filter((c) => !c.parentId && c.kind === 'expense');
      const reversed = [...tops].reverse();
      expect((await a.post('/api/categories/reorder', { ids: reversed.map((c) => c.id) })).status).toBe(200);
      const after = (await a.get('/api/categories')).data.items as typeof cats;
      expect(after.filter((c) => !c.parentId && c.kind === 'expense').map((c) => c.name)).toEqual(reversed.map((c) => c.name));
      const coffee = cats.find((c) => c.name === '咖啡茶饮')!;
      const transport = cats.find((c) => c.name === '交通')!;
      expect((await a.post(`/api/categories/${coffee.id}/move`, { parentId: transport.id })).status).toBe(200);
      expect(((await a.get('/api/categories')).data.items as typeof cats).find((c) => c.id === coffee.id)!.parentId).toBe(transport.id);
      expect((await a.post('/api/categories/reorder', { ids: 'x' })).status).toBe(422);
      // 重名：接口返回 422，原因与字段供表单显示
      const dup = await a.post('/api/categories', { name: '交通', kind: 'expense' });
      expect(dup.status).toBe(422);
      expect(dup.data.error).toMatchObject({ message: '已经有叫「交通」的支出大类', field: 'name' });
      const taxi = cats.find((c) => c.name === '打车')!;
      const renamed = await a.put(`/api/categories/${taxi.id}`, { name: '地铁公交' });
      expect(renamed.status).toBe(422);
      expect(renamed.data.error).toMatchObject({ message: '「交通」下已经有叫「地铁公交」的子分类', field: 'name' });
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
  it('写入分类：用别的账本的分类被拒；迁移后旧编辑表单保存返回 422 且字段是 categoryId', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const aCats = (await a.get('/api/categories')).data.items as { id: string; name: string }[];
      const coffee = aCats.find((c) => c.name === '咖啡茶饮')!;
      const dining = aCats.find((c) => c.name === '正餐')!;
      const bAcc = (await b.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      const cross = await b.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: bAcc.id, merchantName: '咖啡', categoryId: coffee.id });
      expect(cross.status).toBe(422);
      expect(cross.data.error.field).toBe('categoryId');

      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY' })).data.data;
      const tx = (await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '咖啡', categoryId: coffee.id })).data.data;
      expect((await a.del(`/api/categories/${coffee.id}?targetId=${dining.id}`)).status).toBe(200);
      const stale = await a.put(`/api/transactions/${tx.id}`, { version: tx.version, changes: { note: '补备注', categoryId: coffee.id } });
      expect(stale.status).toBe(422);
      expect(stale.data.error.field).toBe('categoryId');
      expect((await a.get('/api/transactions')).data.items[0]).toMatchObject({ categoryId: dining.id, note: '' });
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});

describe('写入分类时校验分类引用（工单 12-06-billing-p2-reports #12）', () => {
  // 被拒时带回状态码与字段名，前端按字段名把错误显示在分类旁
  const refusal = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError) return { status: e.status, field: e.field };
      throw e;
    }
    return null;
  };
  const bad = { status: 422, field: 'categoryId' };

  it('复现：分类迁移删除后，打开着的旧编辑表单用迁移前的分类与旧版本号只改备注，被拒绝，交易分类仍是迁移目标', () => {
    const { L, id, spend } = setup();
    const cat = id('food-coffee');
    const target = id('food-dining');
    const tx = spend(cat);
    expect(L.deleteCategory(cat, target).ok).toBe(true);
    expect(refusal(() => L.editTransaction(tx.id, { note: '补备注', categoryId: cat }, tx.version))).toEqual(bad);
    expect(L.getTransaction(tx.id)).toMatchObject({ categoryId: target, note: '', version: tx.version });
  });
  it('编辑交易：改到收支类型对不上的分类被拒；分类没变（含未分类）或改到对得上的分类照常保存', () => {
    const { L, id, spend } = setup();
    const tx = spend(id('food-coffee'));
    expect(refusal(() => L.editTransaction(tx.id, { categoryId: id('income-salary') }, tx.version))).toEqual(bad);
    expect(L.editTransaction(tx.id, { categoryId: id('food-coffee'), note: '同分类' }, tx.version).data).toMatchObject({ categoryId: id('food-coffee'), note: '同分类' });
    const v = L.getTransaction(tx.id)!.version;
    expect(L.editTransaction(tx.id, { categoryId: id('food-dining') }, v).data!.categoryId).toBe(id('food-dining'));
    expect(L.editTransaction(tx.id, { categoryId: null }, v + 1).data!.categoryId).toBeNull();
  });
  it('新增交易（记一笔）：分类不存在、收支类型对不上被拒，什么都不写', () => {
    const { L, card, id } = setup();
    const add = (kind: 'expense' | 'income', categoryId: string) => () => L.addTransaction({ kind, amount: toMinor(10), accountId: card, date: '2026-12-02', merchantName: '新商户', categoryId });
    expect(refusal(add('expense', 'no-such-category'))).toEqual(bad);
    expect(refusal(add('expense', id('income-salary')))).toEqual(bad);
    expect(refusal(add('income', id('food-coffee')))).toEqual(bad);
    expect(L.listTransactions({})).toHaveLength(0);
    expect(L.listMerchants().map((m) => m.name)).not.toContain('新商户');
    expect(L.addTransaction({ kind: 'income', amount: toMinor(10), accountId: card, date: '2026-12-02', merchantName: '公司', categoryId: id('income-salary') }).data!.categoryId).toBe(id('income-salary'));
  });
  it('确认交易草稿：确认时选的分类或草稿里的分类不存在、收支类型对不上被拒，草稿留在待确认', () => {
    const { L, card, id } = setup();
    const draft = (kind: 'expense' | 'income', categoryId?: string) =>
      L.submitTransactionDraft('ai', { kind, date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房', categoryId }).data!.id;
    const d1 = draft('expense');
    expect(refusal(() => L.confirmDraft(d1, { categoryId: 'no-such-category' }))).toEqual(bad);
    expect(refusal(() => L.confirmDraft(d1, { categoryId: id('income-salary') }))).toEqual(bad);
    const d2 = draft('income', id('food-coffee'));
    expect(refusal(() => L.confirmDraft(d2))).toEqual(bad);
    expect(L.listDrafts().map((d) => d.id)).toEqual(expect.arrayContaining([d1, d2]));
    expect(L.listTransactions({})).toHaveLength(0);
    expect(L.confirmDraft(d1, { categoryId: id('food-grocery') }).ok).toBe(true);
  });
  it('复现：需人工处理的导入草稿带支出分类，行内改成收入后批量确认，其他干净草稿照常确认，这一条留在草稿箱并标出分类问题', () => {
    const { L, id } = setup();
    const alipay = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY' }).data!.id;
    L.addMerchant({ name: '美团外卖', categoryId: id('food-delivery') });
    L.mapPayMethod('alipay', '余额', alipay);
    const row = (platformTxId: string, status: string) => ({ line: 1, time: '2026-12-01 10:00', amount: 1000, counterparty: '美团外卖', platformTxId, direction: '支出', goods: '', payMethod: '余额', status, merchantOrderId: '', txType: '', note: '', raw: {} });
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row('C1', '交易成功'), row('C2', '神秘状态')] });
    const manual = L.listDrafts('all').find((d) => d.flags.needsManual)!;
    expect(manual.payload.categoryId).toBe(id('food-delivery'));
    expect(L.updateDraft(manual.id, { kind: 'income' }).ok).toBe(true);
    expect(L.confirmAllClean().data).toEqual({ confirmed: 1, left: 1 });
    expect(L.listTransactions({}).map((x) => x.platformTxId)).toEqual(['C1']);
    const left = L.listDrafts('all');
    expect(left.map((d) => d.id)).toEqual([manual.id]);
    expect(left[0].blockers.map((b) => b.code)).toEqual(['categoryInvalid']);
    expect(L.listDrafts('problems').map((d) => d.id)).toEqual([manual.id]);
  });
  it('草稿写入分类：提交交易草稿、提交订阅草稿、草稿行内改分类，分类不存在或不属本账本被拒；收支类型不符留到确认时', () => {
    const { L, card, id } = setup();
    const other = createTestEnv('2026-12-05', { db: L.db, username: 'bob' }).ledger;
    const foreign = other.categoryIdByKey('food-coffee')!;
    const tx = (categoryId: string) => () => L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房', categoryId });
    expect(refusal(tx('no-such-category'))).toEqual(bad);
    expect(refusal(tx(foreign))).toEqual(bad);
    const sub = (categoryId: string) => () => L.submitSubscriptionDraft('ai', { name: '视频会员', amount: toMinor(25), currency: 'CNY', accountId: card, startDate: '2026-12-20', cycle: { unit: 'month', every: 1 }, categoryId });
    expect(refusal(sub('no-such-category'))).toEqual(bad);
    expect(refusal(sub(foreign))).toEqual(bad);
    expect(L.listDrafts('all')).toHaveLength(0);
    const d = tx(id('food-coffee'))().data!.id;
    expect(refusal(() => L.updateDraft(d, { categoryId: 'no-such-category' }))).toEqual(bad);
    expect(refusal(() => L.updateDraft(d, { categoryId: foreign }))).toEqual(bad);
    expect(L.listDrafts('all')[0].payload.categoryId).toBe(id('food-coffee'));
    expect(L.updateDraft(d, { categoryId: id('income-salary') }).ok).toBe(true);
  });
  it('订阅新增、编辑与订阅草稿确认：分类不存在或不是支出分类被拒；编辑时分类没变照常保存', () => {
    const { L, card, id, subOn } = setup();
    const input = { name: '视频会员', amount: toMinor(25), currency: 'CNY' as const, accountId: card, startDate: '2026-12-20', cycle: { unit: 'month' as const, every: 1 } };
    expect(refusal(() => L.addSubscription({ ...input, categoryId: 'no-such-category' }))).toEqual(bad);
    expect(refusal(() => L.addSubscription({ ...input, categoryId: id('income-salary') }))).toEqual(bad);
    const coffee = id('food-coffee');
    const sub = subOn(coffee);
    expect(L.deleteCategory(coffee, id('food-dining')).ok).toBe(true);
    expect(refusal(() => L.updateSubscription(sub.id, { categoryId: coffee, note: '旧表单' }, sub.version))).toEqual(bad);
    expect(refusal(() => L.updateSubscription(sub.id, { categoryId: id('income-gift') }, sub.version))).toEqual(bad);
    expect(L.listSubscriptions().find((s) => s.id === sub.id)).toMatchObject({ categoryId: id('food-dining'), note: '' });
    expect(L.updateSubscription(sub.id, { categoryId: id('food-dining'), note: '新备注' }, sub.version).ok).toBe(true);
    const d = L.submitSubscriptionDraft('ai', { ...input, categoryId: id('income-salary') }).data!.id;
    expect(refusal(() => L.confirmDraft(d))).toEqual(bad);
    expect(L.listSubscriptions().map((s) => s.name)).not.toContain('视频会员');
  });
});
