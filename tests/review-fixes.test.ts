// 评审发现的问题的回归测试
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { accounts } from '../server/db/schema.ts';
import { RuleError } from '../server/services/errors.ts';
import { LoginLimiter } from '../server/auth/ratelimit.ts';
import { removeUnder } from '../server/services/files.ts';
import { createTestEnv } from './fixtures/env.ts';

const row = (o: { line: number; time: string; amount: number; counterparty: string; status?: string; direction?: string; platformTxId: string }) => ({
  direction: '支出', goods: '', payMethod: '余额', status: '交易成功', merchantOrderId: '', txType: '', note: '', raw: {}, ...o,
});

describe('订阅恢复扣费', () => {
  it('停用一段时间后恢复，不补出停用期间已经过去的各期', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0, noBillImport: true }).data!.id;
    const sub = L.addSubscription({ name: '房租', amount: toMinor(3200), currency: 'CNY', accountId: acc, startDate: '2026-12-10', cycle: { unit: 'month', every: 1 } }).data!;
    L.setSubscriptionStatus(sub.id, 'cancelled');
    env.clock.set('2027-03-05');
    L.setSubscriptionStatus(sub.id, 'active');
    L.runDaily();
    const dues = L.periodsOf(sub.id).map((p) => p.due);
    expect(dues.filter((d) => d > '2026-12-10' && d < '2027-03-05')).toEqual([]);
    expect(dues).toContain('2027-03-10');
    expect(L.listTransactions({}).filter((t) => t.source === 'subscription-auto')).toEqual([]);
  });
});

describe('同一份账单里退款排在原支出前面', () => {
  it('批量确认先入账原支出，退款关联得上', () => {
    const env = createTestEnv();
    const L = env.ledger;
    const acc = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', acc);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [
      row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '京东', status: '退款成功', direction: '收入', platformTxId: 'P100_R1' }),
      row({ line: 2, time: '2026-12-01 10:00', amount: 12900, counterparty: '京东', platformTxId: 'P100' }),
    ] });
    L.confirmAllClean();
    const refund = L.listTransactions({ kind: 'refund' })[0];
    expect(refund.refundOfTx).toMatchObject({ date: '2026-12-01' });
    expect(L.monthSummary('2026-12').expense).toBe(0);
  });
  it('先单独确认退款、后确认原支出，也会补关联', () => {
    const env = createTestEnv();
    const L = env.ledger;
    const acc = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', acc);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [
      row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '京东', status: '退款成功', direction: '收入', platformTxId: 'P200_R1' }),
      row({ line: 2, time: '2026-12-01 10:00', amount: 12900, counterparty: '京东', platformTxId: 'P200' }),
    ] });
    const [refundDraft, expenseDraft] = L.listDrafts('all');
    L.confirmDraft(refundDraft.id);
    L.confirmDraft(expenseDraft.id);
    expect(L.listTransactions({ kind: 'refund' })[0].refundOfTx).toMatchObject({ date: '2026-12-01' });
  });
});

describe('数据隔离', () => {
  it('修改账户时忽略账本归属等不可编辑字段', () => {
    const a = createTestEnv();
    const b = createTestEnv('2026-12-05', { db: a.db, username: 'bob' });
    const acc = a.ledger.addAccount({ name: '现金', type: 'cash', currency: 'CNY', openingBalance: 0 }).data!;
    a.ledger.updateAccount(acc.id, { name: '零钱包', ledgerId: b.ledger.ledgerId } as never, 1);
    const stored = a.db.select().from(accounts).all().find((x) => x.id === acc.id)!;
    expect([stored.ledgerId, stored.name]).toEqual([a.ledger.ledgerId, '零钱包']);
    expect(b.ledger.listAccounts()).toEqual([]);
  });
  it('恢复数据时拒绝指向文件之外的 ID 和不合法的设置', () => {
    const a = createTestEnv();
    const victim = createTestEnv('2026-12-05', { db: a.db, username: 'victim' });
    const foreign = victim.ledger.addAccount({ name: '别人的卡', type: 'debit', currency: 'CNY', openingBalance: 100 }).data!.id;
    const attacker = createTestEnv('2026-12-05', { db: a.db, username: 'mallory' });
    const dump = attacker.ledger.exportAll();
    const evil = { ...dump, data: { ...dump.data, payMethodMaps: [{ platform: 'alipay', raw: '余额', accountId: foreign }] } };
    expect(() => attacker.ledger.restoreAll(evil)).toThrow(RuleError);
    expect(() => attacker.ledger.restoreAll({ ...dump, settings: { timezone: 'Mars/Base', theme: 'light', reduceMotion: false } })).toThrow(RuleError);
  });
});

