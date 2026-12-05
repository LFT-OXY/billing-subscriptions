// 把原型逻辑模块的 createSeedState() 与 SAMPLE_FILES 搬成真实账本里的同一份数据（全部为合成数据）。
import { randomUUID } from 'node:crypto';
import { toMinor, type Currency } from '../../shared/money.ts';
import { transactions } from '../../server/db/schema.ts';
import type { StandardRow } from '../../server/domain/types.ts';
import { createTestEnv } from './env.ts';

const MERCHANTS: [string, string[], string][] = [
  ['美团外卖', ['美团外卖', '美团'], 'food-delivery'], ['饿了么', ['饿了么'], 'food-delivery'], ['瑞幸咖啡', ['瑞幸', 'luckin'], 'food-coffee'], ['星巴克', ['星巴克', 'starbucks'], 'food-coffee'],
  ['盒马', ['盒马'], 'food-grocery'], ['上海地铁', ['上海地铁', 'metro大都会'], 'transport-metro'], ['滴滴出行', ['滴滴'], 'transport-taxi'],
  ['京东', ['京东'], 'shopping-online'], ['全家便利店', ['全家', 'familymart'], 'shopping-store'], ['国家电网', ['国家电网', '电费'], 'housing-utility'],
  ['Apple', ['icloud', 'apple music', 'app store'], 'digital-cloud'], ['腾讯视频', ['腾讯视频'], 'digital-video'], ['哔哩哔哩', ['哔哩哔哩', 'bilibili'], 'digital-video'],
  ['百度网盘', ['百度网盘'], 'digital-cloud'], ['爱奇艺', ['爱奇艺'], 'digital-video'], ['网易云音乐', ['网易云音乐'], 'digital-video'], ['阿里云', ['阿里云'], 'digital-cloud'],
  ['中国平安', ['平安'], 'insurance-health'], ['OpenAI', ['openai', 'chatgpt'], 'digital-cloud'], ['Nintendo', ['nintendo'], 'digital-game'], ['Notion', ['notion'], 'digital-cloud'],
  ['房东', ['房租'], 'housing-rent'], ['公司', ['工资'], 'income-salary'], ['微信红包', ['红包'], 'income-gift'],
];

