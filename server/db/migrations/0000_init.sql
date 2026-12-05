CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`currency` text DEFAULT 'CNY' NOT NULL,
	`opening_balance` integer DEFAULT 0 NOT NULL,
	`opening_date` text NOT NULL,
	`last4` text,
	`repayment_day` integer,
	`no_bill_import` integer DEFAULT false NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`last_calibrated_on` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ledger_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`last_used_at` text,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_token_hash_unique` ON `api_tokens` (`token_hash`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `backups` (
	`id` text PRIMARY KEY NOT NULL,
	`file_name` text,
	`size` integer,
	`status` text NOT NULL,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`kind` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`builtin_key` text,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `categories_ledger` ON `categories` (`ledger_id`);--> statement-breakpoint
CREATE TABLE `category_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`merchant_id` text NOT NULL,
	`category_id` text NOT NULL,
	`source` text NOT NULL,
	`learned_on` text NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rules_ledger_merchant` ON `category_rules` (`ledger_id`,`merchant_id`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`batch_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`flags` text NOT NULL,
	`payload` text NOT NULL,
	`result_id` text,
	`idempotency_key` text,
	`platform` text,
	`platform_tx_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `drafts_ledger_status` ON `drafts` (`ledger_id`,`status`);--> statement-breakpoint
CREATE INDEX `drafts_ledger_platform_txid` ON `drafts` (`ledger_id`,`platform`,`platform_tx_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_ledger_idem` ON `drafts` (`ledger_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `fx_overrides` (
	`ledger_id` text NOT NULL,
	`date` text NOT NULL,
	`currency` text NOT NULL,
	`rate` real NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`ledger_id`, `date`, `currency`),
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `fx_rates` (
	`date` text NOT NULL,
	`currency` text NOT NULL,
	`rate` real NOT NULL,
	`source` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	PRIMARY KEY(`date`, `currency`)
);
--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`platform` text NOT NULL,
	`format` text NOT NULL,
	`file_name` text NOT NULL,
	`file_hash` text,
	`file_path` text,
	`row_count` integer DEFAULT 0 NOT NULL,
	`draft_count` integer DEFAULT 0 NOT NULL,
	`skipped_closed` integer DEFAULT 0 NOT NULL,
	`skipped_duplicate` integer DEFAULT 0 NOT NULL,
	`needs_manual` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`imported_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`undone_at` text,
	`undo_summary` text,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`used_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_token_hash_unique` ON `invites` (`token_hash`);--> statement-breakpoint
CREATE TABLE `ledgers` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `merchant_aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`merchant_id` text NOT NULL,
	`alias` text NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `aliases_ledger` ON `merchant_aliases` (`ledger_id`);--> statement-breakpoint
CREATE TABLE `merchants` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`name` text NOT NULL,
	`category_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchants_ledger_name` ON `merchants` (`ledger_id`,`name`);--> statement-breakpoint
CREATE TABLE `pay_method_maps` (
	`ledger_id` text NOT NULL,
	`platform` text NOT NULL,
	`raw` text NOT NULL,
	`account_id` text NOT NULL,
	PRIMARY KEY(`ledger_id`, `platform`, `raw`),
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `price_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`subscription_id` text NOT NULL,
	`period_id` text,
	`from_amount` integer NOT NULL,
	`to_amount` integer NOT NULL,
	`on_date` text NOT NULL,
	`applied` integer DEFAULT false NOT NULL,
	`kind` text DEFAULT 'detected' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ledger_id` text,
	`kind` text NOT NULL,
	`ref_key` text NOT NULL,
	`title` text NOT NULL,
	`link` text,
	`tone` text DEFAULT 'neutral' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`read_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reminders_user_ref` ON `reminders` (`user_id`,`ref_key`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`expires_at` text NOT NULL,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `subscription_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`subscription_id` text NOT NULL,
	`due` text NOT NULL,
	`expected` integer NOT NULL,
	`currency` text NOT NULL,
	`trial` integer DEFAULT false NOT NULL,
	`state` text NOT NULL,
	`matched_tx_id` text,
	`actual` integer,
	`matched_by` text,
	`auto_post_dismissed` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `periods_sub_due` ON `subscription_periods` (`subscription_id`,`due`);--> statement-breakpoint
CREATE INDEX `periods_ledger_due` ON `subscription_periods` (`ledger_id`,`due`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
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
	`keywords` text NOT NULL,
	`category_id` text,
	`tolerance_pct` real DEFAULT 7.5 NOT NULL,
	`early_days` integer DEFAULT 2 NOT NULL,
	`late_days` integer DEFAULT 7 NOT NULL,
	`grace_days` integer DEFAULT 3 NOT NULL,
	`remind_days` integer DEFAULT 1 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`time` text,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`account_id` text NOT NULL,
	`to_account_id` text,
	`to_amount` integer,
	`to_currency` text,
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
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tx_ledger_date` ON `transactions` (`ledger_id`,`date`);--> statement-breakpoint
CREATE INDEX `tx_ledger_account` ON `transactions` (`ledger_id`,`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tx_ledger_platform_txid` ON `transactions` (`ledger_id`,`platform`,`platform_tx_id`);--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`timezone` text DEFAULT 'Asia/Shanghai' NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`reduce_motion` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`totp_secret` text,
	`totp_enabled` integer DEFAULT false NOT NULL,
	`totp_last_step` integer,
	`onboarded_at` text,
	`last_login_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);