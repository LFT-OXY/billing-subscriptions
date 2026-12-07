-- 订阅变成提醒清单：订阅新增「到期自动记一笔」（取所在来源原「无账单导入」），提前提醒默认 3 天；删除匹配关键词、容差、提前 / 延后 / 宽限天数；
-- 期删除实际金额、对上方式、自动记账被撤销三列（被撤销过自动记账的未记账期转为已跳过，之后不再补记），删除价格变化表与来源的「无账单导入」列。
-- 迁移在事务里执行，PRAGMA foreign_keys=OFF 不生效：重建订阅表时 DROP TABLE 会级联删掉各期与订阅附件，所以先暂存到临时表，重建后放回。
UPDATE `subscription_periods` SET `state` = 'skipped', `matched_tx_id` = NULL WHERE `state` = 'scheduled' AND `auto_post_dismissed` = 1;--> statement-breakpoint
-- 关联交易只用于记录自动记的那一笔：原来对上、手动关联的导入交易解除关联，期仍为已记账（删那笔交易不会把期转为已跳过）
UPDATE `subscription_periods` SET `matched_tx_id` = NULL WHERE `state` = 'paid' AND (`matched_by` IS NULL OR `matched_by` <> 'auto-post');--> statement-breakpoint
ALTER TABLE `subscription_periods` DROP COLUMN `actual`;--> statement-breakpoint
ALTER TABLE `subscription_periods` DROP COLUMN `matched_by`;--> statement-breakpoint
ALTER TABLE `subscription_periods` DROP COLUMN `auto_post_dismissed`;--> statement-breakpoint
CREATE TABLE `__sub_periods` AS SELECT * FROM `subscription_periods` WHERE `subscription_id` IN (SELECT `id` FROM `subscriptions`);--> statement-breakpoint
CREATE TABLE `__sub_attachments` AS SELECT * FROM `attachments` WHERE `subscription_id` IN (SELECT `id` FROM `subscriptions`);--> statement-breakpoint
DROP TABLE `price_changes`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`name` text NOT NULL,
	`icon` text DEFAULT '' NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`account_id` text NOT NULL,
	`cycle_unit` text NOT NULL,
	`cycle_every` integer DEFAULT 1 NOT NULL,
	`start_date` text NOT NULL,
	`anchor_day` integer NOT NULL,
	`track_from` text NOT NULL,
	`trial_end` text,
	`trial_amount` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`ends_on` text,
	`category_id` text,
	`auto_post` integer DEFAULT true NOT NULL,
	`auto_post_from` text,
	`remind_days` integer DEFAULT 3 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_subscriptions`("id", "ledger_id", "name", "icon", "amount", "currency", "account_id", "cycle_unit", "cycle_every", "start_date", "anchor_day", "track_from", "trial_end", "trial_amount", "status", "ends_on", "category_id", "auto_post", "auto_post_from", "remind_days", "note", "version", "created_at") SELECT "id", "ledger_id", "name", "icon", "amount", "currency", "account_id", "cycle_unit", "cycle_every", "start_date", "anchor_day", "track_from", "trial_end", "trial_amount", "status", "ends_on", "category_id", COALESCE((SELECT `no_bill_import` FROM `accounts` WHERE `accounts`.`id` = `subscriptions`.`account_id`), 0), NULL, "remind_days", "note", "version", "created_at" FROM `subscriptions`;--> statement-breakpoint
DROP TABLE `subscriptions`;--> statement-breakpoint
ALTER TABLE `__new_subscriptions` RENAME TO `subscriptions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
INSERT INTO `subscription_periods` SELECT * FROM `__sub_periods`;--> statement-breakpoint
DROP TABLE `__sub_periods`;--> statement-breakpoint
INSERT INTO `attachments` SELECT * FROM `__sub_attachments`;--> statement-breakpoint
DROP TABLE `__sub_attachments`;--> statement-breakpoint
ALTER TABLE `accounts` DROP COLUMN `no_bill_import`;