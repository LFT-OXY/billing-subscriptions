-- 汇总记录补 ledger_id（账本数据表都带）。旧记录只用于重绘已发出的消息，没有迁移价值：整表重建（旧消息上的按钮仍按草稿归属处理，只是不再就地改写）
DROP TABLE `telegram_digests`;--> statement-breakpoint
CREATE TABLE `telegram_digests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ledger_id` text NOT NULL,
	`day` text NOT NULL,
	`chat_id` text NOT NULL,
	`message_id` integer,
	`header` text NOT NULL,
	`footer` text NOT NULL,
	`items` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_digests_user_day` ON `telegram_digests` (`user_id`,`day`);--> statement-breakpoint
CREATE INDEX `telegram_digests_message` ON `telegram_digests` (`chat_id`,`message_id`);
