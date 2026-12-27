// P1 验收标准中原型场景之外的服务层行为（内存 SQLite）。
import { describe, expect, it } from 'vitest';
import { toMinor } from '../shared/money.ts';
import { RuleError } from '../server/services/errors.ts';
import { LedgerService } from '../server/services/ledger.ts';
import { reminders } from '../server/db/schema.ts';
import { createUserWithLedger } from '../server/services/users.ts';
import type { StandardRow } from '../server/domain/types.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';
import { createSeedEnv } from './fixtures/prototype-seed.ts';

function ruleOf(fn: () => unknown): { message: string; field?: string } {
  try {
    fn();
  } catch (e) {
    if (e instanceof RuleError) return { message: e.message, field: e.field };
    throw e;
  }
  throw new Error('expected a RuleError');
}
function basicAccounts(env: TestEnv) {
  const L = env.ledger;
  const id = (x: { data?: { id: string } }) => x.data!.id;
  return {
    cash: id(L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' })),
    card: id(L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123' })),
    usd: id(L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD' })),
    alipay: id(L.addAccount({ name: '支付宝余额', type: 'platform', currency: 'CNY' })),
  };
}
let seq = 0;
function row(o: Partial<StandardRow> & { amount: number; counterparty: string }): StandardRow {
  seq += 1;
  return { line: seq, time: '2026-12-03 10:00:00', direction: '支出', goods: '', payMethod: '余额', status: '交易成功', platformTxId: `T${seq}`, merchantOrderId: `M${seq}`, txType: '', note: '', raw: { 原文: `第 ${seq} 行` }, ...o };
}

/** 来源记录的全部字段：名称、类型、币种、卡号后四位、归档，加上标识、排序、版本等内部字段 */
const SOURCE_KEYS = ['id', 'ledgerId', 'name', 'type', 'currency', 'last4', 'archived', 'sort', 'version', 'createdAt'];
/** 订阅记录的全部字段：没有匹配关键词、金额容差、提前 / 延后 / 宽限天数 */
const SUB_KEYS = [
  'id', 'ledgerId', 'name', 'icon', 'amount', 'currency', 'accountId', 'cycleUnit', 'cycleEvery', 'startDate', 'anchorDay', 'trackFrom', 'trialEnd', 'trialAmount',
  'status', 'endsOn', 'categoryId', 'autoPost', 'autoPostFrom', 'remindDays', 'note', 'version', 'createdAt',
];

describe('账户与记账', () => {
  it('来源只有名称、类型、币种、卡号后四位和归档，不带余额、期初、校准、还款日', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const card = env.ledger.listAccounts().find((x) => x.id === a.card)!;
    expect(card).toMatchObject({ name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123', archived: false });
    expect(Object.keys(card).sort()).toEqual([...SOURCE_KEYS, 'typeLabel'].sort());
  });
  it('新建、编辑来源只接受保留字段：传入余额、期初、还款日被忽略', () => {
    const L = createTestEnv().ledger;
    const extra = { openingBalance: toMinor(-500), openingDate: '2026-12-01', repaymentDay: 31, lastCalibratedOn: '2026-12-01' };
    const added = L.addAccount({ name: '花呗', type: 'credit_line', currency: 'CNY', ...extra } as never);
    expect(added.ok).toBe(true);
    const edited = L.updateAccount(added.data!.id, { name: '花呗 2', last4: '8888', ...extra } as never, added.data!.version);
    expect(edited.ok).toBe(true);
    // 新建、编辑返回的记录与列表里的来源都只有保留字段：多传的字段没有被存下
    expect(Object.keys(added.data!).sort()).toEqual([...SOURCE_KEYS].sort());
    expect(Object.keys(edited.data!).sort()).toEqual([...SOURCE_KEYS].sort());
    const acc = L.listAccounts().find((x) => x.id === added.data!.id)!;
    expect(acc).toMatchObject({ name: '花呗 2', type: 'credit_line', last4: '8888' });
    expect(Object.keys(acc).sort()).toEqual([...SOURCE_KEYS, 'typeLabel'].sort());
  });
  const invalidNames = [
    ...[123, 0, false, ['现金'], {}, { trim: () => 'x' }, null].map((name) => ({ label: name, name })),
    { label: '空字符串', name: '' },
    { label: '纯空格', name: '   ' },
    { label: 'U+200B', name: '\u200b' },
    { label: 'U+200B、U+200C、U+200D、U+2060', name: '\u200b\u200c\u200d\u2060' },
    { label: '空格夹 U+200B', name: ' \u200b ' },
    { label: 'U+FE0F', name: '\ufe0f' },
    { label: 'U+0001', name: '\u0001' },
    { label: 'U+0008', name: '\u0008' },
    { label: 'U+007F', name: '\u007f' },
    { label: 'U+0085', name: '\u0085' },
    { label: 'U+FFF9', name: '\ufff9' },
    { label: 'U+FFFA', name: '\ufffa' },
    { label: 'U+FFFB', name: '\ufffb' },
    { label: 'U+070F', name: '\u070f' },
    { label: '格式字符与空格、零宽字符、控制字符混排', name: '\ufff9 \ufffa\u200b\ufffb\u0001\u070f' },
    { label: 'U+200B、U+0001', name: '\u200b\u0001' },
    { label: 'U+200B、空格、U+007F', name: '\u200b \u007f' },
  ];
  it.each([...invalidNames, { label: 'undefined', name: undefined }])('账户名称：新增时拒绝 $label，不写入账户', ({ name }) => {
    const L = createTestEnv().ledger;
    expect(ruleOf(() => L.addAccount({ name: name as never, type: 'cash', currency: 'CNY' }))).toEqual({ message: '请填写名称', field: 'name' });
    expect(L.listAccounts()).toEqual([]);
  });
  it.each(invalidNames)('账户名称：修改时拒绝 $label，保留原记录和版本号', ({ name }) => {
    const L = createTestEnv().ledger;
    const a = L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' }).data!;
    const before = L.listAccounts();
    expect(ruleOf(() => L.updateAccount(a.id, { name: name as never }, a.version))).toEqual({ message: '请填写名称', field: 'name' });
    expect(L.listAccounts()).toEqual(before);
  });
  const familyEmoji = '👨\u200d👩\u200d👧';
  const persian = 'می\u200cخواهم';
  it.each([
    ['U+200D 家庭 emoji 改为 U+200C 波斯文', familyEmoji, persian],
    ['U+200C 波斯文改为 U+200D 家庭 emoji', persian, familyEmoji],
    ['可见符号 U+06DD 改为现金', '\u06dd', '现金'],
    ['现金改为可见符号 U+06DD', '现金', '\u06dd'],
  ])('账户名称：新增和修改时原样保留格式字符（%s）', (_, name, nextName) => {
    const L = createTestEnv().ledger;
    const a = L.addAccount({ name, type: 'cash', currency: 'CNY' }).data!;
    expect(L.listAccounts()[0].name).toBe(name);
    L.updateAccount(a.id, { name: nextName }, a.version);
    expect(L.listAccounts()[0].name).toBe(nextName);
  });
  it('账户名称：新增和修改去掉首尾空白，只改类型时保留名称', () => {
    const L = createTestEnv().ledger;
    const a = L.addAccount({ name: ' 现金 ', type: 'cash', currency: 'CNY' }).data!;
    expect(a.name).toBe('现金');
    expect(L.updateAccount(a.id, { name: ' 零钱 2 ' }).data?.name).toBe('零钱 2');
    expect(L.updateAccount(a.id, { type: 'debit' }).data).toMatchObject({ name: '零钱 2', type: 'debit' });
  });
  describe('分类、商户、订阅的名称与账户名称同一条规则', () => {
    function setup() {
      const L = createTestEnv().ledger;
      const card = L.addAccount({ name: '信用卡', type: 'credit', currency: 'CNY' }).data!.id;
      const category = L.addCategory({ name: '宠物' }).data!.id;
      const merchant = L.addMerchant({ name: '美团', aliases: ['美团买菜'] }).id;
      const aliasId = L.listMerchants()[0].aliases[0].id;
      const subInput = { name: 'iCloud', amount: 2100, currency: 'CNY' as const, accountId: card, startDate: '2026-12-20', cycle: { unit: 'month' as const, every: 1 } };
      const sub = L.addSubscription(subInput).data!;
      let key = 0;
      const meta = () => ({ idempotencyKey: `name-rule-${(key += 1)}`, sourceNote: '名称规则', tokenName: '测试令牌' });
      return { L, card, category, merchant, aliasId, subInput, sub, meta };
    }
    type Fixture = ReturnType<typeof setup>;
    const state = ({ L }: Fixture) => ({ categories: L.listCategories(), merchants: L.listMerchants(), subscriptions: L.listSubscriptions(), drafts: L.listDrafts() });
    const merchantOf = ({ L }: Fixture, id: string) => L.listMerchants().find((m) => m.id === id)!;
    const draftPayload = ({ L }: Fixture, r: { data?: { draftIds: string[] } }) => L.listDrafts().find((d) => d.id === r.data!.draftIds[0])!.payload as { name?: string; after?: { name?: string } };
    const nameRequired = { message: '请填写名称', field: 'name' };
    /** save 用给定名称走一遍入口，返回存下的名称；partial 的入口只改传入的字段，undefined 表示不改名称 */
    const entries: { entry: string; error: { message: string; field: string }; partial?: true; save: (f: Fixture, name: unknown) => string | undefined }[] = [
      { entry: '新增分类', error: nameRequired, save: (f, name) => {
        const id = f.L.addCategory({ name: name as never }).data!.id;
        return f.L.listCategories().find((c) => c.id === id)!.name;
      } },
      { entry: '分类改名', error: nameRequired, save: (f, name) => {
        f.L.renameCategory(f.category, name as never);
        return f.L.listCategories().find((c) => c.id === f.category)!.name;
      } },
      { entry: '商户改名', error: nameRequired, save: (f, name) => {
        f.L.renameMerchant(f.merchant, name as never);
        return merchantOf(f, f.merchant).name;
      } },
      { entry: '商户加别名', error: { message: '请填写别名', field: 'alias' }, save: (f, name) => {
        const id = f.L.addMerchantAlias(f.merchant, name as never).data!.id;
        return merchantOf(f, f.merchant).aliases.find((a) => a.id === id)!.alias;
      } },
      { entry: '拆出别名', error: nameRequired, save: (f, name) => merchantOf(f, f.L.splitMerchant(f.merchant, { aliasId: f.aliasId, name: name as never, moveTransactions: false }).data!.id).name },
      { entry: '新增订阅', error: nameRequired, save: (f, name) => f.L.addSubscription({ ...f.subInput, name: name as never }).data!.name },
      { entry: '修改订阅', error: nameRequired, partial: true, save: (f, name) => f.L.updateSubscription(f.sub.id, { name: name as never }, f.sub.version).data!.name },
      { entry: 'AI 订阅草稿', error: nameRequired, save: (f, name) =>
        draftPayload(f, f.L.submitAiSubscriptionDraft(f.meta(), { name: name as never, amount: 21, accountId: f.card, cycleUnit: 'month', startDate: '2026-12-20' })).name },
      { entry: 'AI 订阅修改提议', error: nameRequired, partial: true, save: (f, name) =>
        draftPayload(f, f.L.proposeAiModify(f.meta(), { targetType: 'subscription', targetId: f.sub.id, changes: { name } })).after!.name },
    ];
    it.each(entries)('$entry：拒绝账户名称拒绝的值，不写入', ({ error, partial, save }) => {
      const f = setup();
      const before = state(f);
      for (const { label, name } of [...invalidNames, ...(partial ? [] : [{ label: 'undefined', name: undefined }])]) {
        expect(ruleOf(() => save(f, name)), typeof label === 'string' ? label : JSON.stringify(label)).toEqual(error);
      }
      expect(state(f)).toEqual(before);
    });
    const validNames = [['U+200D 家庭 emoji', familyEmoji], ['U+200C 波斯文', persian], ['可见符号 U+06DD', '\u06dd']];
    it.each(entries.flatMap(({ entry, save }) => validNames.map(([label, name]) => ({ entry, save, label, name }))))('$entry：接受账户名称接受的 $label，原样保存', ({ save, name }) => {
      expect(save(setup(), name)).toBe(name);
    });
  });
  const invalidTypes = ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__', 'unknown', '', null, 1, ['cash']].map((type) => ({ type }));
  it.each([...invalidTypes, { type: undefined }])('账户类型：新增时拒绝 %j，不写入账户', ({ type }) => {
    const L = createTestEnv().ledger;
    expect(ruleOf(() => L.addAccount({ name: '现金', type: type as never, currency: 'CNY' })).field).toBe('type');
    expect(L.listAccounts()).toEqual([]);
  });
  it.each(invalidTypes)('账户类型：修改时拒绝 %j，保留原记录和版本号', ({ type }) => {
    const L = createTestEnv().ledger;
    const a = L.addAccount({ name: '现金', type: 'cash', currency: 'CNY' }).data!;
    const before = L.listAccounts();
    expect(ruleOf(() => L.updateAccount(a.id, { name: '零钱', type: type as never }, a.version)).field).toBe('type');
    expect(L.listAccounts()).toEqual(before);
  });
  it('账户类型：新增和修改接受五种合法类型，只改名称时保留类型', () => {
    const L = createTestEnv().ledger;
    const a = L.addAccount({ name: '原账户', type: 'platform', currency: 'CNY' }).data!;
    for (const type of ['cash', 'debit', 'credit', 'credit_line', 'platform'] as const) {
      expect(L.addAccount({ name: type, type, currency: 'CNY' }).data?.type).toBe(type);
      expect(L.updateAccount(a.id, { type }).data?.type).toBe(type);
    }
    expect(L.updateAccount(a.id, { name: '支付宝' }).data).toMatchObject({ name: '支付宝', type: 'platform' });
  });
  it('记一笔：金额为 0 被拒绝，并指出字段', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    expect(ruleOf(() => L.addTransaction({ kind: 'expense', amount: 0, accountId: a.cash, merchantName: '午饭' }))).toEqual({ message: '金额要大于 0', field: 'amount' });
  });
  it('记一笔只能是支出或收入：转账、余额调整、退款都被拒绝，什么也不写', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    for (const kind of ['transfer', 'adjustment', 'refund']) {
      expect(ruleOf(() => L.addTransaction({ kind: kind as 'expense', amount: 100, accountId: a.cash, merchantName: '某处' }))).toEqual({ message: '记一笔只能选支出或收入', field: 'kind' });
    }
    expect(L.listTransactions({})).toEqual([]);
    expect(L.addTransaction({ kind: 'income', amount: 100, accountId: a.cash, merchantName: '工资' }).ok).toBe(true);
    expect(L.addTransaction({ kind: 'expense', amount: 100, accountId: a.cash, merchantName: '午饭' }).ok).toBe(true);
  });
  it('外币消费同时有原币金额与折合人民币金额', () => {
    const env = createTestEnv();
    env.setRate('USD', '2026-12-05', 7.2);
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addTransaction({ kind: 'expense', amount: toMinor(144), accountId: a.card, merchantName: 'Steam', original: { amount: toMinor(20, 'USD'), currency: 'USD' } });
    L.addTransaction({ kind: 'expense', amount: toMinor(10, 'USD'), accountId: a.usd, merchantName: 'GitHub' });
    const [x, y] = L.listTransactions({});
    expect([x, y].map((t) => [t.merchantName, t.amountCNY, t.originalAmount ?? t.amount, t.originalCurrency ?? t.currency])).toEqual(
      expect.arrayContaining([['Steam', 14400, 2000, 'USD'], ['GitHub', 7200, 1000, 'USD']]),
    );
  });
  it('修改与删除交易；带版本号改账时版本不符被拒绝', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    const t = L.addTransaction({ kind: 'expense', amount: 1000, accountId: a.cash, merchantName: '午饭' }).data!;
    L.editTransaction(t.id, { note: '和同事' }, 1);
    expect(ruleOf(() => L.editTransaction(t.id, { note: '又改' }, 1)).message).toBe('这条记录刚被别处改过，请刷新后再改');
    expect(L.deleteTransaction(t.id).ok).toBe(true);
    expect(L.listTransactions({})).toEqual([]);
  });
  it('交易可按关键词、日期、账户、分类（含一级）、商户、金额范围组合筛选；无结果为空', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    const coffee = L.categoryIdByKey('food-coffee')!;
    L.addTransaction({ kind: 'expense', amount: 3600, accountId: a.cash, merchantName: '瑞幸咖啡', categoryId: coffee, date: '2026-12-01', note: '拿铁' });
    L.addTransaction({ kind: 'expense', amount: 12900, accountId: a.card, merchantName: '京东', categoryId: L.categoryIdByKey('shopping-online')!, date: '2026-12-03' });
    L.addTransaction({ kind: 'expense', amount: 1500, accountId: a.cash, merchantName: '瑞幸咖啡', categoryId: coffee, date: '2026-12-04' });
    const names = (q: Parameters<typeof L.listTransactions>[0]) => L.listTransactions(q).map((t) => `${t.merchantName}${t.amount}`);
    expect(names({ keyword: '拿铁' })).toEqual(['瑞幸咖啡3600']);
    expect(names({ from: '2026-12-02', to: '2026-12-03' })).toEqual(['京东12900']);
    expect(names({ accountIds: [a.card] })).toEqual(['京东12900']);
    expect(names({ categoryId: L.categoryIdByKey('food')! })).toEqual(['瑞幸咖啡1500', '瑞幸咖啡3600']);
    const m = L.merchantFor('瑞幸咖啡')!;
    expect(names({ merchantId: m.id, min: 2000 })).toEqual(['瑞幸咖啡3600']);
    expect(names({ min: 1000, max: 2000 })).toEqual(['瑞幸咖啡1500']);
    expect(names({ keyword: '不存在' })).toEqual([]);
  });
  it('账户可归档与恢复；有待确认草稿用到时归档被拒绝并说明原因', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    expect(ruleOf(() => L.archiveAccount(env.acc.alipay)).message).toMatch(/^还有 \d+ 条草稿用到「支付宝」，先处理完再归档$/);
    expect(L.archiveAccount(env.acc.cash).message).toBe('已归档「现金」，历史记录保留');
    expect(L.listAccounts().some((x) => x.id === env.acc.cash)).toBe(false);
    expect(L.listAccounts({ includeArchived: true }).find((x) => x.id === env.acc.cash)!.archived).toBe(true);
    expect(ruleOf(() => L.addTransaction({ kind: 'expense', amount: 100, accountId: env.acc.cash, merchantName: 'x' })).message).toBe('「现金」已归档，不能再记账');
    L.unarchiveAccount(env.acc.cash);
    expect(L.listAccounts().some((x) => x.id === env.acc.cash)).toBe(true);
  });
});

