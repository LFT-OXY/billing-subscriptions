// 整库备份：用 SQLite 在线备份写到数据目录 backups/，保留最近 N 份；失败时提醒管理员
import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, statSync } from 'node:fs';
import { removeUnder } from './files.ts';
import path from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { settingsLink } from '../../shared/settings.ts';
import type { DB } from '../db/index.ts';
import { backups, reminders, users } from '../db/schema.ts';
import { getAppSetting, setAppSetting } from './accounts-admin.ts';
import { rule } from './errors.ts';
import { msg } from './messages.ts';

export interface BackupSettings {
  enabled: boolean;
  intervalHours: number;
  keep: number;
}
const DEFAULT_BACKUP: BackupSettings = { enabled: true, intervalHours: 24, keep: 7 };
export const getBackupSettings = (db: DB) => getAppSetting<BackupSettings>(db, 'backup', DEFAULT_BACKUP);
export function saveBackupSettings(db: DB, x: Partial<BackupSettings>) {
  const cur = getBackupSettings(db);
  const next = { ...cur, ...x, enabled: x.enabled ?? cur.enabled };
  if (!(Number.isInteger(next.intervalHours) && next.intervalHours >= 1 && next.intervalHours <= 168) || !(Number.isInteger(next.keep) && next.keep >= 1 && next.keep <= 100)) rule(msg.settings.backupInvalid);
  setAppSetting(db, 'backup', next);
  return next;
}
export function listBackups(db: DB) {
  return db.select().from(backups).orderBy(desc(backups.createdAt)).limit(50).all();
}
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** 用独占创建占住文件名：同一秒已有同名文件时改用带随机后缀的名字，避免互相覆盖 */
function reserveFileName(dir: string, now: Date) {
  const base = `billing-${stamp(now)}`;
  for (const name of [`${base}.db`, `${base}-${randomUUID().slice(0, 8)}.db`]) {
    try {
      closeSync(openSync(path.join(dir, name), 'wx'));
      return name;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new Error('backup file name collision');
}

export async function runBackup(db: DB, dataDir: string, now: Date, keep = getBackupSettings(db).keep, backupImpl?: (dest: string) => Promise<unknown>) {
  const dir = path.join(dataDir, 'backups');
  let fileName: string | null = null;
  try {
    mkdirSync(dir, { recursive: true });
    fileName = reserveFileName(dir, now);
    await (backupImpl ?? ((dest: string) => db.$client.backup(dest)))(path.join(dir, fileName));
    db.insert(backups).values({ id: randomUUID(), fileName, size: statSync(path.join(dir, fileName)).size, status: 'ok', createdAt: now.toISOString() }).run();
    // 同一时刻的记录按插入顺序（rowid）区分新旧
    const ok = db.select().from(backups).where(eq(backups.status, 'ok')).orderBy(desc(backups.createdAt), desc(sql`rowid`)).all();
    const kept = new Set(ok.slice(0, keep).map((b) => b.fileName));
    for (const old of ok.slice(keep)) {
      // 旧版本可能让多条记录指向同一个文件；仍被保留记录引用的文件不删
      if (old.fileName && !kept.has(old.fileName)) removeUnder(dataDir, path.join('backups', old.fileName));
      db.delete(backups).where(eq(backups.id, old.id)).run();
    }
    return { ok: true as const, fileName };
  } catch (e) {
    if (fileName) removeUnder(dataDir, path.join('backups', fileName));
    const error = e instanceof Error ? e.message : String(e);
    const id = randomUUID();
    db.insert(backups).values({ id, fileName: null, status: 'failed', error, createdAt: now.toISOString() }).run();
    for (const a of db.select().from(users).where(eq(users.role, 'admin')).all()) {
      db.insert(reminders).values({ id: randomUUID(), userId: a.id, ledgerId: null, kind: 'backup-failed', refKey: `backup:${id}`, title: t.reminder.backupFailed(error), link: settingsLink('admin'), tone: 'danger' }).onConflictDoNothing().run();
    }
    return { ok: false as const, error };
  }
}