type ProtoRow = { time: string; counterparty: string; amount: number; payMethod: string; direction: string; status: string; goods: string; platformTxId: string };
const r = (time: string, counterparty: string, amount: number, payMethod: string, extra: Partial<ProtoRow> = {}): ProtoRow => ({
  time, counterparty, amount, payMethod, direction: '支出', status: '交易成功', goods: '',
  platformTxId: `${time.replace(/\D/g, '').slice(0, 12)}${Math.round(amount * 100)}`, ...extra,
});
export const SAMPLE_FILES = {
  alipayDec: {
    platform: 'alipay' as const, fileName: '支付宝交易明细(20261201-20261204).csv',
    rows: [
      r('2026-12-04 19:42', '美团外卖', 36.8, '余额', { goods: '黄焖鸡米饭' }), r('2026-12-04 08:15', '上海地铁', 4, '余额', { goods: 'Metro大都会' }),
      r('2026-12-04 12:30', '全家便利店', 15.8, '余额'), r('2026-12-04 21:05', '叮咚买菜', 68.3, '招商银行信用卡(0123)'),
      r('2026-12-04 11:58', '美团外卖', 24.6, '余额', { goods: '麻辣烫' }),
      r('2026-12-03 18:20', '京东', 129, '余额', { direction: '收入', status: '退款成功', goods: '退款-USB-C 扩展坞', platformTxId: '2026120122001100001_R1' }),
      r('2026-12-03 08:10', '上海地铁', 3, '余额'), r('2026-12-03 12:45', '饿了么', 32.5, '花呗'), r('2026-12-03 19:30', '星巴克', 38, '招商银行信用卡(0123)'),
      r('2026-12-03 14:00', '全家便利店', 9.9, '余额'),
      r('2026-12-02 22:10', 'LAWSON 上海陆家嘴店', 18.5, '余额'), r('2026-12-02 08:12', '上海地铁', 4, '余额'), r('2026-12-02 12:20', '美团外卖', 28.9, '余额'),
      r('2026-12-02 17:40', '哈啰出行', 1.5, '余额', { goods: '单车骑行' }), r('2026-12-02 10:00', '一卡通充值', 50, '余额', { status: '交易关闭' }),
      r('2026-12-01 20:15', '拼多多-趣味家居店', 25.8, '花呗'), r('2026-12-01 08:05', '上海地铁', 4, '余额'), r('2026-12-01 12:10', '美团外卖', 31.2, '余额'),
      r('2026-12-01 18:30', '盒马', 86.4, '招商银行信用卡(0123)'),
      r('2026-12-01 10:21', '京东', 129, '余额', { platformTxId: '2026120122001100001', goods: 'USB-C 扩展坞' }),
    ],
  },
  wechatDec: {
    platform: 'wechat' as const, fileName: '微信支付账单(20261204-20261205).xlsx',
    rows: [
      r('2026-12-05 07:50', '爱奇艺', 25, '零钱', { goods: '爱奇艺黄金VIP会员 连续包月' }), r('2026-12-05 09:10', '老盛昌汤包', 18, '零钱'),
      r('2026-12-05 12:15', '美团外卖', 33, '零钱', { goods: '轻食沙拉' }), r('2026-12-04 15:00', '一点点', 16, '零钱'),
      r('2026-12-05 18:00', '微信红包', 66, '零钱', { direction: '收入', goods: '生日红包' }), r('2026-12-04 10:00', '美团外卖', 20, '零钱', { status: '交易关闭' }),
    ],
  },
};
export function toStandardRows(rows: ProtoRow[]): StandardRow[] {
  return rows.map((x, i) => ({
    line: i + 1, time: x.time, direction: x.direction, amount: toMinor(x.amount), counterparty: x.counterparty, goods: x.goods,
    payMethod: x.payMethod, status: x.status, platformTxId: x.platformTxId, merchantOrderId: '', txType: '', note: '',
    raw: { 交易时间: x.time, 交易对方: x.counterparty, 金额: String(x.amount), 收付款方式: x.payMethod, 交易状态: x.status, 交易订单号: x.platformTxId },
  }));
}
export function importSample(env: ReturnType<typeof createTestEnv>, key: keyof typeof SAMPLE_FILES) {
  const f = SAMPLE_FILES[key];
  return env.ledger.importRows({ platform: f.platform, format: f.platform === 'alipay' ? 'alipay-app-csv' : 'wechat-xlsx', fileName: f.fileName, rows: toStandardRows(f.rows) });
}