describe('账单导入', () => {
  it('同一份账单导入两次：第二次 0 条进草稿箱，全部计为已导入过', () => {
    const env = createTestEnv();
    basicAccounts(env);
    const rows = [row({ amount: 1000, counterparty: '美团外卖' }), row({ amount: 2000, counterparty: '盒马' }), row({ amount: 500, counterparty: '一卡通', status: '交易关闭' })];
    const first = env.ledger.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
    expect(first.data).toMatchObject({ draftCount: 2, skippedClosed: 1, skippedDuplicate: 0 });
    const second = env.ledger.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
    expect(second.data).toMatchObject({ draftCount: 0, skippedClosed: 1, skippedDuplicate: 2 });
    // 预览只试算，不写入
    expect(env.ledger.previewRows('alipay', rows)).toMatchObject({ rowCount: 3, toDrafts: 0, skippedClosed: 1, skippedDuplicate: 2, needsManual: 0 });
  });
  it('预览带出最多 8 条将进草稿箱的交易（商户、金额、币种、日期、收支方向），按账单原顺序，跳过的行不算', () => {
    const env = createTestEnv();
    basicAccounts(env);
    const L = env.ledger;
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'old.csv', rows: [row({ amount: 100, counterparty: '旧账', platformTxId: 'OLD-1' })] });
    const rows = [
      row({ time: '2026-12-01 09:00:00', amount: 1000, counterparty: '商户1' }),
      row({ amount: 500, counterparty: '一卡通', status: '交易关闭' }),
      row({ time: '2026-12-02 09:00:00', amount: 3000, counterparty: '退款方', direction: '收入' }),
      row({ amount: 5000, counterparty: '余额宝', direction: '不计收支', goods: '余额宝-单次转入' }),
      row({ amount: 100, counterparty: '旧账', platformTxId: 'OLD-1' }),
      ...[3, 4, 5, 6, 7, 8, 9, 10].map((n) => row({ time: `2026-12-${String(n).padStart(2, '0')} 09:00:00`, amount: n * 100, counterparty: `商户${n}` })),
    ];
    const p = L.previewRows('alipay', rows);
    expect(p.toDrafts).toBe(10);
    expect(p.sample).toEqual([
      { merchantName: '商户1', amount: 1000, currency: 'CNY', date: '2026-12-01', kind: 'expense' },
      { merchantName: '退款方', amount: 3000, currency: 'CNY', date: '2026-12-02', kind: 'income' },
      { merchantName: '商户3', amount: 300, currency: 'CNY', date: '2026-12-03', kind: 'expense' },
      { merchantName: '商户4', amount: 400, currency: 'CNY', date: '2026-12-04', kind: 'expense' },
      { merchantName: '商户5', amount: 500, currency: 'CNY', date: '2026-12-05', kind: 'expense' },
      { merchantName: '商户6', amount: 600, currency: 'CNY', date: '2026-12-06', kind: 'expense' },
      { merchantName: '商户7', amount: 700, currency: 'CNY', date: '2026-12-07', kind: 'expense' },
      { merchantName: '商户8', amount: 800, currency: 'CNY', date: '2026-12-08', kind: 'expense' },
    ]);
  });
  it('整份账单都被跳过时，预览的交易样例为空', () => {
    const env = createTestEnv();
    basicAccounts(env);
    const rows = [row({ amount: 500, counterparty: '一卡通', status: '交易关闭' }), row({ amount: 5000, counterparty: '余额宝', direction: '不计收支', goods: '余额宝-单次转入' })];
    const p = env.ledger.previewRows('alipay', rows);
    expect(p.toDrafts).toBe(0);
    expect(p.sample).toEqual([]);
  });
  it('入账后保留平台交易单号、商户单号、交易对方、付款方式原文、状态原文和原始行', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addMerchant({ name: '美团外卖', categoryId: L.categoryIdByKey('food-delivery') });
    L.mapPayMethod('alipay', '余额', a.alipay);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row({ amount: 1000, counterparty: '美团外卖', platformTxId: 'P-1', merchantOrderId: 'MO-1' })] });
    L.confirmAllClean();
    const t = L.getTransaction(L.listTransactions({})[0].id)!;
    expect(t).toMatchObject({ platform: 'alipay', platformTxId: 'P-1', merchantOrderId: 'MO-1', counterparty: '美团外卖', payMethodRaw: '余额', statusRaw: '交易成功', source: 'alipay' });
    expect(t.rawRow).toMatchObject({ 原文: expect.any(String) });
  });
  it('未对应的付款方式选择账户后，同批与以后导入的同名付款方式自动对上', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row({ amount: 1000, counterparty: '美团外卖', payMethod: '花呗' }), row({ amount: 2000, counterparty: '美团外卖', payMethod: '花呗' })] });
    expect(L.unmappedPayMethods()).toEqual([{ platform: 'alipay', raw: '花呗', count: 2 }]);
    expect(L.mapPayMethod('alipay', '花呗', a.card).message).toBe('已记住：支付宝「花呗」→ 招行信用卡，2 条草稿已更新');
    expect(L.draftSummary().unmapped).toBe(0);
    L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'b.csv', rows: [row({ amount: 3000, counterparty: '美团外卖', payMethod: '花呗' })] });
    expect(L.draftSummary()).toMatchObject({ total: 3, unmapped: 0 });
  });
  it('信用卡还款、充值提现、余额宝转入转出、自己账户互转直接跳过并计数；转给他人的钱仍按支出进草稿箱', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    L.mapPayMethod('alipay', '余额', a.alipay);
    const rows = [
      row({ amount: 5000, counterparty: '余额宝', direction: '不计收支', goods: '余额宝-单次转入' }),
      row({ amount: 3000, counterparty: '余额宝', direction: '不计收支', goods: '余额宝-转出到余额' }),
      row({ amount: 260000, counterparty: '招商银行', direction: '不计收支', status: '还款成功', goods: '信用卡还款' }),
      row({ amount: 10000, counterparty: '', direction: '不计收支', status: '充值成功', goods: '账户充值' }),
      row({ amount: 20000, counterparty: '', direction: '不计收支', status: '提现成功', goods: '余额提现' }),
      row({ amount: 40000, counterparty: '本人', direction: '不计收支', status: '转账成功', goods: '转账到银行卡' }),
      row({ amount: 350000, counterparty: '房东', direction: '支出', goods: '转账', txType: '转账' }),
      row({ amount: 500, counterparty: '一卡通', status: '交易关闭' }),
    ];
    expect(L.previewRows('alipay', rows)).toMatchObject({ rowCount: 8, toDrafts: 1, skippedClosed: 1, skippedNonConsumption: 6, skippedDuplicate: 0, needsManual: 0 });
    const res = L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows, skippedMalformed: 2 });
    expect(res.data).toMatchObject({ draftCount: 1, skippedClosed: 1, skippedNonConsumption: 6, skippedDuplicate: 0, skippedMalformed: 2 });
    expect(res.message).toBe('已导入「a.csv」：1 条进入草稿箱，跳过 1 笔交易关闭、6 笔非消费流水、2 行格式不对');
    const drafts = L.listDrafts('all');
    expect(drafts.map((d) => [d.payload.kind, d.payload.merchantName, d.payload.amount])).toEqual([['expense', '房东', 350000]]);
    // 导入记录里四个跳过计数并列可查（格式不对也记下）
    expect(L.listBatches()[0]).toMatchObject({ draftCount: 1, skippedClosed: 1, skippedNonConsumption: 6, skippedDuplicate: 0, skippedMalformed: 2 });
    // 再导一次：非消费流水仍计为非消费，不算已导入过
    const again = L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
    expect(again.data).toMatchObject({ draftCount: 0, skippedClosed: 1, skippedNonConsumption: 6, skippedDuplicate: 1 });
  });
  it('整份都是非消费流水：0 条进草稿箱，结果里写明跳过了几笔', () => {
    const env = createTestEnv();
    basicAccounts(env);
    const L = env.ledger;
    const rows = [
      row({ amount: 5000, counterparty: '余额宝', direction: '不计收支', goods: '余额宝-单次转入' }),
      row({ amount: 260000, counterparty: '招商银行', direction: '不计收支', status: '还款成功', goods: '信用卡还款' }),
    ];
    expect(L.previewRows('alipay', rows)).toMatchObject({ toDrafts: 0, skippedNonConsumption: 2 });
    const res = L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows });
    expect(res.message).toBe('已导入「a.csv」：没有要进草稿箱的流水，跳过 2 笔非消费流水');
    expect(L.listDrafts('all')).toEqual([]);
    // 仍留下导入记录，计数可查
    expect(L.listBatches()).toHaveLength(1);
    expect(L.listBatches()[0]).toMatchObject({ fileName: 'a.csv', draftCount: 0, skippedNonConsumption: 2 });
  });
  it('未知交易状态只让该行标「需人工处理」，其余行正常导入；选定类型后可确认', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addMerchant({ name: '美团外卖', categoryId: L.categoryIdByKey('food-delivery') });
    L.mapPayMethod('alipay', '余额', a.alipay);
    const res = L.importRows({ platform: 'alipay', format: 'alipay-app-csv', fileName: 'a.csv', rows: [row({ amount: 1000, counterparty: '美团外卖' }), row({ amount: 2000, counterparty: '美团外卖', status: '神秘状态' })] });
    expect(res.data).toMatchObject({ draftCount: 2, needsManual: 1 });
    const manual = L.listDrafts('problems').find((d) => d.flags.needsManual)!;
    expect(manual.blockers[0].message).toBe('需人工处理：交易状态「神秘状态」无法自动判断，先确认类型');
    expect(L.confirmAllClean().message).toBe('批量确认 1 条；1 条有问题要单独处理，仍在草稿箱');
    L.updateDraft(manual.id, { kind: 'expense' });
    expect(L.confirmDraft(manual.id).ok).toBe(true);
  });
});

