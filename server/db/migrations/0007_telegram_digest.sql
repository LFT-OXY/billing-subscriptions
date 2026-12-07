CREATE TABLE `telegram_digests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`chat_id` text NOT NULL,
	`message_id` integer,
	`header` text NOT NULL,
	`footer` text NOT NULL,
	`items` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_digests_user_day` ON `telegram_digests` (`user_id`,`day`);--> statement-breakpoint
CREATE INDEX `telegram_digests_message` ON `telegram_digests` (`chat_id`,`message_id`);--> statement-breakpoint
ALTER TABLE `notify_channels` ADD `digest_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `notify_channels` ADD `digest_time` text DEFAULT '20:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `notify_channels` ADD `digest_day` text;