export function createSeedEnv(opts: Parameters<typeof createTestEnv>[1] = {}, today = '2026-12-05') {
  const env = createTestEnv(today, opts);
  const L = env.ledger;
  for (const [cur, rates] of [['USD', [7.11, 7.12, 7.13]], ['JPY', [0.0491, 0.0492, 0.0493]]] as const) {
    ['2026-10-01', '2026-11-01', '2026-12-01'].forEach((d, i) => env.setRate(cur, d, rates[i]));
  }
  const cat = (key: string) => L.categoryIdByKey(key)!;
  const merchantIds = new Map<string, string>();
  for (const [name, aliases, key] of MERCHANTS) merchantIds.set(name, L.addMerchant({ name, aliases, categoryId: cat(key) }).id);

  const acc: Record<string, string> = {};
  const addAcc = (key: string, name: string, type: 'credit' | 'credit_line' | 'debit' | 'platform' | 'cash', opening: number, extra: Record<string, unknown> = {}) => {
    acc[key] = L.addAccount({ name, type, currency: 'CNY', openingBalance: toMinor(opening), openingDate: '2026-10-01', ...extra }).data!.id;
  };
  addAcc('cmb', '招商银行信用卡', 'credit', -2600, { last4: '0123', repaymentDay: 18 });
  addAcc('huabei', '花呗', 'credit_line', 0, { repaymentDay: 10 });
  addAcc('ccb', '建设银行储蓄卡', 'debit', 12000, { last4: '4567', noBillImport: true });
  addAcc('alipay', '支付宝余额', 'platform', 2000);
  addAcc('wechat', '微信零钱', 'platform', 600);
  addAcc('cash', '现金', 'cash', 300);
  L.mapPayMethod('alipay', '余额', acc.alipay);
  L.mapPayMethod('alipay', '招商银行信用卡(0123)', acc.cmb);
  L.mapPayMethod('wechat', '零钱', acc.wechat);
  L.mapPayMethod('wechat', '招商银行信用卡(0123)', acc.cmb);

  const sub = (name: string, icon: string, amount: number, currency: Currency, accountKey: string, startDate: string, extra: Record<string, unknown> = {}) =>
    L.addSubscription({ name, icon, amount: toMinor(amount, currency), currency, accountId: acc[accountKey], startDate, trackFrom: '2026-10-01', cycle: { unit: 'month', every: 1 }, ...extra }).data!;
  const subs = [
    sub('iCloud+ 200GB', 'icloud', 21, 'CNY', 'cmb', '2025-03-06', { keywords: ['icloud'], categoryId: cat('digital-cloud') }),
    sub('腾讯视频 VIP', 'tencent-video', 30, 'CNY', 'wechat', '2025-08-08', { keywords: ['腾讯视频'], categoryId: cat('digital-video') }),
    sub('ChatGPT Plus', 'openai', 20, 'USD', 'cmb', '2025-11-09', { keywords: ['openai', 'chatgpt'], categoryId: cat('digital-cloud') }),
    sub('阿里云 ECS 2核4G', 'aliyun', 99, 'CNY', 'alipay', '2026-02-12', { keywords: ['阿里云'], categoryId: cat('digital-cloud') }),
    sub('网易云音乐黑胶 VIP', 'netease-music', 15, 'CNY', 'alipay', '2026-01-15', { keywords: ['网易云音乐'], categoryId: cat('digital-video') }),
    sub('房租', 'home', 3200, 'CNY', 'ccb', '2026-03-18', { keywords: ['房租'], categoryId: cat('housing-rent'), graceDays: 5 }),
    sub('Nintendo Switch Online', 'nintendo', 2400, 'JPY', 'cmb', '2025-12-20', { cycle: { unit: 'year', every: 1 }, keywords: ['nintendo'], categoryId: cat('digital-game') }),
    sub('平安百万医疗险', 'insurance', 136, 'CNY', 'alipay', '2026-01-25', { keywords: ['平安'], categoryId: cat('insurance-health') }),
    sub('Notion Plus', 'notion', 10, 'USD', 'cmb', '2026-11-28', { trialEnd: '2026-12-28', trialAmount: 0, keywords: ['notion'], categoryId: cat('digital-cloud') }),
    sub('Apple Music', 'apple-music', 11, 'CNY', 'alipay', '2025-06-01', { keywords: ['apple music'], categoryId: cat('digital-video') }),
    sub('哔哩哔哩大会员', 'bilibili', 15, 'CNY', 'alipay', '2025-09-02', { keywords: ['哔哩哔哩', 'bilibili'], categoryId: cat('digital-video') }),
    sub('百度网盘 SVIP', 'baidu-pan', 30, 'CNY', 'alipay', '2026-04-03', { keywords: ['百度网盘'], categoryId: cat('digital-cloud') }),
    sub('爱奇艺黄金 VIP', 'iqiyi', 25, 'CNY', 'wechat', '2026-05-26', { keywords: ['爱奇艺'], categoryId: cat('digital-video') }),
  ];

  // 历史：除百度网盘 12/3、爱奇艺 11/26 外，过去各期都有对应的导入交易（夹具直接写库，等同原型 push）
  const insert = (t: Record<string, unknown>) =>
    env.db.insert(transactions).values({ id: randomUUID(), ledgerId: env.ledger.ledgerId, version: 1, note: '', time: '09:00', currency: 'CNY', ...t } as typeof transactions.$inferInsert).run();
  const histBatch = L.createBatch({ platform: 'alipay', format: 'alipay-app-csv', fileName: '支付宝交易明细(20261001-20261130).csv' });
  let n = 0;
  for (const s of subs) {
    for (const p of L.periodsOf(s.id)) {
      if (p.state !== 'scheduled' || p.due >= '2026-12-05') continue;
      if ((s.name.startsWith('百度网盘') && p.due === '2026-12-03') || (s.name.startsWith('爱奇艺') && p.due === '2026-11-26')) continue;
      let amount = L.convertToCNY(p.expected, p.currency, p.due).value;
      if (s.name.startsWith('哔哩哔哩') && p.due === '2026-12-02') amount = toMinor(25);
      const platform = s.accountId === acc.wechat ? 'wechat' : 'alipay';
      const m = L.merchantFor(s.keywords[0]);
      insert({ kind: 'expense', date: p.due, amount, accountId: s.accountId, merchantId: m?.id ?? null, merchantName: s.name, categoryId: s.categoryId, source: platform, platform, platformTxId: `2026${String(++n).padStart(4, '0')}22001`, batchId: histBatch, originalAmount: p.currency !== 'CNY' ? p.expected : null, originalCurrency: p.currency !== 'CNY' ? p.currency : null });
    }
  }
  const daily: [string, 'income' | 'expense', number, string, string, string][] = [
    ['2026-11-10', 'income', 18500, 'ccb', '公司', '11月工资'], ['2026-11-12', 'expense', 58.5, 'alipay', '美团外卖', ''], ['2026-11-15', 'expense', 412, 'cmb', '京东', '机械键盘'],
    ['2026-11-21', 'expense', 36, 'wechat', '瑞幸咖啡', ''], ['2026-11-28', 'expense', 268, 'cmb', '盒马', ''],
  ];
  for (const [date, kind, amt, a, mName, note] of daily) {
    const m = L.merchantFor(mName)!;
    insert({ kind, date, amount: toMinor(amt), accountId: acc[a], merchantId: m.id, merchantName: m.name, categoryId: L.categoryForMerchant(m.id), source: 'manual', note });
  }
  insert({ kind: 'expense', date: '2026-12-01', time: '10:21', amount: toMinor(129), accountId: acc.alipay, merchantId: merchantIds.get('京东'), merchantName: '京东', categoryId: cat('shopping-online'), source: 'alipay', platform: 'alipay', platformTxId: '2026120122001100001', batchId: histBatch, note: 'USB-C 扩展坞' });
  insert({ kind: 'expense', date: '2026-12-03', time: '08:40', amount: toMinor(13.9), accountId: acc.wechat, merchantId: merchantIds.get('瑞幸咖啡'), merchantName: '瑞幸咖啡', categoryId: cat('food-coffee'), source: 'manual' });
  insert({ kind: 'expense', date: '2026-12-04', time: '08:15', amount: toMinor(4), accountId: acc.alipay, merchantId: merchantIds.get('上海地铁'), merchantName: '上海地铁', categoryId: cat('transport-metro'), source: 'manual' });
  L.settle();

  // 今天待确认：一份支付宝导入 + 5 条 AI 提交
  importSample(env, 'alipayDec');
  L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-03', time: '08:40', amount: toMinor(13.9), accountId: acc.wechat, merchantName: '瑞幸咖啡', note: '来自微信支付截图' });
  L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-04', time: '22:36', amount: toMinor(23.5), accountId: acc.cmb, merchantName: '滴滴出行', note: '来自短信：招商银行信用卡消费提醒' });
  L.submitTransactionDraft('ai', { kind: 'expense', date: '2026-12-05', time: '09:02', amount: toMinor(186.4), accountId: acc.cmb, merchantName: '国家电网', note: '来自邮件：11月电费账单' });
  L.submitSubscriptionDraft('ai', { name: 'Claude Pro', icon: 'claude', amount: toMinor(20, 'USD'), currency: 'USD', accountId: acc.cmb, startDate: '2026-12-05', keywords: ['anthropic', 'claude'], categoryId: cat('digital-cloud'), cycle: { unit: 'month', every: 1 }, note: '来自邮件：订阅确认' });
  const jd = L.listTransactions({ keyword: '京东', from: '2026-12-01', to: '2026-12-01' })[0];
  L.proposeModify('ai', jd.id, { categoryId: cat('shopping-digital') }, '截图显示购买的是 USB-C 扩展坞，归为「购物 / 数码」更准确');
  return { ...env, acc, cat, subs };
}
export type SeedEnv = ReturnType<typeof createSeedEnv>;