describe('草稿箱', () => {
  it('按全部 / 有问题 / 账单导入 / AI 助手筛选，并给出数量', () => {
    const env = createSeedEnv();
    expect(env.ledger.draftCounts()).toEqual({ all: 23, problems: 9, import: 18, ai: 5 });
    expect(env.ledger.listDrafts('ai')).toHaveLength(5);
  });
  it('确认前改分类后记住「商户 → 分类」，之后同商户的新草稿自动用这个分类', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const d = L.listDrafts('all').find((x) => x.payload.merchantName === '星巴克')!;
    const res = L.confirmDraft(d.id, { categoryId: env.cat('food-dining') });
    expect(res.message).toBe('已入账：星巴克 −¥38.00，并记住「星巴克」以后归为「餐饮 / 正餐」');
    L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-05', amount: 3000, accountId: env.acc.cmb, merchantName: '星巴克' });
    const next = L.listDrafts('ai').find((x) => x.payload.merchantName === '星巴克')!;
    expect(next.payload.categoryId).toBe(env.cat('food-dining'));
  });
  it('未知商户选了分类即可确认，确认后新建该商户', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const d = L.listDrafts('all').find((x) => x.payload.merchantName === '叮咚买菜')!;
    expect(d.blockers.map((b) => b.code)).toEqual(['unknownMerchant']);
    expect(L.confirmDraft(d.id, { categoryId: env.cat('food-grocery') }).message).toBe('已入账：叮咚买菜 −¥68.30，已新建商户「叮咚买菜」');
    expect(L.merchantFor('叮咚买菜')).toMatchObject({ name: '叮咚买菜' });
  });
  it('丢弃草稿；已处理的草稿不能再处理', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const d = L.listDrafts('all')[0];
    expect(L.discardDraft(d.id).message).toMatch(/^已丢弃：/);
    expect(ruleOf(() => L.discardDraft(d.id)).message).toBe('这条草稿已经处理过了');
  });
  it('删除提议显示前内容，确认后删除原记录；原记录先被删则提议冲突', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const t = L.listTransactions({ keyword: '盒马' })[0];
    L.proposeDelete('ai', t.id, '重复记录');
    const d = L.listDrafts('all').find((x) => x.kind === 'delete')!;
    expect(d.payload.before).toMatchObject({ merchantName: '盒马', amount: 26800 });
    expect(L.confirmDraft(d.id).message).toBe('已按提议删除：盒马 11月28日');
    const t2 = L.listTransactions({ keyword: '美团外卖' })[0];
    L.proposeModify('ai', t2.id, { note: '午饭' }, '');
    L.deleteTransaction(t2.id);
    const p = L.listDrafts('all').find((x) => x.kind === 'modify' && x.payload.targetId === t2.id)!;
    expect(L.confirmDraft(p.id)).toEqual({ ok: false, message: '原记录已被删除，这条提议无法执行，只能丢弃' });
  });
  it('批量确认不处理订阅草稿与修改提议；订阅草稿单独确认后成为正式订阅', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    L.confirmAllClean();
    expect(L.listDrafts('all').filter((d) => d.kind !== 'transaction').map((d) => d.kind).sort()).toEqual(['modify', 'subscription']);
    const sd = L.listDrafts('all').find((d) => d.kind === 'subscription')!;
    expect(L.confirmDraft(sd.id).message).toBe('已添加订阅：Claude Pro，下次扣费 12月5日');
    expect(L.listSubscriptions().some((s) => s.name === 'Claude Pro')).toBe(true);
  });
});

