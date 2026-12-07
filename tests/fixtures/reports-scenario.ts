// 统计对照用的演示数据：原型种子 + 导入微信账单并批量确认（带退款、收入）+ 一笔用了替代汇率的美元支出 + 一笔余额调整（库里遗留的旧类型，直接写库）。
// 「本月汇总」改造前后的输出都在这份数据上取（tests/fixtures/month-summary-before.json 为改造前的结果）。
import { randomUUID } from 'node:crypto';
import { toMinor } from '../../shared/money.ts';
import { transactions } from '../../server/db/schema.ts';
import { createSeedEnv, importSample } from './prototype-seed.ts';

export const REPORT_MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12'];
export function createReportsEnv() {
  const env = createSeedEnv();
  const L = env.ledger;
  importSample(env, 'wechatDec');
  L.confirmAllClean();
  const usd = L.addAccount({ name: '美元卡', type: 'debit', currency: 'USD' }).data!.id;
  L.addTransaction({ kind: 'expense', amount: toMinor(12.5, 'USD'), accountId: usd, date: '2026-11-15', merchantName: 'Steam', categoryId: env.cat('digital-game') });
  L.addTransaction({ kind: 'income', amount: toMinor(3, 'USD'), accountId: usd, date: '2026-10-20', merchantName: '退税' });
  // 余额校准已删除；余额调整类型由工单 03 迁移删除，在此之前统计仍要把库里已有的这类记录排除在收支外
  env.db.insert(transactions).values({ id: randomUUID(), ledgerId: L.ledgerId, kind: 'adjustment', date: '2026-12-05', amount: toMinor(-20), currency: 'CNY', accountId: env.acc.cash, merchantName: '余额调整', source: 'manual' }).run();
  return env;
}
