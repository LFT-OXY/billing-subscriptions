-- 交易只剩支出、收入、退款：删除转账与余额调整（连同附件），丢弃未处理的转账草稿，删除只为转账存在的转入来源、转入金额、转入币种三列。
-- 迁移在事务里执行，下面的 PRAGMA foreign_keys=OFF 不生效：重建交易表时 DROP TABLE 会按外键级联删掉指向交易的附件，
-- 所以先把这些附件暂存到 __tx_attachments，重建后放回。
DELETE FROM `transactions` WHERE `kind` IN ('transfer', 'adjustment');--> statement-breakpoint
DELETE FROM `attachments` WHERE `draft_id` IN (SELECT `id` FROM `drafts` WHERE `status` = 'pending' AND `kind` = 'transaction' AND json_extract(`payload`, '$.kind') IN ('transfer', 'adjustment'));--> statement-breakpoint
UPDATE `drafts` SET `status` = 'discarded', `resolved_at` = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE `status` = 'pending' AND `kind` = 'transaction' AND json_extract(`payload`, '$.kind') IN ('transfer', 'adjustment');--> statement-breakpoint
CREATE TABLE `__tx_attachments` AS SELECT * FROM `attachments` WHERE `transaction_id` IN (SELECT `id` FROM `transactions` WHERE `kind` NOT IN ('transfer', 'adjustment'));--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`time` text,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`account_id` text NOT NULL,
	`original_amount` integer,
	`original_currency` text,
	`merchant_id` text,
	`merchant_name` text DEFAULT '' NOT NULL,
	`category_id` text,
	`note` text DEFAULT '' NOT NULL,
	`source` text NOT NULL,
	`platform` text,
	`platform_tx_id` text,
	`merchant_order_id` text,
	`counterparty` text,
	`pay_method_raw` text,
	`status_raw` text,
	`raw_row` text,
	`batch_id` text,
	`refund_of` text,
	`draft_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "ledger_id", "kind", "date", "time", "amount", "currency", "account_id", "original_amount", "original_currency", "merchant_id", "merchant_name", "category_id", "note", "source", "platform", "platform_tx_id", "merchant_order_id", "counterparty", "pay_method_raw", "status_raw", "raw_row", "batch_id", "refund_of", "draft_id", "version", "created_at", "updated_at") SELECT "id", "ledger_id", "kind", "date", "time", "amount", "currency", "account_id", "original_amount", "original_currency", "merchant_id", "merchant_name", "category_id", "note", "source", "platform", "platform_tx_id", "merchant_order_id", "counterparty", "pay_method_raw", "status_raw", "raw_row", "batch_id", "refund_of", "draft_id", "version", "created_at", "updated_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
INSERT INTO `attachments` SELECT * FROM `__tx_attachments`;--> statement-breakpoint
DROP TABLE `__tx_attachments`;--> statement-breakpoint
CREATE INDEX `tx_ledger_date` ON `transactions` (`ledger_id`,`date`);--> statement-breakpoint
CREATE INDEX `tx_ledger_account` ON `transactions` (`ledger_id`,`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tx_ledger_platform_txid` ON `transactions` (`ledger_id`,`platform`,`platform_tx_id`);--> statement-breakpoint
ALTER TABLE `import_batches` ADD `skipped_non_consumption` integer DEFAULT 0 NOT NULL;