describe('订阅提醒清单', () => {
  it('表单错误指出字段', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const base = { name: 'iCloud', amount: 2100, currency: 'CNY' as const, accountId: a.card, startDate: '2026-12-06', cycle: { unit: 'month' as const, every: 1 } };
    expect(ruleOf(() => env.ledger.addSubscription({ ...base, name: ' ' })).field).toBe('name');
    expect(ruleOf(() => env.ledger.addSubscription({ ...base, amount: 0 })).field).toBe('amount');
    expect(ruleOf(() => env.ledger.addSubscription({ ...base, cycle: { unit: 'month', every: 0 } })).field).toBe('cycleEvery');
    expect(ruleOf(() => env.ledger.addSubscription({ ...base, accountId: 'nope' })).field).toBe('accountId');
  });
  it('列表显示周期、价格、扣款账户、下次扣费、月均年均；顶部合计只算扣费中的', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const nso = L.listSubscriptions().find((s) => s.name === 'Nintendo Switch Online')!;
    expect(nso).toMatchObject({ cycleLabel: '每年', priceLabel: 'JP¥2,400', accountName: '招商银行信用卡', statusLabel: '扣费中' });
    expect(nso.next).toMatchObject({ due: '2026-12-20', label: '15 天后' });
    expect(nso.monthlyCNY).toBe(986); // 2400 × 0.0493 ÷ 12
    const costs = L.subscriptionCosts();
    expect(costs.count).toBe(13);
    expect(costs.yearlyCNY).toBe(costs.monthlyCNY * 12);
  });
  it('总览未来 30 天按扣费日排序（下一笔在最上面）并给出合计；已到期未付的期排在它们前面、不算进合计', () => {
    const env = createSeedEnv();
    const up = env.ledger.upcoming(30);
    const ahead = up.filter((v) => v.due >= '2026-12-05');
    const expired = up.filter((v) => v.due < '2026-12-05');
    expect(expired.length).toBeGreaterThan(0); // 种子里有扣费日已过还没处理的期，下面的「排在前面」才有意义
    expect(up).toEqual([...expired, ...ahead]);
    expect(expired.every((v) => v.status === 'expired')).toBe(true);
    expect(ahead.slice(0, 3).map((v) => [v.name, v.due])).toEqual([['iCloud+ 200GB', '2026-12-06'], ['腾讯视频 VIP', '2026-12-08'], ['ChatGPT Plus', '2026-12-09']]);
    expect(ahead.every((v) => v.due <= '2027-01-04')).toBe(true);
    expect(env.ledger.upcomingTotal(30)).toBe(ahead.reduce((n, v) => n + v.expectedCNY, 0));
    expect(ahead.length).toBeGreaterThan(6);
  });
  it('新建订阅默认到期自动记一笔、提前 3 天提醒；只接受保留字段，匹配关键词、容差、提前 / 延后 / 宽限天数被忽略', () => {
    const env = createTestEnv();
    const a = basicAccounts(env);
    const extra = { keywords: ['icloud'], tolerancePct: 10, earlyDays: 1, lateDays: 5, graceDays: 2 };
    const added = env.ledger.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-20', cycle: { unit: 'month', every: 1 }, ...extra } as never);
    expect(added.data).toMatchObject({ autoPost: true, remindDays: 3 });
    expect(Object.keys(added.data!).sort()).toEqual([...SUB_KEYS].sort());
    const edited = env.ledger.updateSubscription(added.data!.id, { autoPost: false, remindDays: 0, ...extra } as never, added.data!.version);
    expect(edited.data).toMatchObject({ autoPost: false, remindDays: 0 });
    expect(Object.keys(edited.data!).sort()).toEqual([...SUB_KEYS].sort());
    expect(ruleOf(() => env.ledger.updateSubscription(added.data!.id, { remindDays: -1 }))).toMatchObject({ field: 'remindDays' });
    expect(ruleOf(() => env.ledger.updateSubscription(added.data!.id, { remindDays: 1.5 }))).toMatchObject({ field: 'remindDays' });
    expect(ruleOf(() => env.ledger.updateSubscription(added.data!.id, { autoPost: 'yes' } as never))).toMatchObject({ field: 'autoPost' });
  });
  it('打开自动记账：扣费日当天记一笔支出（外币按当天汇率记在来源上，分类取订阅分类），这一期显示已记账并提醒一次', () => {
    const env = createTestEnv('2026-12-04');
    const a = basicAccounts(env);
    const L = env.ledger;
    env.setRate('USD', '2026-12-05', 7.2);
    const cat = L.categoryIdByKey('digital-cloud')!;
    const sub = L.addSubscription({ name: 'ChatGPT Plus', amount: 2000, currency: 'USD', accountId: a.card, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, categoryId: cat }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    expect(period()).toMatchObject({ status: 'upcoming', label: '明天扣费' });
    expect(L.listTransactions({})).toEqual([]);
    env.clock.set('2026-12-05');
    L.runDaily();
    const tx = L.listTransactions({}).find((x) => x.source === 'subscription-auto')!;
    expect(tx).toMatchObject({ kind: 'expense', date: '2026-12-05', amount: 14400, currency: 'CNY', accountId: a.card, categoryId: cat, merchantName: 'ChatGPT Plus', originalAmount: 2000, originalCurrency: 'USD' });
    expect(period()).toMatchObject({ status: 'paid', label: '已记账', tone: 'success', matchedTxId: tx.id });
    L.runDaily();
    expect(L.listTransactions({}).filter((x) => x.source === 'subscription-auto')).toHaveLength(1);
    expect(L.listReminders().filter((r) => r.kind === 'auto-posted').map((r) => r.title)).toEqual(['ChatGPT Plus 12月5日 已自动记账 ¥144.00']);
  });
  it('关掉自动记账：到期只显示今天扣费、不记账，过了扣费日显示「已到期」；同来源同名的支出也不会被拿去对上', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    expect(sub.autoPost).toBe(false);
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    L.runDaily();
    expect(period()).toMatchObject({ status: 'due', label: '今天扣费' });
    L.addTransaction({ kind: 'expense', amount: 2100, accountId: a.card, merchantName: 'iCloud', date: '2026-12-05' });
    env.clock.set('2026-12-06');
    L.runDaily();
    expect(period()).toMatchObject({ status: 'expired', label: '已到期', tone: 'neutral', matchedTxId: null });
    expect(L.listTransactions({}).filter((x) => x.source === 'subscription-auto')).toEqual([]);
  });
  it('自动记的那一笔被删除：这一期转为已跳过，之后不再补记；被修改：保留关联、显示已记账', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const rent = L.addSubscription({ name: '房租', amount: 320000, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const gym = L.addSubscription({ name: '健身房', amount: 19900, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const period = (id: string) => L.subscriptionPeriodViews(id).find((p) => p.due === '2026-12-05')!;
    const rentTx = period(rent.id).matchedTxId!;
    const gymTx = L.getTransaction(period(gym.id).matchedTxId!)!;
    expect(L.deleteTransaction(rentTx).ok).toBe(true);
    expect(period(rent.id)).toMatchObject({ state: 'skipped', status: 'skipped', label: '已跳过', matchedTxId: null });
    L.runDaily();
    expect(period(rent.id).state).toBe('skipped');
    expect(L.listTransactions({ keyword: '房租' })).toEqual([]);
    L.editTransaction(gymTx.id, { amount: 25000, note: '涨价了' }, gymTx.version);
    L.runDaily();
    expect(period(gym.id)).toMatchObject({ state: 'paid', label: '已记账', matchedTxId: gymTx.id });
    expect(L.listTransactions({ keyword: '健身房' }).map((x) => x.amount)).toEqual([25000]);
  });
  it('关掉自动记账后过了两期再打开：打开前已过扣费日的两期仍是已到期、不补记；今天及以后到期的照常自动记', () => {
    const env = createTestEnv('2026-10-01');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '健身房', amount: 19900, currency: 'CNY', accountId: a.cash, startDate: '2026-10-05', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    env.clock.set('2026-11-20');
    L.runDaily();
    const label = (due: string) => L.subscriptionPeriodViews(sub.id).find((p) => p.due === due)!.label;
    expect([label('2026-10-05'), label('2026-11-05')]).toEqual(['已到期', '已到期']);
    const cur = L.subscriptionDetail(sub.id)!;
    L.updateSubscription(sub.id, { autoPost: true }, cur.version);
    L.runDaily();
    expect([label('2026-10-05'), label('2026-11-05')]).toEqual(['已到期', '已到期']);
    expect(L.listTransactions({})).toEqual([]);
    env.clock.set('2026-12-05');
    L.runDaily();
    expect(label('2026-12-05')).toBe('已记账');
    expect(L.listTransactions({}).map((x) => [x.date, x.amount, x.source])).toEqual([['2026-12-05', 19900, 'subscription-auto']]);
    expect(label('2026-11-05')).toBe('已到期');
  });
  it('撤销跳过的返回消息写明订阅名和哪一期，读屏听得出这一期恢复了', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '视频会员', amount: 2500, currency: 'CNY', accountId: a.cash, startDate: '2027-01-10', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2027-01-10')!;
    expect(L.skipPeriod(period().id).message).toBe('已跳过 视频会员 1月10日 这一期');
    const r = L.unskipPeriod(period().id);
    expect(r.ok).toBe(true);
    expect(r.message).toBe('已撤销跳过 视频会员 1月10日 这一期');
  });
  it('自动记的那一笔被删、这一期转为已跳过后，撤销跳过会立刻再记一笔', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '房租', amount: 320000, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    L.deleteTransaction(period().matchedTxId!);
    expect(period().state).toBe('skipped');
    L.unskipPeriod(period().id);
    const again = L.listTransactions({}).filter((x) => x.source === 'subscription-auto');
    expect(again.map((x) => [x.date, x.amount])).toEqual([['2026-12-05', 320000]]);
    expect(period()).toMatchObject({ state: 'paid', label: '已记账', matchedTxId: again[0].id });
  });
  it('跳过的那一期在关掉再打开自动记账之后撤销跳过：用户主动撤销不受「只记今天及以后」限制，立刻记一笔', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '房租', amount: 320000, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    L.deleteTransaction(period().matchedTxId!);
    expect(period().state).toBe('skipped');
    env.clock.set('2026-12-07');
    L.updateSubscription(sub.id, { autoPost: false }, L.subscriptionDetail(sub.id)!.version);
    L.updateSubscription(sub.id, { autoPost: true }, L.subscriptionDetail(sub.id)!.version);
    expect(L.subscriptionDetail(sub.id)!.autoPostFrom).toBe('2026-12-07');
    L.unskipPeriod(period().id);
    const again = L.listTransactions({}).filter((x) => x.source === 'subscription-auto');
    expect(again.map((x) => [x.date, x.amount])).toEqual([['2026-12-05', 320000]]);
    expect(period()).toMatchObject({ state: 'paid', label: '已记账', matchedTxId: again[0].id });
  });
  it('重开自动记账后，对从未跳过、停在「已到期」的期调撤销跳过：不会补记，仍是已到期', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '健身房', amount: 19900, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    env.clock.set('2026-12-07');
    L.updateSubscription(sub.id, { autoPost: true }, L.subscriptionDetail(sub.id)!.version);
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    expect(period().label).toBe('已到期');
    L.unskipPeriod(period().id);
    expect(L.listTransactions({})).toEqual([]);
    expect(period()).toMatchObject({ state: 'scheduled', label: '已到期' });
  });
  it('外币订阅撤销跳过时没有该币种汇率：拒绝并说明缺哪种汇率，这一期仍是已跳过、不记账', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: 'ChatGPT Plus', amount: 2000, currency: 'USD', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    L.skipPeriod(period().id);
    env.clock.set('2026-12-07');
    L.updateSubscription(sub.id, { autoPost: true }, L.subscriptionDetail(sub.id)!.version);
    expect(() => L.unskipPeriod(period().id)).toThrow(/美元汇率/);
    expect(period()).toMatchObject({ state: 'skipped', label: '已跳过' });
    expect(L.listTransactions({})).toEqual([]);
  });
  it('撤销自动记账（交易详情里的按钮）：删掉那一笔，这一期转为已跳过', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const rent = L.addSubscription({ name: '房租', amount: 320000, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const p = L.subscriptionPeriodViews(rent.id).find((x) => x.due === '2026-12-05')!;
    expect(L.undoAutoPost(p.matchedTxId!).message).toBe('已撤销自动记账，这一期已跳过');
    L.runDaily();
    expect(L.subscriptionPeriodViews(rent.id).find((x) => x.due === '2026-12-05')).toMatchObject({ state: 'skipped', label: '已跳过' });
  });
  it('跳过某一期：到期不自动记账；撤销跳过后恢复为未到期', () => {
    const env = createTestEnv('2026-12-01');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: '健身房', amount: 19900, currency: 'CNY', accountId: a.cash, startDate: '2026-12-05', cycle: { unit: 'month', every: 1 } }).data!;
    const period = () => L.subscriptionPeriodViews(sub.id).find((p) => p.due === '2026-12-05')!;
    expect(L.skipPeriod(period().id).message).toBe('已跳过 健身房 12月5日 这一期');
    env.clock.set('2026-12-05');
    L.runDaily();
    expect(period()).toMatchObject({ state: 'skipped', label: '已跳过' });
    expect(L.listTransactions({})).toEqual([]);
    env.clock.set('2026-12-02');
    L.unskipPeriod(period().id);
    expect(period()).toMatchObject({ state: 'scheduled', label: '3 天后' });
  });
  it('追踪起点：首次扣费日在 40 天内的从那天起生成（打开自动记账时补记这几期），更早的从今天起；只生成未来 90 天', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    const recent = L.addSubscription({ name: '近期', amount: 1000, currency: 'CNY', accountId: a.cash, startDate: '2026-11-01', cycle: { unit: 'month', every: 1 } }).data!;
    const old = L.addSubscription({ name: '很早', amount: 1000, currency: 'CNY', accountId: a.cash, startDate: '2025-01-10', cycle: { unit: 'month', every: 1 } }).data!;
    expect(L.periodsOf(recent.id).map((p) => [p.due, p.state])).toEqual([['2026-11-01', 'paid'], ['2026-12-01', 'paid'], ['2027-01-01', 'scheduled'], ['2027-02-01', 'scheduled'], ['2027-03-01', 'scheduled']]);
    expect(L.periodsOf(old.id).map((p) => p.due)).toEqual(['2026-12-10', '2027-01-10', '2027-02-10']);
    expect(L.listTransactions({ keyword: '很早' })).toEqual([]);
  });
  it('试用结束前 7 天内出现在需要处理', () => {
    const env = createSeedEnv();
    env.clock.set('2026-12-21');
    env.ledger.runDaily();
    expect(env.ledger.attention().some((v) => v.name === 'Notion Plus' && v.due === '2026-12-28' && v.label === '7 天后试用结束')).toBe(true);
  });
  it('不续费后服务到期日之后不再生成扣费期；退订删除未来未对上的期，恢复后重新生成', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    const icloud = env.subs[0];
    expect(L.setSubscriptionStatus(icloud.id, 'no-renew').message).toBe('iCloud+ 200GB：已标记不续费');
    expect(L.subscriptionDetail(icloud.id)!).toMatchObject({ endsOn: '2026-12-06' });
    expect(L.subscriptionDetail(icloud.id)!.periods.filter((p) => p.due >= '2026-12-06')).toEqual([]);
    L.setSubscriptionStatus(icloud.id, 'cancelled');
    expect(L.listSubscriptions().some((s) => s.id === icloud.id)).toBe(false);
    L.setSubscriptionStatus(icloud.id, 'active');
    expect(L.subscriptionDetail(icloud.id)!.periods.find((p) => p.due === '2026-12-06')!.label).toBe('明天扣费');
  });
});

