// 进程内定时任务：每个用户按自己的时区每天跑一次（生成扣费期、自动记账、提醒）；每天拉取汇率；按管理员设置备份。
// 每轮最后按用户时区发 Telegram 草稿汇总。另有一个 Telegram 长轮询循环：配置了 bot token 时持续 getUpdates，清空后停下（每 5 秒看一次是否又配上了）。
import { eq } from 'drizzle-orm';
import { todayIn } from '../../shared/dates.ts';
import type { DB } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { pruneSessions } from '../auth/sessions.ts';
import { getAppSetting, getSettings, ledgerOf, setAppSetting } from '../services/accounts-admin.ts';
import { getBackupSettings, runBackup } from '../services/backup.ts';
import { fetchRates } from '../services/fx-fetch.ts';
import { deliverNotifications } from '../services/notify.ts';
import type { BarkFetch } from '../services/notify-bark.ts';
import { POLL_TIMEOUT_SEC, pollTelegramOnce, sendTelegramDigests } from '../services/telegram-bot.ts';
import { LedgerService } from '../services/ledger.ts';
import { logger } from '../logger.ts';

export interface SchedulerDeps {
  db: DB;
  dataDir: string;
  now: () => Date;
  fxSource?: string;
  fetchImpl?: Parameters<typeof fetchRates>[2] extends infer O ? (O extends { fetchImpl?: infer F } ? F : never) : never;
  /** Bark 的出站请求（第三个参数是已检查的地址）；默认锁定地址连接，测试里换成假服务器 */
  barkFetch?: BarkFetch;
  /** 推送里的跳转链接用部署的公网地址；没配就不带链接 */
  publicOrigin?: string;
  /** 推送重试之间的等待；测试里换成立即返回 */
  sleep?: (ms: number) => Promise<void>;
  /** 主机名解析（发送前检查 Bark 服务器是否内网）；测试里换成假的 */
  resolveHost?: (host: string) => Promise<string[]>;
}

export function createScheduler(deps: SchedulerDeps) {
  const lastDaily = new Map<string, string>();
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    const now = deps.now();
    try {
      // 先拉汇率再跑每日核对：外币订阅自动记账要用当天的汇率
      const fx = getAppSetting<{ date?: string; ok?: boolean; at?: string }>(deps.db, 'fx-last', {});
      const utcToday = now.toISOString().slice(0, 10);
      const retryDue = !fx.ok && (!fx.at || now.getTime() - Date.parse(fx.at) > 3600e3);
      if (fx.date !== utcToday || retryDue) {
        const r = await fetchRates(deps.db, now, { source: deps.fxSource, fetchImpl: deps.fetchImpl });
        setAppSetting(deps.db, 'fx-last', { date: utcToday, ok: r.ok, at: now.toISOString() });
        if (!r.ok) logger.warn('fx fetch failed', { error: r.error });
      }
      for (const u of deps.db.select().from(users).where(eq(users.status, 'active')).all()) {
        const tz = getSettings(deps.db, u.id).timezone;
        const today = todayIn(tz, now);
        if (lastDaily.get(u.id) === today) continue;
        try {
          new LedgerService(deps.db, { ledgerId: ledgerOf(deps.db, u.id).id, userId: u.id, today: () => today }).runDaily();
          lastDaily.set(u.id, today);
        } catch (e) {
          logger.error('daily job failed', { user: u.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      const b = getBackupSettings(deps.db);
      const last = getAppSetting<string | null>(deps.db, 'backup-last', null);
      if (b.enabled && (!last || now.getTime() - Date.parse(last) >= b.intervalHours * 3600e3)) {
        setAppSetting(deps.db, 'backup-last', now.toISOString());
        const r = await runBackup(deps.db, deps.dataDir, now, b.keep);
        if (!r.ok) logger.error('backup failed', { error: r.error });
      }
      // 最后推送：本轮新写的提醒（每日核对、汇率、备份失败）同一轮里推出去
      try {
        await deliverNotifications(deps.db, { now: deps.now, fetchImpl: deps.fetchImpl, barkFetch: deps.barkFetch, publicOrigin: deps.publicOrigin, sleep: deps.sleep, resolveHost: deps.resolveHost });
      } catch (e) {
        logger.error('notify delivery failed', { error: e instanceof Error ? e.message : String(e) });
      }
      // 每个绑定了 Telegram 的用户到了自己设定的时间（用户时区）发一条草稿汇总
      try {
        await sendTelegramDigests(deps.db, { now: deps.now, fetchImpl: deps.fetchImpl, publicOrigin: deps.publicOrigin, sleep: deps.sleep });
      } catch (e) {
        logger.error('telegram digests failed', { error: e instanceof Error ? e.message : String(e) });
      }
      pruneSessions(deps.db, now);
    } finally {
      running = false;
    }
  }
  /** 轮询一次（测试里直接调用；timeoutSec 为 0 即短轮询） */
  const pollTelegram = (timeoutSec = 0) => pollTelegramOnce(deps.db, { fetchImpl: deps.fetchImpl, now: deps.now, timeoutSec, sleep: deps.sleep });
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  async function pollLoop() {
    while (!stopped) {
      let r: Awaited<ReturnType<typeof pollTelegram>>;
      try {
        r = await pollTelegram(POLL_TIMEOUT_SEC);
      } catch (e) {
        // 处理某条更新时出错（如数据库异常）：记日志后退避，循环不退出。错误信息来自本地处理，不含 token
        logger.error('telegram poll error', { error: e instanceof Error ? e.message : String(e) });
        r = 'error';
      }
      if (r !== 'ok') await new Promise<void>((res) => setTimeout(res, r === 'idle' ? 5000 : 15_000).unref());
    }
  }
  return {
    tick,
    pollTelegram,
    start(intervalMs = 10 * 60e3) {
      void tick();
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref();
      void pollLoop();
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