describe('数据目录文件删除', () => {
  it('只删数据目录 imports/、backups/ 下的路径，拒绝越界和符号链接逃逸', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bs-files-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'bs-outside-'));
    try {
      mkdirSync(path.join(dir, 'imports', 'L1'), { recursive: true });
      writeFileSync(path.join(dir, 'imports', 'L1', 'a.csv'), 'x');
      writeFileSync(path.join(outside, 'keep.txt'), 'keep');
      symlinkSync(outside, path.join(dir, 'imports', 'evil'));
      expect(() => removeUnder(dir, '../' + path.basename(outside))).toThrow();
      expect(() => removeUnder(dir, 'imports/evil')).toThrow();
      expect(() => removeUnder(dir, 'billing.db')).toThrow();
      removeUnder(dir, 'imports/L1/a.csv');
      expect(existsSync(path.join(dir, 'imports', 'L1', 'a.csv'))).toBe(false);
      expect(existsSync(path.join(outside, 'keep.txt'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('修改转账后仍是合法转账', () => {
  const setup = () => {
    const L = createTestEnv('2026-12-05').ledger;
    const add = (name: string, currency: 'CNY' | 'USD') => L.addAccount({ name, type: 'debit', currency, openingBalance: 0, openingDate: '2026-12-01' }).data!.id;
    const a = { cash: add('现金', 'CNY'), card: add('储蓄卡', 'CNY'), usd: add('美元卡', 'USD') };
    const balance = (id: string) => L.listAccounts({ includeArchived: true }).find((x) => x.id === id)!.balance;
    const ruleOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        if (e instanceof RuleError) return { message: e.message, field: e.field };
        throw e;
      }
      throw new Error('没有被拒绝');
    };
    return { L, a, balance, ruleOf };
  };
  it('同币种转账 ¥100 改成 ¥200，转出少 200、转入多 200', () => {
    const { L, a, balance } = setup();
    const tx = L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.cash, toAccountId: a.card, date: '2026-12-02' }).data!;
    L.editTransaction(tx.id, { amount: toMinor(200) });
    expect([balance(a.cash), balance(a.card)]).toEqual([-toMinor(200), toMinor(200)]);
  });
  it('只把转出账户改成与转入账户相同时被拒绝，字段为 accountId', () => {
    const { L, a, ruleOf } = setup();
    const tx = L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.cash, toAccountId: a.card, date: '2026-12-02' }).data!;
    expect(ruleOf(() => L.editTransaction(tx.id, { accountId: a.card }))).toMatchObject({ field: 'accountId' });
  });
  it('跨币种转账只改转出金额、不给到账金额时被拒绝，字段为 toAmount', () => {
    const { L, a, ruleOf } = setup();
    const tx = L.addTransaction({ kind: 'transfer', amount: toMinor(71.3), accountId: a.cash, toAccountId: a.usd, toAmount: toMinor(10, 'USD'), date: '2026-12-02' }).data!;
    const fromNew = ruleOf(() => L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.cash, toAccountId: a.usd, date: '2026-12-02' }));
    expect(ruleOf(() => L.editTransaction(tx.id, { amount: toMinor(100) }))).toEqual(fromNew);
    expect(fromNew.field).toBe('toAmount');
  });
});