describe('汇率', () => {
  it('当天无汇率时用最近一天并标为替代日期；手动覆盖优先', () => {
    const env = createTestEnv();
    env.setRate('USD', '2026-12-01', 7.1);
    const L = env.ledger;
    expect(L.convertToCNY(1000, 'USD', '2026-12-03')).toEqual({ value: 7100, rate: 7.1, rateDate: '2026-12-01', fallback: true });
    L.setManualRate('2026-12-03', 'USD', 7.3);
    expect(L.convertToCNY(1000, 'USD', '2026-12-03')).toEqual({ value: 7300, rate: 7.3, rateDate: '2026-12-03', fallback: false });
    expect(ruleOf(() => L.setManualRate('2026-12-03', 'USD', 0)).field).toBe('rate');
  });
});

describe('提醒中心', () => {
  it('包含明天扣费、试用结束，不再有金额变化、宽限期、可能漏扣、还款日与余额校准；每条有链接，可标为已读', () => {
    const env = createSeedEnv();
    const L = env.ledger;
    L.runDaily(); // 12-05：明天扣费
    env.clock.set('2026-12-08');
    L.runDaily();
    env.clock.set('2026-12-22');
    L.runDaily(); // Notion 12-28 试用结束前 7 天内
    const kinds = new Set(L.listReminders().map((r) => r.kind));
    for (const k of ['due-tomorrow', 'trial']) expect(kinds).toContain(k);
    // 叫法与推送开关「试用结束」一致，不再说「转正」
    expect(L.listReminders().find((x) => x.kind === 'trial')!.title).toBe('Notion Plus 试用将于 12月28日 结束');
    for (const k of ['price-change', 'grace', 'missed', 'repayment', 'calibrate']) expect(kinds).not.toContain(k);
    const r = L.listReminders()[0];
    expect(r.link).toMatch(/^\//);
    L.markReminderRead(r.id);
    expect(L.listReminders().find((x) => x.id === r.id)!.readAt).not.toBeNull();
    const again = L.listReminders().length;
    L.runDaily();
    expect(L.listReminders().length).toBe(again); // 同一件事不重复提醒
  });
  it('一次补记两期时各提醒一次，文案带那一期的扣费日期以便区分', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addSubscription({ name: '房租', amount: 320000, currency: 'CNY', accountId: a.cash, startDate: '2026-11-01', cycle: { unit: 'month', every: 1 } });
    L.runDaily();
    L.runDaily();
    expect(L.listReminders().filter((r) => r.kind === 'auto-posted').map((r) => r.title).sort()).toEqual(['房租 11月1日 已自动记账 ¥3,200.00', '房租 12月1日 已自动记账 ¥3,200.00']);
  });
  it('提醒中心列表与未读数不含已删除类型的旧提醒（迁移保留的已读历史也不显示）', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    env.db.insert(reminders).values([
      { id: 'old-read', userId: env.user.id, kind: 'grace', refKey: 'old:1', title: '已读的宽限期', readAt: '2026-12-01T00:00:00.000Z' },
      { id: 'old-unread', userId: env.user.id, kind: 'calibrate', refKey: 'old:2', title: '未读的余额校准' },
      { id: 'kept', userId: env.user.id, kind: 'fx-failed', refKey: 'old:3', title: '汇率拉取失败' },
    ]).run();
    expect(L.listReminders().map((r) => r.id)).toEqual(['kept']);
    expect(L.unreadReminders()).toBe(1);
  });
  const dueTitles = (L: LedgerService) => L.listReminders().filter((r) => r.kind === 'due-tomorrow').map((r) => r.title).sort();
  it('即将扣费按每个订阅的提前天数提醒（默认 3 天，可超过 7 天）；关掉自动记账的订阅照常提醒', () => {
    const env = createTestEnv('2026-12-01');
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 }, autoPost: false });
    L.addSubscription({ name: 'VPS', amount: 30000, currency: 'CNY', accountId: a.card, startDate: '2026-12-15', cycle: { unit: 'year', every: 1 }, autoPost: false, remindDays: 10 });
    L.runDaily(); // 12-01：iCloud 还有 5 天、VPS 还有 14 天，都不提醒
    env.clock.set('2026-12-02');
    L.runDaily();
    expect(dueTitles(L)).toEqual([]);
    env.clock.set('2026-12-03');
    L.runDaily();
    expect(dueTitles(L)).toEqual(['iCloud 3 天后扣费 ¥21.00']);
    env.clock.set('2026-12-05');
    L.runDaily();
    expect(dueTitles(L)).toEqual(['VPS 10 天后扣费 ¥300.00', 'iCloud 3 天后扣费 ¥21.00', 'iCloud 明天扣费 ¥21.00']);
  });
  it('提前 0 天：扣费日前一天不提醒，扣费当天提醒「今天扣费」', () => {
    const env = createTestEnv('2026-12-05');
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addSubscription({ name: 'Spotify', amount: 1500, currency: 'CNY', accountId: a.card, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 }, autoPost: false, remindDays: 0 });
    L.runDaily();
    expect(dueTitles(L)).toEqual([]);
    env.clock.set('2026-12-06');
    L.runDaily();
    expect(dueTitles(L)).toEqual(['Spotify 今天扣费 ¥15.00']);
  });
  it('被跳过的期不提醒', () => {
    const env = createTestEnv('2026-12-01');
    const a = basicAccounts(env);
    const L = env.ledger;
    const sub = L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 }, autoPost: false }).data!;
    L.skipPeriod(L.periodsOf(sub.id).find((p) => p.due === '2026-12-06')!.id);
    for (const d of ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']) {
      env.clock.set(d);
      L.runDaily();
    }
    expect(dueTitles(L)).toEqual([]);
  });
  it('打开自动记账：扣费前按提前天数提醒，扣费当天记账后提醒「已自动记账」', () => {
    const env = createTestEnv('2026-12-03');
    const a = basicAccounts(env);
    const L = env.ledger;
    L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: a.card, startDate: '2026-12-06', cycle: { unit: 'month', every: 1 } });
    L.runDaily();
    expect(dueTitles(L)).toEqual(['iCloud 3 天后扣费 ¥21.00']);
    env.clock.set('2026-12-06');
    L.runDaily();
    expect(L.listReminders().map((r) => [r.kind, r.title])).toEqual([['auto-posted', 'iCloud 12月6日 已自动记账 ¥21.00'], ['due-tomorrow', 'iCloud 3 天后扣费 ¥21.00']]);
  });
});

