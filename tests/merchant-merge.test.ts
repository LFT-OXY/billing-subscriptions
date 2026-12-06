// 商户合并与撤销合并（工单 12-06-billing-p2-reports #07）。服务层用内存 SQLite，接口层用临时库。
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
  return { line: seq, time: '2026-12-04 10:00:00', direction: '支出', goods: '', payMethod: '余额', status: '交易成功', platformTxId: `MG${seq}`, merchantOrderId: `MO${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, amount, counterparty };
}

function setup() {
  const env = createTestEnv('2026-12-05');
  const L = env.ledger;
  const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
  const cat = (k: string) => L.categoryIdByKey(k)!;
  const spend = (merchantName: string, date: string, categoryId?: string) =>
    L.addTransaction({ kind: 'expense', amount: toMinor(20), accountId: card, date, merchantName, categoryId }).data!;
  const merchant = (name: string) => L.listMerchants().find((m) => m.name === name);
  const importAs = (counterparty: string) => {
    const before = new Set(L.listDrafts().map((d) => d.id));
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row(counterparty)] });
    const d = L.listDrafts().find((x) => !before.has(x.id))!;
    return { merchantId: (d.payload as { merchantId?: string | null }).merchantId ?? null, draft: d };
  };
  const draftMerchant = (id: string) => {
    const d = L.listDrafts().find((x) => x.id === id)!;
    const p = d.payload as { merchantId: string | null; merchantName: string };
    return { merchantId: p.merchantId, merchantName: p.merchantName };
  };
  // 学一条「商户 → 分类」规则：用这个商户名提交一条 AI 草稿，确认时选分类
  const learn = (merchantName: string, categoryId: string, date: string) => {
    env.clock.set(date);
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date, amount: toMinor(5), accountId: card, merchantName }).data!;
    expect(L.confirmDraft(d.id, { categoryId }).ok).toBe(true);
    env.clock.set('2026-12-05');
  };
  const rules = () => L.exportAll().data.categoryRules as { id: string; merchantId: string; categoryId: string; source: string; learnedOn: string }[];
  const rejection = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError) return { status: e.status, message: e.message, field: e.field };
      throw e;
    }
    return null;
  };
  return { env, L, card, cat, spend, merchant, importAs, draftMerchant, learn, rules, rejection };
}

describe('合并商户', () => {
  it('交易与未确认草稿改指保留商户，显示名同步；交易的分类与版本号都不变；被并入商户删除', () => {
    const { L, cat, spend, merchant, importAs, draftMerchant } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团' }).id;
    spend('美团外卖', '2026-12-01');
    const t1 = spend('美团', '2026-12-02', cat('food-dining'));
    const t2 = spend('美团', '2026-12-03');
    const { draft, merchantId } = importAs('美团');
    expect(merchantId).toBe(gone);

    const r = L.mergeMerchants(keep, [keep, gone]);
    expect(r.ok).toBe(true);
    expect(r.message).toContain('美团外卖');
    for (const before of [t1, t2]) {
      const after = L.getTransaction(before.id)!;
      expect(after).toMatchObject({ merchantId: keep, merchantName: '美团外卖', categoryId: before.categoryId, version: before.version });
    }
    expect(draftMerchant(draft.id)).toEqual({ merchantId: keep, merchantName: '美团外卖' });
    expect(merchant('美团')).toBeUndefined();
    expect(merchant('美团外卖')!.txCount).toBe(3);
  });

  it('被并入商户的名字与别名都成为保留商户的别名，与保留商户已有的不分大小写去重；以后导入旧名字认到保留商户', () => {
    const { L, merchant, importAs } = setup();
    const keep = L.addMerchant({ name: '美团外卖', aliases: ['三快科技'] }).id;
    const a = L.addMerchant({ name: '美团', aliases: ['美团平台商户', '三快科技'.toUpperCase()] }).id;
    const b = L.addMerchant({ name: 'Meituan', aliases: ['美团平台商户'] }).id;
    expect(L.mergeMerchants(keep, [a, keep, b]).ok).toBe(true);
    expect(merchant('美团外卖')!.aliases.map((x) => x.alias).sort()).toEqual(['Meituan', '三快科技', '美团', '美团平台商户'].sort());
    expect(L.listMerchants().map((m) => m.name)).toEqual(['美团外卖']);
    expect(importAs('美团平台商户').merchantId).toBe(keep);
    expect(importAs('Meituan').merchantId).toBe(keep);
  });

  it('保留商户已有规则时保留它，被并入商户的规则删除', () => {
    const { L, cat, learn, rules } = setup();
    const keep = L.addMerchant({ name: '瑞幸咖啡' }).id;
    const gone = L.addMerchant({ name: 'luckin' }).id;
    learn('瑞幸咖啡', cat('food-dining'), '2026-11-01');
    learn('luckin', cat('food-grocery'), '2026-12-01');
    expect(L.mergeMerchants(keep, [keep, gone]).ok).toBe(true);
    expect(rules().map((r) => [r.merchantId, r.categoryId])).toEqual([[keep, cat('food-dining')]]);
  });

  it('保留商户没有规则时，取被并入商户中最近学到 / 设置的一条改指保留商户', () => {
    const { L, cat, learn, rules } = setup();
    const keep = L.addMerchant({ name: '瑞幸咖啡' }).id;
    const old = L.addMerchant({ name: 'luckin' }).id;
    const recent = L.addMerchant({ name: '瑞幸' }).id;
    learn('瑞幸', cat('food-grocery'), '2026-12-02');
    learn('luckin', cat('food-dining'), '2026-11-20');
    const moved = rules().find((r) => r.merchantId === recent)!;
    expect(L.mergeMerchants(keep, [keep, old, recent]).ok).toBe(true);
    expect(rules()).toEqual([{ ...moved, merchantId: keep }]);
  });

  it('不足两个商户、保留的不在勾选里、勾选了不存在或别的账本的商户都被拒绝，什么都不改', () => {
    const { env, L, merchant, rejection } = setup();
    const a = L.addMerchant({ name: '甲' }).id;
    const b = L.addMerchant({ name: '乙' }).id;
    const other = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger.addMerchant({ name: '丙' }).id;
    expect(rejection(() => L.mergeMerchants(a, [a]))).toMatchObject({ status: 422 });
    expect(rejection(() => L.mergeMerchants(a, [a, a]))).toMatchObject({ status: 422 });
    expect(rejection(() => L.mergeMerchants('nope', [a, b]))).toMatchObject({ status: 422 });
    expect(rejection(() => L.mergeMerchants(a, [a, other]))).toMatchObject({ status: 404 });
    expect(merchant('甲')).toBeDefined();
    expect(merchant('乙')).toBeDefined();
    expect(L.listMerges()).toEqual([]);
  });

  it('预览：要迁的交易与草稿数、并入的别名、规则怎么处理、默认分类是否不同', () => {
    const { L, cat, spend, importAs, learn } = setup();
    const keep = L.addMerchant({ name: '美团外卖', categoryId: cat('food-delivery') }).id;
    const gone = L.addMerchant({ name: '三快科技', aliases: ['美团平台商户'], categoryId: cat('food-dining') }).id;
    spend('三快科技', '2026-12-02');
    spend('三快科技', '2026-12-03');
    importAs('三快科技');
    const p = L.mergePreview(keep, [keep, gone]);
    expect(p).toMatchObject({ keepName: '美团外卖', txCount: 2, draftCount: 1, categoryDiffers: true, rule: { kind: 'none', dropped: 0 } });
    expect([...p.aliases].sort()).toEqual(['三快科技', '美团平台商户'].sort());

    // 确认时选的分类与商户默认分类不同才会学到规则；被并入商户名不被保留商户名包含，免得学到别的商户上
    learn('三快科技', cat('food-grocery'), '2026-12-04');
    expect(L.mergePreview(keep, [keep, gone]).rule).toMatchObject({ kind: 'move', merchantName: '三快科技', categoryLabel: '餐饮 / 买菜', dropped: 0 });
    learn('美团外卖', cat('food-coffee'), '2026-12-03');
    expect(L.mergePreview(keep, [keep, gone]).rule).toMatchObject({ kind: 'keep', merchantName: '美团外卖', categoryLabel: '餐饮 / 咖啡茶饮', dropped: 1 });
    // 两边自动选的分类相同时不提示
    const x = L.addMerchant({ name: '甲', categoryId: cat('food-dining') }).id;
    const y = L.addMerchant({ name: '乙', categoryId: cat('food-dining') }).id;
    expect(L.mergePreview(x, [x, y]).categoryDiffers).toBe(false);
  });

  it('最近合并：新的在前，写明保留商户、并入了谁、迁了多少', () => {
    const { L, spend } = setup();
    const keep = L.addMerchant({ name: '滴滴出行' }).id;
    const gone = L.addMerchant({ name: '滴滴', aliases: ['小桔科技'] }).id;
    spend('滴滴', '2026-12-01');
    L.mergeMerchants(keep, [keep, gone]);
    const keep2 = L.addMerchant({ name: '高德打车' }).id;
    const gone2 = L.addMerchant({ name: '高德' }).id;
    L.mergeMerchants(keep2, [gone2, keep2]);
    const list = L.listMerges();
    expect(list.map((x) => x.keepName)).toEqual(['高德打车', '滴滴出行']);
    expect(list[1]).toMatchObject({ keepId: keep, absorbed: ['滴滴'], txCount: 1, aliasCount: 2, ruleMoved: false, undoneAt: null });
  });
});

describe('撤销合并', () => {
  it('按原 ID 恢复被并入商户、别名、规则；交易与草稿回到原商户与原显示名；移除合并时新加的别名；记录标为已撤销', () => {
    const { L, cat, spend, merchant, importAs, draftMerchant, learn, rules } = setup();
    const keep = L.addMerchant({ name: '美团外卖', aliases: ['三快科技'] }).id;
    const gone = L.addMerchant({ name: '美团', aliases: ['美团平台商户'], categoryId: cat('food-dining') }).id;
    learn('美团', cat('food-grocery'), '2026-12-01');
    const t1 = spend('美团', '2026-12-02');
    const { draft } = importAs('美团平台商户');
    const beforeRules = rules();
    const beforeGone = merchant('美团')!;

    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    const r = L.undoMerge(id);
    expect(r.ok).toBe(true);
    expect(merchant('美团')).toEqual(beforeGone);
    expect(merchant('美团外卖')!.aliases.map((x) => x.alias)).toEqual(['三快科技']);
    expect(rules()).toEqual(beforeRules);
    expect(L.getTransaction(t1.id)).toMatchObject({ merchantId: gone, merchantName: '美团', version: t1.version });
    expect(draftMerchant(draft.id)).toEqual({ merchantId: gone, merchantName: '美团' });
    expect(L.listMerges()[0].undoneAt).not.toBeNull();
    expect(importAs('美团平台商户').merchantId).toBe(gone);
  });

  it('合并之后新增的交易留在保留商户；已删除的交易跳过', () => {
    const { L, spend, merchant } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团' }).id;
    const kept = spend('美团', '2026-12-01');
    const removed = spend('美团', '2026-12-02');
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    const later = spend('美团', '2026-12-04');
    expect(later.merchantId).toBe(keep);
    const cur = L.getTransaction(removed.id)!;
    expect(L.deleteTransaction(removed.id, cur.version).ok).toBe(true);
    expect(L.undoMerge(id).ok).toBe(true);
    expect(L.getTransaction(later.id)).toMatchObject({ merchantId: keep, merchantName: '美团外卖' });
    expect(L.getTransaction(kept.id)!.merchantId).toBe(gone);
    expect(L.getTransaction(removed.id)).toBeUndefined();
    expect(merchant('美团')!.txCount).toBe(1);
  });

  it('只能撤销某保留商户最近一次未撤销的合并：越过更新的合并被拒绝并提示；先撤销新的再撤销旧的可以；同一次不能撤销两次', () => {
    const { L, merchant, rejection } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const a = L.addMerchant({ name: '美团' }).id;
    const b = L.addMerchant({ name: '三快' }).id;
    const first = L.mergeMerchants(keep, [keep, a]).data!.id;
    const second = L.mergeMerchants(keep, [keep, b]).data!.id;
    const r = rejection(() => L.undoMerge(first));
    expect(r).toMatchObject({ status: 422 });
    expect(r!.message).toContain('先撤销更新的那次');
    expect(merchant('美团')).toBeUndefined();
    expect(L.undoMerge(second).ok).toBe(true);
    expect(L.undoMerge(first).ok).toBe(true);
    expect(rejection(() => L.undoMerge(first))).toMatchObject({ status: 422 });
    expect(L.listMerchants().map((m) => m.name).sort()).toEqual(['三快', '美团', '美团外卖'].sort());
  });

  it('保留商户之后又被并入别的商户时，要先撤销那次合并', () => {
    const { L, rejection } = setup();
    const k = L.addMerchant({ name: '美团外卖' }).id;
    const a = L.addMerchant({ name: '美团' }).id;
    const k2 = L.addMerchant({ name: '美团集团' }).id;
    const first = L.mergeMerchants(k, [k, a]).data!.id;
    const second = L.mergeMerchants(k2, [k2, k]).data!.id;
    expect(rejection(() => L.undoMerge(first))?.message).toContain('先撤销更新的那次');
    expect(L.undoMerge(second).ok).toBe(true);
    expect(L.undoMerge(first).ok).toBe(true);
    expect(L.listMerchants().map((m) => m.name).sort()).toEqual(['美团', '美团外卖', '美团集团'].sort());
  });

  it('别的账本的合并记录撤销不了（不存在）', () => {
    const { env, L, rejection } = setup();
    const keep = L.addMerchant({ name: '甲' }).id;
    const id = L.mergeMerchants(keep, [keep, L.addMerchant({ name: '乙' }).id]).data!.id;
    const bob = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    expect(rejection(() => bob.undoMerge(id))).toMatchObject({ status: 404 });
    expect(bob.listMerges()).toEqual([]);
    expect(L.listMerges()[0].undoneAt).toBeNull();
  });

  it('删除分类迁走快照里用到的分类后，撤销时被并入商户的默认分类与规则跟着指向迁移目标', () => {
    const { L, cat, learn, merchant, rules } = setup();
    const keep = L.addMerchant({ name: '甲' }).id;
    const gone = L.addMerchant({ name: '乙', categoryId: cat('food-grocery') }).id;
    learn('甲', cat('food-dining'), '2026-12-01');
    learn('乙', cat('food-coffee'), '2026-12-02');
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    const delivery = cat('food-delivery');
    expect(L.deleteCategory(cat('food-grocery'), delivery).ok).toBe(true);
    expect(L.deleteCategory(cat('food-coffee'), delivery).ok).toBe(true);
    expect(L.undoMerge(id).ok).toBe(true);
    expect(merchant('乙')!.categoryId).toBe(delivery);
    expect(rules().find((r) => r.merchantId === gone)?.categoryId).toBe(delivery);
  });
});

describe('撤销合并：恢复的名字与规则不和合并后的改动冲突', () => {
  it('合并后保留商户去掉了旧名字、别的商户用上了它：撤销被拒绝并说明撞上了哪个商户，什么都不改', () => {
    const { L, merchant, rejection } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团' }).id;
    const c = L.addMerchant({ name: '三快科技' }).id;
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    L.removeMerchantAlias(keep, merchant('美团外卖')!.aliases.find((a) => a.alias === '美团')!.id);
    expect(L.addMerchantAlias(c, '美团').ok).toBe(true);
    const before = L.listMerchants();
    const r = rejection(() => L.undoMerge(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r?.message).toContain('三快科技');
    expect(L.listMerchants()).toEqual(before);
    expect(L.listMerges()[0].undoneAt).toBeNull();
  });
  it('被并入商户的别名在合并后被别的商户用上（大小写不同也算）：撤销被拒绝', () => {
    const { L, merchant, rejection } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '三快', aliases: ['Meituan'] }).id;
    const c = L.addMerchant({ name: '饿了么' }).id;
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    L.removeMerchantAlias(keep, merchant('美团外卖')!.aliases.find((a) => a.alias === 'Meituan')!.id);
    expect(L.addMerchantAlias(c, 'MEITUAN').ok).toBe(true);
    const r = rejection(() => L.undoMerge(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r?.message).toContain('饿了么');
    expect(merchant('三快')).toBeUndefined();
  });
  // 工单 13：查重要覆盖保留商户撤销后的名称与剩余别名
  it('保留商户合并后改名成被并入商户的别名：撤销被拒绝，提示先给保留商户改名再去掉旧名留下的别名；商户、交易、规则、记录都不变', () => {
    const { L, cat, spend, merchant, learn, rules, rejection } = setup();
    const a = L.addMerchant({ name: '甲店' }).id;
    const b = L.addMerchant({ name: '乙店', aliases: ['Bee'] }).id;
    learn('乙店', cat('food-dining'), '2026-11-01');
    spend('乙店', '2026-12-03');
    const id = L.mergeMerchants(a, [a, b]).data!.id;
    expect(L.renameMerchant(a, 'Bee').ok).toBe(true);
    const before = { m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() };
    const r = rejection(() => L.undoMerge(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r?.message).toContain('先给「Bee」改名');
    expect({ m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() }).toEqual(before);
    expect(merchant('乙店')).toBeUndefined();
  });
  it('保留商户只改大小写（改成 bee）也被拦下，提示里是保留商户现在的名字，什么都不改', () => {
    const { L, cat, merchant, learn, rules, rejection } = setup();
    const a = L.addMerchant({ name: '甲店' }).id;
    const b = L.addMerchant({ name: '乙店', aliases: ['Bee'] }).id;
    learn('乙店', cat('food-dining'), '2026-11-01');
    const id = L.mergeMerchants(a, [a, b]).data!.id;
    expect(L.renameMerchant(a, 'bee').ok).toBe(true);
    const before = { m: L.listMerchants(), r: rules(), h: L.listMerges() };
    const r = rejection(() => L.undoMerge(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r?.message).toContain('先给「bee」改名');
    expect({ m: L.listMerchants(), r: rules(), h: L.listMerges() }).toEqual(before);
    expect(merchant('乙店')).toBeUndefined();
  });
  it('保留商户合并后重新加回被并入商户的别名（大小写不同）：撤销被拒绝并点出保留商户，提示去掉这个名字；什么都不改', () => {
    const { L, cat, spend, merchant, learn, rules, rejection } = setup();
    const a = L.addMerchant({ name: 'Ace' }).id;
    const b = L.addMerchant({ name: '乙店', aliases: ['Bee'] }).id;
    learn('乙店', cat('food-dining'), '2026-11-01');
    spend('乙店', '2026-12-03');
    const id = L.mergeMerchants(a, [a, b]).data!.id;
    L.removeMerchantAlias(a, merchant('Ace')!.aliases.find((x) => x.alias === 'Bee')!.id);
    expect(L.addMerchantAlias(a, 'BEE').ok).toBe(true);
    const before = { m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() };
    const r = rejection(() => L.undoMerge(id));
    expect(r).toMatchObject({ status: 422 });
    expect(r?.message).toContain('商户「Ace」');
    expect(r?.message).toContain('从「Ace」去掉这个名字');
    expect({ m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() }).toEqual(before);
    expect(merchant('乙店')).toBeUndefined();
  });
  it('保留商户合并后改名为不相干的名字：撤销照常可用，保留商户保留新名字', () => {
    const { L, merchant } = setup();
    const a = L.addMerchant({ name: '甲店' }).id;
    const b = L.addMerchant({ name: '乙店', aliases: ['Bee'] }).id;
    const id = L.mergeMerchants(a, [a, b]).data!.id;
    expect(L.renameMerchant(a, '甲记').ok).toBe(true);
    expect(L.undoMerge(id).ok).toBe(true);
    expect(merchant('乙店')?.aliases.map((x) => x.alias)).toEqual(['Bee']);
    expect(merchant('甲记')?.aliases.map((x) => x.alias)).toEqual(['甲店']);
  });
  it('改指保留商户的规则在合并后又学到了新分类：撤销时新规则留在保留商户，被并入商户恢复原规则', () => {
    const { L, cat, learn, rules } = setup();
    const keep = L.addMerchant({ name: '瑞幸咖啡' }).id;
    const gone = L.addMerchant({ name: 'luckin' }).id;
    learn('luckin', cat('food-grocery'), '2026-12-01');
    const original = rules().find((r) => r.merchantId === gone)!;
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    learn('瑞幸咖啡', cat('food-coffee'), '2026-12-04');
    expect(L.undoMerge(id).ok).toBe(true);
    const now = rules();
    expect(now.find((r) => r.merchantId === keep)).toMatchObject({ categoryId: cat('food-coffee'), learnedOn: '2026-12-04' });
    expect(now.find((r) => r.merchantId === gone)).toMatchObject({ categoryId: original.categoryId, source: original.source, learnedOn: original.learnedOn });
  });
  it('删除分类且没给迁移目标时，未撤销合并的快照里被并入商户的默认分类清空、用这个分类的规则不再恢复', () => {
    const { L, cat, learn, merchant, rules } = setup();
    const keep = L.addMerchant({ name: '甲' }).id;
    const gone = L.addMerchant({ name: '乙', categoryId: cat('food-grocery') }).id;
    learn('甲', cat('food-dining'), '2026-12-01');
    learn('乙', cat('food-coffee'), '2026-12-02');
    // 去掉学规则时记下的那笔交易，让分类只剩快照在用
    const tx = L.listTransactions({}).find((x) => x.merchantName === '乙')!;
    expect(L.deleteTransaction(tx.id, tx.version).ok).toBe(true);
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    expect(L.deleteCategory(cat('food-grocery')).ok).toBe(true);
    expect(L.deleteCategory(cat('food-coffee')).ok).toBe(true);
    expect(L.undoMerge(id).ok).toBe(true);
    expect(merchant('乙')!.categoryId).toBeNull();
    expect(rules().find((r) => r.merchantId === gone)).toBeUndefined();
    expect(rules().find((r) => r.merchantId === keep)!.categoryId).toBe(cat('food-dining'));
  });
});

describe('中途出错不留下任何部分改动', () => {
  // 用触发器让事务后半段的写入失败，模拟中途出错
  const failOn = (env: ReturnType<typeof setup>['env'], sqlText: string) => env.db.$client.exec(sqlText);

  it('合并时删除被并入商户失败：交易、草稿、别名、规则、商户都保持合并前的样子，也不留合并记录', () => {
    const s = setup();
    const { L, cat, spend, importAs, learn, rules } = s;
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    learn('美团', cat('food-dining'), '2026-12-01');
    spend('美团', '2026-12-02');
    importAs('美团');
    const before = { m: L.listMerchants(), tx: L.listTransactions({}), d: L.listDrafts(), r: rules() };
    failOn(s.env, `CREATE TRIGGER boom BEFORE DELETE ON merchants BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect(() => L.mergeMerchants(keep, [keep, gone])).toThrow('boom');
    expect({ m: L.listMerchants(), tx: L.listTransactions({}), d: L.listDrafts(), r: rules() }).toEqual(before);
    expect(L.listMerges()).toEqual([]);
  });

  it('撤销时恢复规则失败：保持撤销前的样子，记录仍可撤销', () => {
    const s = setup();
    const { L, cat, spend, learn, rules } = s;
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    learn('美团', cat('food-dining'), '2026-12-01');
    spend('美团', '2026-12-02');
    const id = L.mergeMerchants(keep, [keep, gone]).data!.id;
    const before = { m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() };
    failOn(s.env, `CREATE TRIGGER boom BEFORE INSERT ON category_rules BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect(() => L.undoMerge(id)).toThrow('boom');
    expect({ m: L.listMerchants(), tx: L.listTransactions({}), r: rules(), h: L.listMerges() }).toEqual(before);
    s.env.db.$client.exec('DROP TRIGGER boom;');
    expect(L.undoMerge(id).ok).toBe(true);
  });
});

describe('合并记录与全量导出', () => {
  it('全量导出不含合并记录；合并后导出的备份能在空账号恢复，商户与别名一致', () => {
    const { env, L, spend } = setup();
    const keep = L.addMerchant({ name: '美团外卖' }).id;
    const gone = L.addMerchant({ name: '美团', aliases: ['三快'] }).id;
    spend('美团', '2026-12-02');
    L.mergeMerchants(keep, [keep, gone]);
    const dump = L.exportAll();
    expect(Object.keys(dump.data)).not.toContain('merchantMerges');
    expect(JSON.stringify(dump)).not.toContain('addedAliasIds');
    const target = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    expect(target.restoreAll(dump).ok).toBe(true);
    const view = (X: typeof L) => X.listMerchants().map((m) => [m.name, m.aliases.map((x) => x.alias).sort(), m.txCount]);
    expect(view(target)).toEqual(view(L));
    expect(target.listMerges()).toEqual([]);
  });
});

describe('合并接口：只作用于自己的账本', () => {
  async function server() {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-merge-'));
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
  it('B 看不到、撤销不了 A 的合并记录，也合并不了 A 的商户；A 自己合并、预览、撤销照常可用', async () => {
    const s = await server();
    try {
      const a = await s.user('alice');
      const b = await s.user('bob');
      const acc = (await a.post('/api/accounts', { name: '现金', type: 'cash', currency: 'CNY', openingBalance: 10000 })).data.data;
      await a.post('/api/transactions', { kind: 'expense', amount: 1200, accountId: acc.id, merchantName: '美团外卖', date: '2026-12-04' });
      await a.post('/api/transactions', { kind: 'expense', amount: 800, accountId: acc.id, merchantName: '美团', date: '2026-12-03' });
      const ms = (await a.get('/api/merchants')).data.items as { id: string; name: string }[];
      const keep = ms.find((m) => m.name === '美团外卖')!.id;
      const gone = ms.find((m) => m.name === '美团')!.id;

      expect((await b.post('/api/merchants/merge/preview', { keepId: keep, ids: [keep, gone] })).status).toBe(404);
      expect((await b.post('/api/merchants/merge', { keepId: keep, ids: [keep, gone] })).status).toBe(404);

      const preview = await a.post('/api/merchants/merge/preview', { keepId: keep, ids: [keep, gone] });
      expect(preview.status).toBe(200);
      expect(preview.data).toMatchObject({ keepName: '美团外卖', txCount: 1 });
      const merged = await a.post('/api/merchants/merge', { keepId: keep, ids: [keep, gone] });
      expect(merged.status).toBe(200);
      const list = await a.get('/api/merchant-merges');
      expect(list.status).toBe(200);
      expect(list.data.items).toHaveLength(1);
      const id = list.data.items[0].id as string;

      expect((await b.get('/api/merchant-merges')).data.items).toEqual([]);
      expect((await b.post(`/api/merchant-merges/${id}/undo`)).status).toBe(404);
      expect((await a.get('/api/merchant-merges')).data.items[0].undoneAt).toBeNull();

      expect((await a.post(`/api/merchant-merges/${id}/undo`)).status).toBe(200);
      expect(((await a.get('/api/merchants')).data.items as { name: string }[]).map((m) => m.name).sort()).toEqual(['美团', '美团外卖'].sort());
    } finally {
      rmSync(s.dir, { recursive: true, force: true });
    }
  });
});