describe('没有汇率时不记 0 元', () => {
  it('美元订阅扣在人民币无账单导入账户、没有美元汇率时不自动记账，有汇率后下一次每日核对补记', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const acc = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0, noBillImport: true }).data!.id;
    const sub = L.addSubscription({ name: 'ChatGPT Plus', amount: toMinor(20, 'USD'), currency: 'USD', accountId: acc, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    L.runDaily();
    const autoTx = () => L.listTransactions({}).filter((x) => x.source === 'subscription-auto');
    const period = () => L.periodsOf(sub.id).find((p) => p.due === '2026-12-05')!;
    expect(autoTx()).toEqual([]);
    expect([period().state, period().matchedTxId]).toEqual(['scheduled', null]);
    env.setRate('USD', '2026-12-06', 7.1);
    env.clock.set('2026-12-06');
    L.runDaily();
    expect(autoTx().map((x) => [x.date, x.amount, x.currency, x.originalAmount, x.originalCurrency])).toEqual([['2026-12-05', toMinor(142), 'CNY', toMinor(20, 'USD'), 'USD']]);
    expect(period().state).toBe('paid');
  });
  it('确认草稿需要换算却没有汇率时被拒绝，说明缺哪种币种的汇率，不入账', () => {
    const L = createTestEnv().ledger;
    const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', usd);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '京东', platformTxId: 'FX1' })] });
    const [d] = L.listDrafts('all');
    const r = L.confirmDraft(d.id);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('美元汇率');
    expect(L.listTransactions({})).toEqual([]);
    expect(L.listDrafts('all').map((x) => x.id)).toEqual([d.id]);
  });
  it('缺汇率被拒绝的确认不留下任何写入：不新建商户、不记分类规则，草稿仍待确认', () => {
    const L = createTestEnv().ledger;
    const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD', openingBalance: 0 }).data!.id;
    const jd = L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') }).id;
    L.mapPayMethod('alipay', '余额', usd);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [
      row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '没见过的小店', platformTxId: 'FX2' }),
      row({ line: 2, time: '2026-12-03 11:00', amount: 5000, counterparty: '京东', platformTxId: 'FX3' }),
    ] });
    const drafts = L.listDrafts('all');
    const unknown = drafts.find((x) => x.payload.merchantName === '没见过的小店')!;
    const known = drafts.find((x) => x.payload.merchantName === '京东')!;
    const merchantsBefore = L.listMerchants().length;
    const other = L.categoryIdByKey('shopping-store')!;

    const r1 = L.confirmDraft(unknown.id, { categoryId: other });
    expect([r1.ok, r1.message]).toEqual([false, expect.stringContaining('美元汇率')]);
    const r2 = L.confirmDraft(known.id, { categoryId: other });
    expect([r2.ok, r2.message]).toEqual([false, expect.stringContaining('美元汇率')]);

    expect(L.categoryForMerchant(jd)).toBe(L.categoryIdByKey('shopping-online'));
    expect(L.listMerchants().length).toBe(merchantsBefore);
    expect(L.listDrafts('all').map((x) => x.id).sort()).toEqual([unknown.id, known.id].sort());
  });
  it('批量确认里缺汇率的一条只留在草稿箱，不新建商户，其他照常入账', () => {
    const L = createTestEnv().ledger;
    const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD', openingBalance: 0 }).data!.id;
    const cny = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', usd);
    L.mapPayMethod('alipay', '银行卡', cny);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [
      row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '没见过的小店', platformTxId: 'FX4' }),
      { ...row({ line: 2, time: '2026-12-03 11:00', amount: 5000, counterparty: '京东', platformTxId: 'FX5' }), payMethod: '银行卡' },
    ] });
    const unknown = L.listDrafts('all').find((x) => x.payload.merchantName === '没见过的小店')!;
    // 草稿上先选好分类，未知商户就不再阻止批量确认
    expect(L.updateDraft(unknown.id, { categoryId: L.categoryIdByKey('shopping-store') }).ok).toBe(true);
    const merchantsBefore = L.listMerchants().length;

    expect(L.confirmAllClean().data).toEqual({ confirmed: 1, left: 1 });
    expect(L.listMerchants().length).toBe(merchantsBefore);
    expect(L.listDrafts('all').map((x) => x.id)).toEqual([unknown.id]);
  });
  it('关联交易时其中一边没有汇率，不按 0 元记金额变化', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const cny = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const jpy = L.addAccount({ name: '日元卡', type: 'debit', currency: 'JPY', openingBalance: 0 }).data!.id;
    const sub = L.addSubscription({ name: '视频会员', amount: toMinor(30), currency: 'CNY', accountId: cny, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(600, 'JPY'), accountId: jpy, merchantName: '视频会员', date: '2026-12-05' }).data!;
    const p = L.periodsOf(sub.id).find((x) => x.due === '2026-12-05')!;
    L.linkPeriod(p.id, tx.id);
    expect(L.subscriptionDetail(sub.id)!.periods.find((x) => x.due === '2026-12-05')!.priceChange).toBeNull();
  });
  it('没有汇率时扣费提醒写原币金额，不写 ¥0.00', () => {
    const L = createTestEnv('2026-12-05').ledger;
    const acc = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addSubscription({ name: 'ChatGPT Plus', amount: toMinor(20, 'USD'), currency: 'USD', accountId: acc, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });
    L.runDaily();
    expect(L.listReminders().filter((r) => r.kind === 'due-tomorrow').map((r) => r.title)).toEqual(['ChatGPT Plus 明天扣费 $20.00']);
  });
});

