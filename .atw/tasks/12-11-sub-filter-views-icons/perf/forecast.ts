// 同一机器与脚本复现长历史周期推演；只测同步纯函数，不代表页面端到端性能。
import { performance } from 'node:perf_hooks';
import { forecastMonth, forecastYear } from '../../../../src/lib/subscription-view.ts';
import type { Subscription } from '../../../../src/lib/types.ts';
const subscriptions: Subscription[] = Array.from({ length: 12 }, (_, i) => ({
  id: String(i), name: `Plan ${i}`, icon: '', amount: 100, currency: 'CNY', accountId: 'card', accountName: 'Card', cycle: { unit: i < 6 ? 'day' : 'week', every: 1 },
  startDate: '2006-01-01', trialEnd: null, trialAmount: 0, status: 'active', endsOn: null, categoryId: null, autoPost: false, remindDays: 3, note: '', version: 1,
  cycleLabel: '', priceLabel: '', monthlyCNY: i < 6 ? 3042 : 433, yearlyCNY: 0, next: null, statusLabel: '',
}));
const measure = (fn: () => { totalCNY: number }[]) => {
  const start = performance.now();
  const result = fn();
  const totalCNY = result.reduce((sum, row) => sum + row.totalCNY, 0);
  const ms = performance.now() - start;
  if (!Number.isFinite(totalCNY) || totalCNY <= 0) throw new Error('未完成真实计算');
  return { ms, rows: result.length, totalCNY };
};
forecastYear(subscriptions, 2027);
const runs = Array.from({ length: 5 }, () => ({ month: measure(() => forecastMonth(subscriptions, '2027-12')), year: measure(() => forecastYear(subscriptions, 2027)) }));
if (!runs.every(r => r.month.totalCNY === 21000 && r.year.totalCNY === 250200)) throw new Error(`结果不正确：${JSON.stringify(runs)}`);
const summary = (key: 'month' | 'year') => { const values = runs.map(r => r[key].ms).sort((a,b) => a-b); return { medianMS: values[2], minMS: values[0], maxMS: values[4] }; };
console.log(JSON.stringify({ workload: '12 subscriptions, 21 years history, 6 daily + 6 weekly, year 2027', runtime: process.version, failures: 0, runs, month: summary('month'), year: summary('year') }, null, 2));
