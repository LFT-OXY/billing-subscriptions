// 工单 02：未付的期每天提醒一次，过了扣费日继续提醒；同一期只留最新一条未读（账本服务 + 可推进的时钟）
import { describe, expect, it } from 'vitest';
import { reminders } from '../server/db/schema.ts';
import { toMinor } from '../shared/money.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

/** 关掉自动记账、提前 3 天提醒、12-10 起月付的 iCloud */
function setup(today: string, sub: Partial<Parameters<TestEnv['ledger']['addSubscription']>[0]> = {}) {
  const env = createTestEnv(today);
  const L = env.ledger;
  const acc = L.addAccount({ name: '招行信用卡', type: 'credit', currency: 'CNY' }).data!.id;
  const s = L.addSubscription({ name: 'iCloud', amount: 2100, currency: 'CNY', accountId: acc, startDate: '2026-12-10', cycle: { unit: 'month', every: 1 }, autoPost: false, remindDays: 3, ...sub }).data!;
  const period = (due: string) => L.subscriptionPeriodViews(s.id).find((p) => p.due === due)!;
  /** 扣费提醒，按生成先后 */
  const due = () => L.listReminders().filter((r) => r.kind === 'due-tomorrow').reverse().map((r) => ({ title: r.title, read: r.readAt !== null }));
  /** 推进到某天并跑每日处理 */
  const day = (d: string) => {
    env.clock.set(d);
    L.runDaily();
  };
  return { env, L, s, period, due, day };
}

describe('每天提醒', () => {
  it('进入提醒范围起每天一条，扣费日后继续每天一条并写明已过几天；只有最新一条未读', () => {
    const { L, due, day } = setup('2026-12-06');
    L.runDaily();
    expect(due()).toEqual([]); // 还有 4 天，提醒范围 3 天
    const expected = [
      ['2026-12-07', 'iCloud 3 天后扣费 ¥21.00'],
      ['2026-12-08', 'iCloud 2 天后扣费 ¥21.00'],
      ['2026-12-09', 'iCloud 明天扣费 ¥21.00'],
      ['2026-12-10', 'iCloud 今天扣费 ¥21.00'],
      ['2026-12-11', 'iCloud 已过扣费日 1 天，还没标记已支付 ¥21.00'],
      ['2026-12-12', 'iCloud 已过扣费日 2 天，还没标记已支付 ¥21.00'],
    ];
    expected.forEach(([d], i) => {
      day(d);
      const titles = expected.slice(0, i + 1).map(([, title]) => title);
      expect(due()).toEqual(titles.map((title, j) => ({ title, read: j < i })));
      expect(L.unreadReminders()).toBe(1);
    });
  });
  it('同一天重复跑每日处理只有一条；已读的那条不会再变成未读', () => {
    const { L, due, day } = setup('2026-12-08');
    L.runDaily();
    L.markReminderRead('all');
    L.runDaily();
    expect(due()).toEqual([{ title: 'iCloud 2 天后扣费 ¥21.00', read: true }]);
    day('2026-12-09');
    L.runDaily();
    expect(due()).toEqual([{ title: 'iCloud 2 天后扣费 ¥21.00', read: true }, { title: 'iCloud 明天扣费 ¥21.00', read: false }]);
  });
  it('外币订阅缺汇率：已过扣费日的提醒写原币金额', () => {
    const { L, due } = setup('2026-12-12', { name: 'ChatGPT Plus', currency: 'USD', amount: toMinor(20, 'USD') });
    L.runDaily();
    expect(due()).toEqual([{ title: 'ChatGPT Plus 已过扣费日 2 天，还没标记已支付 $20.00', read: false }]);
  });
  it('升级前每期一次的旧提醒：这一期生成当天提醒时也标为已读', () => {
    const { env, L, period, due } = setup('2026-12-09');
    env.db.insert(reminders).values({ id: 'legacy', userId: env.user.id, ledgerId: null, kind: 'due-tomorrow', refKey: `due:${period('2026-12-10').id}`, title: 'iCloud 3 天后扣费 ¥21.00' }).run();
    L.runDaily();
    expect(due()).toEqual([{ title: 'iCloud 3 天后扣费 ¥21.00', read: true }, { title: 'iCloud 明天扣费 ¥21.00', read: false }]);
  });
});

describe('提醒何时停止', () => {
  it('标记已支付：这一期的扣费提醒全部已读，之后不再生成', () => {
    const { L, period, due, day } = setup('2026-12-08');
    L.runDaily();
    day('2026-12-09');
    L.markPeriodPaid(period('2026-12-10').id);
    expect(due()).toEqual([{ title: 'iCloud 2 天后扣费 ¥21.00', read: true }, { title: 'iCloud 明天扣费 ¥21.00', read: true }]);
    expect(L.unreadReminders()).toBe(0);
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-15']) day(d);
    expect(due()).toHaveLength(2);
  });
  it('撤销已支付：当天那条提醒恢复为未读，第二天起照常提醒', () => {
    const { L, period, due, day } = setup('2026-12-11');
    L.runDaily();
    L.markPeriodPaid(period('2026-12-10').id);
    L.unmarkPeriodPaid(period('2026-12-10').id);
    expect(due()).toEqual([{ title: 'iCloud 已过扣费日 1 天，还没标记已支付 ¥21.00', read: false }]);
    expect(L.unreadReminders()).toBe(1);
    day('2026-12-12');
    expect(due()).toEqual([{ title: 'iCloud 已过扣费日 1 天，还没标记已支付 ¥21.00', read: true }, { title: 'iCloud 已过扣费日 2 天，还没标记已支付 ¥21.00', read: false }]);
  });
  it('跳过：之后不再生成', () => {
    const { L, period, due, day } = setup('2026-12-11');
    L.runDaily();
    L.skipPeriod(period('2026-12-10').id);
    for (const d of ['2026-12-12', '2026-12-13']) day(d);
    expect(due()).toEqual([{ title: 'iCloud 已过扣费日 1 天，还没标记已支付 ¥21.00', read: false }]);
  });
  it('退订：留下的已到期未付的期不再提醒', () => {
    const { L, s: sub, due, day } = setup('2026-12-11');
    L.runDaily();
    L.setSubscriptionStatus(sub.id, 'cancelled');
    for (const d of ['2026-12-12', '2026-12-13']) day(d);
    expect(due()).toEqual([{ title: 'iCloud 已过扣费日 1 天，还没标记已支付 ¥21.00', read: false }]);
  });
  it('打开自动记账：扣费日当天自动记账后不再生成这一期的扣费提醒', () => {
    const { L, due, day } = setup('2026-12-09', { autoPost: true });
    L.runDaily();
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) day(d);
    expect(due()).toEqual([{ title: 'iCloud 明天扣费 ¥21.00', read: false }]);
    expect(L.listReminders().filter((r) => r.kind === 'auto-posted').map((r) => r.title)).toEqual(['iCloud 12月10日 已自动记账 ¥21.00']);
  });
  it('试用结束提醒仍然每期一次', () => {
    const { L, day } = setup('2026-12-04', { trialEnd: '2026-12-10', trialAmount: 0, remindDays: 0 });
    L.runDaily();
    for (const d of ['2026-12-05', '2026-12-06', '2026-12-08']) day(d);
    expect(L.listReminders().filter((r) => r.kind === 'trial').map((r) => r.title)).toEqual(['iCloud 试用将于 12月10日 结束']);
  });
});