describe('修改已对上的交易后重新核对', () => {
  const setup = () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const other = L.addAccount({ name: '储蓄卡', type: 'debit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const sub = L.addSubscription({ name: 'B站大会员', amount: toMinor(15), currency: 'CNY', accountId: card, startDate: '2026-12-03', cycle: { unit: 'month', every: 1 } }).data!;
    const view = () => L.subscriptionDetail(sub.id)!.periods.find((x) => x.due === '2026-12-03')!;
    return { L, card, other, sub, view };
  };
  it('对上后标了金额变化 ¥15 → ¥25 的扣费，金额改回 ¥15 后变成已对上，未应用的金额变化消失', () => {
    const { L, card, sub, view } = setup();
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(25), accountId: card, merchantName: 'B站大会员', date: '2026-12-03' }).data!;
    expect(view().label).toBe('金额变化 ¥15.00 → ¥25.00');
    L.editTransaction(tx.id, { amount: toMinor(15) });
    expect([view().label, view().actual, view().matchedTxId]).toEqual(['已对上', toMinor(15), tx.id]);
    expect(L.subscriptionDetail(sub.id)!.priceChanges).toEqual([]);
  });
  it('自动对上的交易改到别的账户后，那期回到未对上，按日期显示宽限期', () => {
    const { L, card, other, view } = setup();
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(15), accountId: card, merchantName: 'B站大会员', date: '2026-12-03' }).data!;
    expect(view().label).toBe('已对上');
    L.editTransaction(tx.id, { accountId: other });
    expect([view().state, view().matchedTxId, view().actual, view().label]).toEqual(['scheduled', null, null, '宽限期中，已过 2 天']);
  });
  it('自动对上的交易改了日期不再符合条件后，撤销并重新自动匹配到符合条件的另一笔', () => {
    const { L, card, view } = setup();
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(15), accountId: card, merchantName: 'B站大会员', date: '2026-12-03' }).data!;
    const later = L.addTransaction({ kind: 'expense', amount: toMinor(15), accountId: card, merchantName: 'B站大会员', date: '2026-12-05' }).data!;
    expect(view().matchedTxId).toBe(tx.id);
    L.editTransaction(tx.id, { date: '2026-11-01' });
    expect([view().state, view().matchedTxId, view().label]).toEqual(['paid', later.id, '已对上']);
  });
  it('手动关联的交易改金额后仍是手动关联，金额变化按新金额判断', () => {
    const { L, other, sub, view } = setup();
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(30), accountId: other, merchantName: '其他商户', date: '2026-12-03' }).data!;
    L.linkPeriod(view().id, tx.id);
    expect(view().label).toBe('金额变化 ¥15.00 → ¥30.00');
    L.editTransaction(tx.id, { amount: toMinor(25) });
    expect([view().matchedBy, view().matchedTxId, view().actual, view().label]).toEqual(['manual', tx.id, toMinor(25), '金额变化 ¥15.00 → ¥25.00']);
    expect(L.subscriptionDetail(sub.id)!.priceChanges).toEqual([expect.objectContaining({ fromAmount: toMinor(15), toAmount: toMinor(25), applied: false })]);
    L.editTransaction(tx.id, { amount: toMinor(15) });
    expect([view().matchedBy, view().label]).toEqual(['manual', '已手动关联']);
    expect(L.subscriptionDetail(sub.id)!.priceChanges).toEqual([]);
  });
});

describe('撤销导入后重新导入同一份账单', () => {
  const setup = () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const acc = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', acc);
    const rows = [
      row({ line: 1, time: '2026-12-01 10:00', amount: 1000, counterparty: '京东', platformTxId: 'U1' }),
      row({ line: 2, time: '2026-12-02 10:00', amount: 2000, counterparty: '京东', platformTxId: 'U2' }),
      row({ line: 3, time: '2026-12-03 10:00', amount: 3000, counterparty: '京东', platformTxId: 'U3' }),
    ];
    const importIt = () => L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
    return { L, rows, importIt };
  };
  it('导入 → 确认 → 撤销后再导入，没改过的行重新进草稿箱，数量与第一次相同', () => {
    const { L, rows, importIt } = setup();
    const first = importIt().data!;
    expect(first.draftCount).toBe(3);
    const [d1, d2] = L.listDrafts('all');
    L.confirmDraft(d1.id);
    L.confirmDraft(d2.id);
    L.undoBatch(L.listBatches()[0].id);
    expect(L.previewRows('alipay', rows)).toMatchObject({ toDrafts: 3, skippedDuplicate: 0 });
    expect(importIt().data).toMatchObject({ draftCount: 3, skippedDuplicate: 0 });
    expect(L.listDrafts('all').map((d) => d.payload.platformTxId).sort()).toEqual(['U1', 'U2', 'U3']);
  });
  it('撤销时因为改过而保留的交易，再导入时计为已导入过', () => {
    const { L, rows, importIt } = setup();
    importIt();
    const [d1, d2] = L.listDrafts('all');
    L.confirmDraft(d1.id);
    L.confirmDraft(d2.id);
    const kept = L.listTransactions({}).find((x) => x.platformTxId === 'U1')!;
    L.editTransaction(kept.id, { note: '改过' });
    expect(L.undoBatch(L.listBatches()[0].id).data).toMatchObject({ deleted: 1, kept: 1, dropped: 1 });
    expect(L.previewRows('alipay', rows)).toMatchObject({ toDrafts: 2, skippedDuplicate: 1 });
    expect(importIt().data).toMatchObject({ draftCount: 2, skippedDuplicate: 1 });
    expect(L.listDrafts('all').map((d) => d.payload.platformTxId).sort()).toEqual(['U2', 'U3']);
  });
});

