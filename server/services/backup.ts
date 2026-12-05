// 整库备份：用 SQLite 在线备份写到数据目录 backups/，保留最近 N 份；失败时提醒管理员
import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { removeUnder } from './files.ts';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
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
export const DEFAULT_BACKUP: BackupSettings = { enabled: true, intervalHours: 24, keep: 7 };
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

export async function runBackup(db: DB, dataDir: string, now: Date, keep = getBackupSettings(db).keep, backupImpl?: (dest: string) => Promise<unknown>) {
  const dir = path.join(dataDir, 'backups');
  const fileName = `billing-${stamp(now)}.db`;
  try {
    mkdirSync(dir, { recursive: true });
    await (backupImpl ?? ((dest: string) => db.$client.backup(dest)))(path.join(dir, fileName));
    db.insert(backups).values({ id: randomUUID(), fileName, size: statSync(path.join(dir, fileName)).size, status: 'ok', createdAt: now.toISOString() }).run();
    const ok = db.select().from(backups).where(eq(backups.status, 'ok')).orderBy(desc(backups.createdAt)).all();
    for (const old of ok.slice(keep)) {
      if (old.fileName) removeUnder(dataDir, path.join('backups', old.fileName));
      db.delete(backups).where(eq(backups.id, old.id)).run();
    }
    return { ok: true as const, fileName };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const id = randomUUID();
    db.insert(backups).values({ id, fileName: null, status: 'failed', error, createdAt: now.toISOString() }).run();
    for (const a of db.select().from(users).where(eq(users.role, 'admin')).all()) {
      db.insert(reminders).values({ id: randomUUID(), userId: a.id, ledgerId: null, kind: 'backup-failed', refKey: `backup:${id}`, title: t.reminder.backupFailed(error), link: '/settings', tone: 'danger' }).onConflictDoNothing().run();
    }
    return { ok: false as const, error };
  }
}
