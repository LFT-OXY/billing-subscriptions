// 原型逻辑模块的 6 个引导演练场景（SCENARIOS），转成自动化验收测试。
// 预期值来自对原型 billing-logic.prototype.js 逐步执行的结果（2026-12-06 用 node 跑出）。
import { beforeEach, describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { createSeedEnv, importSample, type SeedEnv } from './fixtures/prototype-seed.ts';

let env: SeedEnv;
beforeEach(() => {
  env = createSeedEnv();
});

const L = () => env.ledger;
const draftBy = (merchant: string, date: string, amount?: number) =>
  L().listDrafts('all').find((d) => d.kind === 'transaction' && d.payload.merchantName.includes(merchant) && d.payload.date === date && (amount == null || d.payload.amount === amount))!;
const proposal = () => L().listDrafts('all').find((d) => d.kind === 'modify' || d.kind === 'delete')!;
/** 交易所在来源在种子里的键名（cmb、alipay…） */
const sourceKey = (accountId: string | null | undefined) => Object.entries(env.acc).find(([, id]) => id === accountId)?.[0];
/** 一组交易按来源汇总的净额：支出、转出为负，收入、退款为正 */
const netBySource = (txs: { kind: string; amount: number; accountId: string }[]) => {
  const m: Record<string, number> = {};
  for (const x of txs) m[sourceKey(x.accountId)!] = (m[sourceKey(x.accountId)!] ?? 0) + (x.kind === 'expense' || x.kind === 'transfer' ? -x.amount : x.amount);
  return m;
};
const month = () => {
  const m = L().monthSummary('2026-12');
  return { e: m.expense, g: m.grossExpense, r: m.refund, i: m.income, a: m.adjustment, sub: m.subscription };
};
const periodLabel = (subName: string, due: string) => L().subscriptionDetail(env.subs.find((s) => s.name.startsWith(subName))!.id)!.periods.find((p) => p.due === due)?.label;
const attention = () => L().attention().map((v) => [v.name, v.due, v.label]);

describe('种子数据与原型一致', () => {
  it('草稿箱 23 条与本月支出', () => {
    expect(L().draftSummary()).toMatchObject({ total: 23, alipay: 18, wechat: 0, ai: 5, suspectedDuplicate: 2, refund: 1, unknownMerchant: 4, unmapped: 2, proposals: 1, conflicts: 0, clean: 14 });
    expect(month()).toEqual({ e: 18290, g: 18290, r: 0, i: 0, a: 0, sub: 3600 });
  });
});

describe('场景：导入并确认（正常路径）', () => {
  it('交易关闭被跳过、批量确认 17 条、爱奇艺自动对上 11 月 26 日那期', () => {
    expect(importSample(env, 'wechatDec').message).toBe('已导入「微信支付账单(20261204-20261205).xlsx」：5 条进入草稿箱，跳过 1 笔交易关闭');
    const before = new Set(L().listTransactions({}).map((x) => x.id));
    expect(L().confirmAllClean().message).toBe('批量确认 17 条；11 条有问题要单独处理，仍在草稿箱');
    // 确认的 17 条按付款方式落到对应来源
    expect(netBySource(L().listTransactions({}).filter((x) => !before.has(x.id)))).toEqual({ cmb: -33430, alipay: -2920, wechat: 800 });
    expect(periodLabel('爱奇艺', '2026-11-26')).toBe('已对上');
    expect(month()).toEqual({ e: 60440, g: 73340, r: 12900, i: 6600, a: 0, sub: 6100 });
    expect(L().draftSummary()).toMatchObject({ total: 11, alipay: 6, wechat: 2, ai: 3, suspectedDuplicate: 2, unknownMerchant: 6, unmapped: 2, proposals: 1, clean: 0 });
    expect(attention()).toEqual([
      ['百度网盘 SVIP', '2026-12-03', '宽限期中，已过 2 天'],
      ['哔哩哔哩大会员', '2026-12-02', '金额变化 ¥15.00 → ¥25.00'],
    ]);
  });
});

describe('场景：疑似重复与退款', () => {
  it('疑似重复直接确认被拒绝；丢弃这条；京东退款关联原支出并冲减本月支出', () => {
    const metro = draftBy('上海地铁', '2026-12-04', 400);
    const rejected = L().confirmDraft(metro.id);
    expect(rejected).toEqual({ ok: false, message: '疑似重复：先选「两条都保留」或「丢弃这条」' });
    expect(L().resolveDuplicate(metro.id, 'discard').message).toBe('已丢弃重复的一条：上海地铁 ¥4.00');
    expect(L().confirmDraft(draftBy('京东', '2026-12-03').id).message).toBe('已入账：京东 退款 +¥129.00，已关联 12月1日 的原支出');
    const refund = L().listTransactions({ kind: 'refund' }).find((x) => x.merchantName.includes('京东'))!;
    expect([sourceKey(refund.accountId), refund.amount]).toEqual(['alipay', 12900]);
    expect(month()).toEqual({ e: 5390, g: 18290, r: 12900, i: 0, a: 0, sub: 3600 });
    expect(L().draftSummary()).toMatchObject({ total: 21, alipay: 16, ai: 5, suspectedDuplicate: 1, refund: 0, clean: 13 });
  });
  it('选「两条都保留」后可以确认', () => {
    const metro = draftBy('上海地铁', '2026-12-04', 400);
    L().resolveDuplicate(metro.id, 'keep');
    expect(L().confirmDraft(metro.id).ok).toBe(true);
  });
});

describe('场景：撤销导入（改过的保留）', () => {
  it('没改过的删除、改过的保留、未处理草稿丢弃', () => {
    importSample(env, 'wechatDec');
    L().confirmAllClean();
    const meituan = L().listTransactions({ keyword: '美团外卖', from: '2026-12-05', to: '2026-12-05' })[0];
    expect(L().editTransaction(meituan.id, { amount: toMinor(35) }).message).toBe('已修改：美团外卖（第 2 版）');
    const batch = L().listBatches()[0];
    expect(L().undoBatch(batch.id).message).toBe('已撤销「微信支付账单(20261204-20261205).xlsx」：删除 2 笔交易、丢弃 2 条草稿；1 笔入账后被你改过，已保留');
    const kept = L().getTransaction(meituan.id)!;
    expect([sourceKey(kept.accountId), kept.amount]).toEqual(['wechat', 3500]);
    expect(month()).toEqual({ e: 58140, g: 71040, r: 12900, i: 0, a: 0, sub: 3600 });
    expect(L().draftSummary()).toMatchObject({ total: 9, alipay: 6, wechat: 0, ai: 3 });
    expect(periodLabel('爱奇艺', '2026-11-26')).toBe('可能漏扣，已过 9 天');
  });
  it('撤销后再导入同一份文件：没改过的行重新进草稿箱，改过保留的美团外卖算已导入过', () => {
    expect(importSample(env, 'wechatDec').data).toMatchObject({ draftCount: 5, skippedClosed: 1, skippedDuplicate: 0 });
    L().confirmAllClean();
    const meituan = L().listTransactions({ keyword: '美团外卖', from: '2026-12-05', to: '2026-12-05' })[0];
    L().editTransaction(meituan.id, { amount: toMinor(35) });
    L().undoBatch(L().listBatches()[0].id);
    expect(importSample(env, 'wechatDec').data).toMatchObject({ draftCount: 4, skippedClosed: 1, skippedDuplicate: 1 });
    expect(L().draftSummary()).toMatchObject({ wechat: 4 });
  });
});

describe('场景：AI 修改提议与冲突', () => {
  it('原记录被改过后确认被拒绝并标冲突；刷新对比后再确认成功', () => {
    const jd = L().listTransactions({ keyword: '京东', from: '2026-12-01', to: '2026-12-01' })[0];
    L().editTransaction(jd.id, { note: 'USB-C 扩展坞（七合一）' });
    const res = L().confirmDraft(proposal().id);
    expect(res).toEqual({ ok: false, message: '原记录在 AI 提议之后被改过（第 1 版 → 第 2 版），提议已标为冲突，请对照最新内容重新确认或丢弃' });
    expect(L().draftSummary().conflicts).toBe(1);
    expect(proposal().blockers.map((b) => b.code)).toEqual(['conflict']);
    expect(L().refreshProposal(proposal().id).message).toBe('已按原记录的最新内容更新对比，请重新确认');
    expect(L().confirmDraft(proposal().id).message).toBe('已按提议修改：京东 12月1日（第 3 版）');
    const after = L().getTransaction(jd.id)!;
    expect(after.version).toBe(3);
    expect(after.categoryId).toBe(env.cat('shopping-digital'));
    expect(after.note).toBe('USB-C 扩展坞（七合一）');
    expect(L().draftSummary()).toMatchObject({ total: 22, proposals: 0, conflicts: 0 });
  });
});

describe('场景：订阅到期、漏扣与自动记账', () => {
  it('宽限期 → 可能漏扣；无账单导入账户自动记账；跳过；按实际扣费更新价格', () => {
    env.clock.advance(2);
    L().runDaily();
    expect(periodLabel('iCloud', '2026-12-06')).toBe('宽限期中，已过 1 天');
    env.clock.advance(13);
    L().runDaily();
    expect(periodLabel('iCloud', '2026-12-06')).toBe('可能漏扣，已过 14 天');
    expect(periodLabel('房租', '2026-12-18')).toBe('已自动记账');
    const rent = L().listTransactions({ from: '2026-12-18', to: '2026-12-18' }).find((x) => x.source === 'subscription-auto')!;
    expect([sourceKey(rent.accountId), rent.amount]).toEqual(['ccb', 320000]);
    expect(periodLabel('Nintendo', '2026-12-20')).toBe('今天扣费');
    expect(periodLabel('Notion', '2026-12-28')).toBe('8 天后试用转正');
    expect(L().skipPeriod(L().subscriptionDetail(env.subs[0].id)!.periods.find((p) => p.due === '2026-12-06')!.id).message).toBe('已跳过 iCloud+ 200GB 12月6日 这一期');
    const bili = env.subs.find((s) => s.name.startsWith('哔哩哔哩'))!;
    expect(L().updatePriceFromActual(bili.id).message).toBe('哔哩哔哩大会员 价格已从 ¥15.00 更新为 ¥25.00');
    const detail = L().subscriptionDetail(bili.id)!;
    expect(detail.amount).toBe(2500);
    expect(detail.periods.find((p) => p.due === '2027-01-02')!.expected).toBe(2500);
    expect(month()).toEqual({ e: 338290, g: 338290, r: 0, i: 0, a: 0, sub: 323600 });
    expect(attention()).toEqual([
      ['网易云音乐黑胶 VIP', '2026-12-15', '可能漏扣，已过 5 天'],
      ['阿里云 ECS 2核4G', '2026-12-12', '可能漏扣，已过 8 天'],
      ['ChatGPT Plus', '2026-12-09', '可能漏扣，已过 11 天'],
      ['腾讯视频 VIP', '2026-12-08', '可能漏扣，已过 12 天'],
      ['百度网盘 SVIP', '2026-12-03', '可能漏扣，已过 17 天'],
      ['爱奇艺黄金 VIP', '2026-11-26', '可能漏扣，已过 24 天'],
    ]);
  });
});

describe('场景：记一笔与还款', () => {
  it('支出计入、转账不计收支', () => {
    expect(L().addTransaction({ kind: 'expense', amount: toMinor(32), accountId: env.acc.wechat, merchantName: '美团外卖' }).message).toBe('已记一笔支出：美团外卖 ¥32.00');
    expect(L().addTransaction({ kind: 'transfer', amount: toMinor(2000), accountId: env.acc.ccb, toAccountId: env.acc.cmb, note: '信用卡还款' }).message).toBe('已记一笔转账：招商银行信用卡 ¥2,000.00');
    const today = L().listTransactions({ from: '2026-12-05', to: '2026-12-05' });
    const meal = today.find((x) => x.kind === 'expense' && x.merchantName === '美团外卖' && x.source === 'manual')!;
    const transfer = today.find((x) => x.kind === 'transfer')!;
    expect([sourceKey(meal.accountId), meal.amount]).toEqual(['wechat', 3200]);
    expect([sourceKey(transfer.accountId), sourceKey(transfer.toAccountId), transfer.amount, transfer.toAmount]).toEqual(['ccb', 'cmb', 200000, 200000]);
    expect(month()).toEqual({ e: 21490, g: 21490, r: 0, i: 0, a: 0, sub: 3600 });
  });
});