describe('备份恢复：自己导出的文件一定能恢复，恢复时逐行校验', () => {
  const setup = () => {
    const a = createTestEnv();
    const acc = a.ledger.addAccount({ name: '现金', type: 'cash', currency: 'CNY', openingBalance: 0 }).data!.id;
    const target = createTestEnv('2026-12-05', { db: a.db, username: 'bob' });
    return { L: a.ledger, acc, target: target.ledger };
  };
  it('确认草稿后删掉生成的交易，导出的文件仍能在空账号恢复', () => {
    const { L, acc, target } = setup();
    const d = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-05', amount: 3000, accountId: acc, merchantName: '星巴克' }).data!;
    expect(L.confirmDraft(d.id, { categoryId: L.categoryIdByKey('food-dining') }).ok).toBe(true);
    L.deleteTransaction(L.listTransactions({})[0].id);
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    expect(target.listDrafts('all')).toEqual([]);
    expect(target.draftCounts()).toEqual(L.draftCounts());
    expect(target.listAccounts().map((x) => x.name)).toEqual(['现金']);
  });
  it('备注恰好是一个 UUID 的交易可以导出后恢复，备注原样保留', () => {
    const { L, acc, target } = setup();
    const note = '0f8fad5b-d9cb-469f-a165-70867728950e';
    L.addTransaction({ kind: 'expense', amount: 1200, accountId: acc, merchantName: '便利店', note });
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    expect(target.listTransactions({}).map((x) => x.note)).toEqual([note]);
  });
  it.each([
    ['金额为小数', { amount: 12.5 }],
    ['币种不在取值里', { currency: 'EUR' }],
    ['kind 不在取值里', { kind: 'gift' }],
    ['日期不合法', { date: '2026-02-30' }],
  ])('%s的恢复文件被整份拒绝，账号里什么也没写入', (_name, patch) => {
    const { L, acc, target } = setup();
    L.addTransaction({ kind: 'expense', amount: 1200, accountId: acc, merchantName: '便利店' });
    const dump = L.exportAll();
    const bad = { ...dump, data: { ...dump.data, transactions: dump.data.transactions.map((r) => ({ ...r, ...patch })) } };
    const categoriesBefore = target.listCategories();
    expect(() => target.restoreAll(bad)).toThrow(RuleError);
    expect(target.isEmpty()).toBe(true);
    expect(target.listTransactions({})).toEqual([]);
    expect(target.listCategories()).toEqual(categoriesBefore);
  });
});

describe('未知交易状态一律需人工处理', () => {
  it('状态为空的支出行进草稿后，直接确认被拒绝，阻止项是需人工处理，不入账', () => {
    const L = createTestEnv().ledger;
    const acc = L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY', openingBalance: 0 }).data!.id;
    L.addMerchant({ name: '京东', categoryId: L.categoryIdByKey('shopping-online') });
    L.mapPayMethod('alipay', '余额', acc);
    const res = L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row({ line: 1, time: '2026-12-03 10:00', amount: 12900, counterparty: '京东', status: '', platformTxId: 'EMPTY1' })] });
    expect(res.data).toMatchObject({ draftCount: 1, needsManual: 1 });
    const [d] = L.listDrafts('all');
    expect(d.blockers.map((b) => b.code)).toEqual(['needsManual']);
    const r = L.confirmDraft(d.id);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^需人工处理：交易状态「[^」]+」/);
    expect(L.listTransactions({})).toEqual([]);
    expect(L.listDrafts('all').map((x) => x.id)).toEqual([d.id]);
  });
});

describe('登录失败记录清理', () => {
  const WINDOW = 15 * 60e3;
  it('窗口过期后的失败记录被清掉，判断是否限流不会留下空记录', () => {
    const lim = new LoginLimiter();
    lim.fail(['user:a', 'ip:1'], 0);
    expect(lim.size).toBe(2);
    expect(lim.blocked(['user:nobody'], 0)).toBe(false);
    expect(lim.size).toBe(2);
    lim.fail(['user:b'], WINDOW + 1);
    expect(lim.size).toBe(1);
  });
  it('1 万个不同用户名各失败一次后，保存的键数不超过上限', () => {
    const lim = new LoginLimiter();
    for (let i = 0; i < 10_000; i++) lim.fail(['ip:9', `user:u${i}`], i);
    expect(lim.size).toBeLessThanOrEqual(lim.maxKeys);
    expect(lim.maxKeys).toBeLessThan(10_000);
    // 仍在窗口内的同一 IP 记录不受影响，照样限流
    expect(lim.blocked(['ip:9'], 10_000)).toBe(true);
  });
});

