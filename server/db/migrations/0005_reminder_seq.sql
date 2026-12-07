ALTER TABLE `reminders` ADD `seq` integer;--> statement-breakpoint
CREATE INDEX `reminders_user_seq` ON `reminders` (`user_id`,`seq`);--> statement-breakpoint
-- 手写部分（drizzle 不管理触发器）：提醒序号取自 AUTOINCREMENT 计数表，删除提醒后序号也不会复用。
-- 已有提醒的序号取原 rowid，计数从当前最大 rowid 接着往上（已有渠道的水位记的就是 rowid，口径一致）。
CREATE TABLE `reminder_seq` (`n` integer PRIMARY KEY AUTOINCREMENT);--> statement-breakpoint
UPDATE `reminders` SET `seq` = rowid;--> statement-breakpoint
INSERT INTO sqlite_sequence (`name`, `seq`) SELECT 'reminder_seq', coalesce(max(rowid), 0) FROM `reminders`;--> statement-breakpoint
CREATE TRIGGER `reminders_assign_seq` AFTER INSERT ON `reminders` WHEN NEW.`seq` IS NULL BEGIN
  INSERT INTO `reminder_seq` (`n`) VALUES (NULL);
  UPDATE `reminders` SET `seq` = last_insert_rowid() WHERE rowid = NEW.rowid;
  DELETE FROM `reminder_seq`;
END;