describe('备份与导出', () => {
  it('全量 JSON 导出后能在空账号中原样恢复', () => {
    const env = createSeedEnv();
    const dump = env.ledger.exportAll();
    // 同一数据库里另建一个空账号来恢复，顺带验证 ID 重映射不与原账本冲突
    const { user, ledger } = createUserWithLedger(env.db, { username: 'bob', password: 'another long password', role: 'user' });
    const target = new LedgerService(env.db, { ledgerId: ledger.id, userId: user.id, today: env.clock.today });
    expect(ruleOf(() => env.ledger.restoreAll(dump)).message).toBe('只能在空账本里恢复：请先确认这个账号里没有来源、交易和订阅');
    target.restoreAll(dump);
    const strip = (d: ReturnType<typeof target.exportAll>) => target.normalizeExport(d);
    expect(strip(target.exportAll())).toEqual(strip(dump));
    expect(target.draftSummary()).toEqual(env.ledger.draftSummary());
    expect(target.monthSummary('2026-12')).toEqual(env.ledger.monthSummary('2026-12'));
  });
  it('交易导出 CSV 含原币金额与折合人民币金额', () => {
    const env = createSeedEnv();
    const csv = env.ledger.exportCsv();
    const lines = csv.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('日期,时间,类型,来源,金额,币种,原币金额,原币币种,折合人民币,商户,分类,备注,录入方式,平台交易单号');
    expect(lines.find((l) => l.includes('ChatGPT Plus'))).toMatch(/,20\.00,USD,14[0-9.]+,/);
  });
  const subscriptionHeader = '\uFEFF名称,状态,分类,扣款来源,金额,币种,周期,月均折合人民币,下次扣费,首次扣费日,试用结束日,试用价格,服务到期日,到期自动记一笔,提前几天提醒,备注';
  it('订阅清单为空时，CSV 只有带 BOM 的表头', () => {
    expect(createTestEnv().ledger.exportSubscriptionsCsv()).toBe(subscriptionHeader);
  });
  it('订阅 CSV 按下次扣费排序，保留原币精度和试用价，已退订的月均留空', () => {
    const env = createTestEnv('2026-12-05');
    const L = env.ledger;
    const a = basicAccounts(env);
    env.setRate('USD', '2026-12-05', 7.2);
    env.setRate('JPY', '2026-12-05', 0.05);
    L.addSubscription({ name: '日文杂志', amount: 2400, currency: 'JPY', accountId: a.card, startDate: '2026-12-20', cycle: { unit: 'year', every: 1 } });
    L.addSubscription({
      name: '云盘,"家庭版"', amount: 1250, currency: 'USD', accountId: a.usd, startDate: '2026-12-06', cycle: { unit: 'month', every: 3 },
      categoryId: L.categoryIdByKey('digital-cloud'), trialEnd: '2026-12-31', trialAmount: 150, autoPost: false, remindDays: 0, note: '首期\n优惠',
    });
    const music = L.addSubscription({
      name: '音乐', amount: 1500, currency: 'CNY', accountId: a.cash, startDate: '2026-11-10', cycle: { unit: 'month', every: 1 }, trialEnd: '2026-11-30', trialAmount: 0,
    }).data!;
    L.setSubscriptionStatus(music.id, 'no-renew');
    const video = L.addSubscription({ name: '视频', amount: 2100, currency: 'CNY', accountId: a.cash, startDate: '2026-12-07', cycle: { unit: 'month', every: 1 } }).data!;
    L.setSubscriptionStatus(video.id, 'cancelled');

    expect(L.exportSubscriptionsCsv()).toBe([
      subscriptionHeader,
      '"云盘,""家庭版""",扣费中,数字订阅 / 云服务与软件,美元卡,12.50,USD,每3月,30.00,2026-12-06,2026-12-06,2026-12-31,1.50,,否,0,"首期\n优惠"',
      '日文杂志,扣费中,未分类,招行信用卡,2400,JPY,每年,10.00,2026-12-20,2026-12-20,,,,是,3,',
      '音乐,不续费,未分类,现金,15.00,CNY,每月,15.00,,2026-11-10,2026-11-30,0.00,2026-12-10,是,3,',
      '视频,已退订,未分类,现金,21.00,CNY,每月,,,2026-12-07,,,,是,3,',
    ].join('\r\n'));
  });
});