describe('确认修改提议走与直接修改相同的校验', () => {
  const setup = () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(30), accountId: card, merchantName: '超市', date: '2026-12-03' }).data!;
    const propose = (changes: Parameters<typeof L.proposeModify>[2]) => L.proposeModify('ai', tx.id, changes, '').data!.id;
    const pendingIds = () => L.listDrafts('all').map((d) => d.id);
    return { env, L, card, tx, propose, pendingIds };
  };
  it('金额为负的提议确认被拒绝，说明原因，提议仍在草稿箱，交易不变', () => {
    const { L, tx, propose, pendingIds } = setup();
    const id = propose({ amount: -toMinor(5) });
    expect(() => L.confirmDraft(id)).toThrow('金额要大于 0');
    expect(pendingIds()).toEqual([id]);
    expect(L.getTransaction(tx.id)).toMatchObject({ amount: toMinor(30), version: 1 });
  });
  it('日期不合法的提议确认被拒绝，提议仍在草稿箱', () => {
    const { L, tx, propose, pendingIds } = setup();
    const id = propose({ date: '2026-13-40' });
    expect(() => L.confirmDraft(id)).toThrow('日期格式不对');
    expect(pendingIds()).toEqual([id]);
    expect(L.getTransaction(tx.id)).toMatchObject({ date: '2026-12-03', version: 1 });
  });
  it('改到别的账本的账户的提议确认被拒绝，提议仍在草稿箱', () => {
    const { env, L, card, tx, propose, pendingIds } = setup();
    const bob = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    const foreign = bob.addAccount({ name: '别人的卡', type: 'debit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const id = propose({ accountId: foreign });
    expect(() => L.confirmDraft(id)).toThrow('请选择账户');
    expect(pendingIds()).toEqual([id]);
    expect(L.getTransaction(tx.id)).toMatchObject({ accountId: card, version: 1 });
  });
  it('改账户的提议确认后，交易币种与新账户一致', () => {
    const { L, tx, propose, pendingIds } = setup();
    const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD', openingBalance: 0 }).data!.id;
    const id = propose({ accountId: usd });
    expect(L.confirmDraft(id).ok).toBe(true);
    expect(L.getTransaction(tx.id)).toMatchObject({ accountId: usd, currency: 'USD', version: 2 });
    expect(pendingIds()).toEqual([]);
  });
  it('改了已对上交易金额的提议确认后，那期的核对结果按新金额重算', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const sub = L.addSubscription({ name: 'B站大会员', amount: toMinor(15), currency: 'CNY', accountId: card, startDate: '2026-12-03', cycle: { unit: 'month', every: 1 } }).data!;
    const view = () => L.subscriptionDetail(sub.id)!.periods.find((x) => x.due === '2026-12-03')!;
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(15), accountId: card, merchantName: 'B站大会员', date: '2026-12-03' }).data!;
    expect(view().label).toBe('已对上');
    const id = L.proposeModify('ai', tx.id, { amount: toMinor(25) }, '').data!.id;
    expect(L.confirmDraft(id).ok).toBe(true);
    expect([view().matchedTxId, view().actual, view().label]).toEqual([tx.id, toMinor(25), '金额变化 ¥15.00 → ¥25.00']);
  });
});

describe('删除分类：还在用就要求先选迁移目标，删除后导出的备份能恢复', () => {
  const setup = () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY', openingBalance: 0 }).data!.id;
    const cat = L.addCategory({ name: '咖啡' }).data!.id;
    const other = L.addCategory({ name: '杂项' }).data!.id;
    const catIds = () => L.listCategories().map((c) => c.id);
    const rejection = (id: string) => {
      try {
        L.deleteCategory(id);
      } catch (e) {
        if (e instanceof RuleError) return { status: e.status, message: e.message };
        throw e;
      }
      return null;
    };
    const subOn = (categoryId: string) => L.addSubscription({ name: '咖啡月卡', amount: toMinor(30), currency: 'CNY', accountId: card, startDate: '2026-12-20', cycle: { unit: 'month', every: 1 }, categoryId }).data!;
    // 确认草稿时把分类改成 categoryId，学到「面包房 → categoryId」的规则；生成的交易改到别的分类，不占引用
    const ruleOn = (categoryId: string) => {
      L.addMerchant({ name: '面包房' });
      const d = L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', amount: toMinor(12), accountId: card, merchantName: '面包房' }).data!;
      expect(L.confirmDraft(d.id, { categoryId }).ok).toBe(true);
      const tx = L.listTransactions({}).find((x) => x.merchantName === '面包房')!;
      L.editTransaction(tx.id, { categoryId: other }, tx.version);
    };
    const rulesOf = (L2: typeof L) => L2.exportAll().data.categoryRules.map((r) => r.categoryId);
    return { env, L, card, cat, other, catIds, rejection, subOn, ruleOn, rulesOf };
  };

  // P2 工单 05 起「在用即拒绝」改为「先选目标迁移」：在用且没给目标时不删，返回 ok:false 与各类数量（不再抛 422）
  it('被交易使用的分类没给目标时不删，提示写明分类名和交易数量，分类还在', () => {
    const { L, card, cat, catIds } = setup();
    L.addTransaction({ kind: 'expense', amount: toMinor(20), accountId: card, merchantName: '星巴克', categoryId: cat });
    L.addTransaction({ kind: 'expense', amount: toMinor(25), accountId: card, merchantName: '瑞幸', categoryId: cat });
    expect(L.deleteCategory(cat)).toMatchObject({ ok: false, message: '分类「咖啡」还有 2 条交易在用，请选一个分类把它们迁过去再删除' });
    expect(catIds()).toContain(cat);
  });
  it('有子分类的分类删除被拒绝（422），提示写明子分类数量', () => {
    const { L, cat, rejection } = setup();
    L.addCategory({ name: '手冲', parentId: cat });
    expect(rejection(cat)).toEqual({ status: 422, message: '「咖啡」下还有 1 个子分类，先把它们移到别的大类或删除' });
  });
  it('被订阅使用的分类没给目标时不删，提示写明订阅数量', () => {
    const { L, cat, subOn } = setup();
    subOn(cat);
    expect(L.deleteCategory(cat)).toMatchObject({ ok: false, message: '分类「咖啡」还有 1 个订阅在用，请选一个分类把它们迁过去再删除' });
  });
  it('同时被几类记录使用时，提示逐类列出数量', () => {
    const { L, card, cat, subOn, ruleOn } = setup();
    L.addTransaction({ kind: 'expense', amount: toMinor(20), accountId: card, merchantName: '星巴克', categoryId: cat });
    subOn(cat);
    ruleOn(cat);
    expect(L.deleteCategory(cat)).toMatchObject({ ok: false, message: '分类「咖啡」还有 1 条交易、1 个订阅、1 条规则在用，请选一个分类把它们迁过去再删除' });
  });
  it('只被商户默认分类使用的分类直接删除：商户的分类清空；被分类规则使用时要先选迁移目标', () => {
    const { L, cat, catIds, ruleOn, rulesOf } = setup();
    L.addMerchant({ name: '咖啡馆', categoryId: cat });
    ruleOn(cat);
    expect(rulesOf(L)).toEqual([cat]);
    expect(L.deleteCategory(cat)).toMatchObject({ ok: false, data: { usage: { transactions: 0, subscriptions: 0, rules: 1 } } });
    expect(rulesOf(L)).toEqual([cat]);
    const only = L.addCategory({ name: '只给商户用' }).data!.id;
    L.addMerchant({ name: '茶馆', categoryId: only });
    expect(L.deleteCategory(only).ok).toBe(true);
    expect(catIds()).not.toContain(only);
    expect(L.listMerchants().find((m) => m.name === '茶馆')!.categoryId).toBeNull();
  });
  it('没人用的分类直接删除', () => {
    const { L, cat, catIds } = setup();
    expect(L.deleteCategory(cat).ok).toBe(true);
    expect(catIds()).not.toContain(cat);
  });
  it('把交易和订阅的分类改走后，同一个分类可以删除', () => {
    const { L, card, cat, other, catIds, subOn } = setup();
    const tx = L.addTransaction({ kind: 'expense', amount: toMinor(20), accountId: card, merchantName: '星巴克', categoryId: cat }).data!;
    const sub = subOn(cat);
    expect(L.deleteCategory(cat).ok).toBe(false);
    L.editTransaction(tx.id, { categoryId: other }, tx.version);
    L.updateSubscription(sub.id, { categoryId: other }, sub.version);
    expect(L.deleteCategory(cat).ok).toBe(true);
    expect(catIds()).not.toContain(cat);
  });
  it('往返：没给目标时不删、迁到「杂项」后删除，导出的备份能在空账号恢复，规则、订阅、商户的分类与导出前一致', () => {
    const { env, L, cat, other, subOn, ruleOn, rulesOf } = setup();
    L.addMerchant({ name: '咖啡馆', categoryId: cat });
    ruleOn(cat);
    subOn(cat);
    expect(L.deleteCategory(cat)).toMatchObject({ ok: false, message: '分类「咖啡」还有 1 个订阅、1 条规则在用，请选一个分类把它们迁过去再删除' });
    expect(L.deleteCategory(cat, other).ok).toBe(true);

    const target = createTestEnv('2026-12-05', { db: env.db, username: 'bob' }).ledger;
    expect(target.restoreAll(L.exportAll()).ok).toBe(true);
    // 恢复后 id 全部重新生成，按名称比较
    const view = (X: typeof L) => {
      const name = new Map(X.listCategories().map((c) => [c.id, c.name]));
      const n = (id: string | null) => (id ? (name.get(id) ?? '<缺失>') : null);
      return {
        subs: X.listSubscriptions().map((s) => [s.name, n(s.categoryId)]),
        merchants: X.listMerchants().map((m) => [m.name, n(m.categoryId)]).sort(),
        rules: rulesOf(X).map((c) => n(c as string | null)),
      };
    };
    expect(view(L)).toEqual({ subs: [['咖啡月卡', '杂项']], merchants: [['咖啡馆', '杂项'], ['面包房', null]], rules: ['杂项'] });
    expect(view(target)).toEqual(view(L));
  });
});

describe('修改转账：补填到账金额、拒绝改到已归档账户', () => {
  const setup = () => {
    const L = createTestEnv('2026-12-05').ledger;
    const add = (name: string, currency: 'CNY' | 'USD') => L.addAccount({ name, type: 'debit', currency, openingBalance: 0, openingDate: '2026-12-01' }).data!.id;
    const a = { cash: add('现金', 'CNY'), card: add('储蓄卡', 'CNY'), usd: add('美元卡', 'USD'), old: add('旧卡', 'CNY') };
    L.archiveAccount(a.old);
    const balance = (id: string) => L.listAccounts({ includeArchived: true }).find((x) => x.id === id)!.balance;
    const ruleOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        if (e instanceof RuleError) return { message: e.message, field: e.field };
        throw e;
      }
      return null;
    };
    const cross = () => L.addTransaction({ kind: 'transfer', amount: toMinor(71.3), accountId: a.cash, toAccountId: a.usd, toAmount: toMinor(10, 'USD'), date: '2026-12-02' }).data!;
    const same = () => L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.cash, toAccountId: a.card, date: '2026-12-02' }).data!;
    return { L, a, balance, ruleOf, cross, same };
  };
  it('跨币种转账改金额并同时给出到账金额，保存成功，两个账户余额按新值计算', () => {
    const { L, a, balance, cross } = setup();
    const tx = cross();
    expect(L.editTransaction(tx.id, { amount: toMinor(142.6), toAmount: toMinor(20, 'USD') }, tx.version).ok).toBe(true);
    expect([balance(a.cash), balance(a.usd)]).toEqual([-toMinor(142.6), toMinor(20, 'USD')]);
  });
  it('跨币种转账只改日期和备注（表单照样带上原金额）不需要到账金额', () => {
    const { L, a, balance, cross } = setup();
    const tx = cross();
    expect(L.editTransaction(tx.id, { date: '2026-12-03', amount: tx.amount, note: '换汇' }, tx.version).ok).toBe(true);
    expect(L.getTransaction(tx.id)).toMatchObject({ date: '2026-12-03', note: '换汇', toAmount: toMinor(10, 'USD') });
    expect(balance(a.usd)).toBe(toMinor(10, 'USD'));
  });
  it('跨币种转账改了金额、到账金额清空（表单发 null）时被拒绝，字段为 toAmount', () => {
    const { L, ruleOf, cross } = setup();
    const tx = cross();
    expect(ruleOf(() => L.editTransaction(tx.id, { amount: toMinor(100), toAmount: null }, tx.version))).toMatchObject({ field: 'toAmount' });
  });
  it('把转出账户改成已归档账户被拒绝，提示与新建转账相同，字段为 accountId，交易不变', () => {
    const { L, a, ruleOf, same } = setup();
    const tx = same();
    const fromNew = ruleOf(() => L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.old, toAccountId: a.card, date: '2026-12-02' }));
    expect(ruleOf(() => L.editTransaction(tx.id, { accountId: a.old }, tx.version))).toEqual({ message: '「旧卡」已归档，不能再记账', field: 'accountId' });
    expect(fromNew).toEqual({ message: '「旧卡」已归档，不能再记账', field: 'accountId' });
    expect(L.getTransaction(tx.id)).toMatchObject({ accountId: a.cash, version: 1 });
  });
  it('把转入账户改成已归档账户被拒绝，字段为 toAccountId', () => {
    const { L, a, ruleOf, same } = setup();
    const tx = same();
    expect(ruleOf(() => L.editTransaction(tx.id, { toAccountId: a.old }, tx.version))).toEqual({ message: '「旧卡」已归档，不能再记账', field: 'toAccountId' });
    expect(L.getTransaction(tx.id)).toMatchObject({ toAccountId: a.card, version: 1 });
  });
  it('改到已归档账户的修改提议确认被拒绝，提议留在草稿箱，交易不变', () => {
    const { L, a, same } = setup();
    const tx = same();
    const card2 = L.addAccount({ name: '工资卡', type: 'debit', currency: 'CNY', openingBalance: 0, openingDate: '2026-12-01' }).data!.id;
    const id = L.proposeModify('ai', tx.id, { accountId: card2 }, '').data!.id;
    L.archiveAccount(card2);
    expect(() => L.confirmDraft(id)).toThrow('「工资卡」已归档，不能再记账');
    expect(L.listDrafts('all').map((d) => d.id)).toEqual([id]);
    expect(L.getTransaction(tx.id)).toMatchObject({ accountId: a.cash, version: 1 });
  });
  it('转账本来就在已归档账户上时，只改备注照常保存', () => {
    const { L, a } = setup();
    L.unarchiveAccount(a.old);
    const tx = L.addTransaction({ kind: 'transfer', amount: toMinor(100), accountId: a.old, toAccountId: a.card, date: '2026-12-02' }).data!;
    L.archiveAccount(a.old);
    // 带上原来的两个账户（调用方回传未改动的字段），账户没变就不按归档拒绝
    expect(L.editTransaction(tx.id, { accountId: a.old, toAccountId: a.card, amount: tx.amount, note: '旧账' }, tx.version).ok).toBe(true);
  });
});
