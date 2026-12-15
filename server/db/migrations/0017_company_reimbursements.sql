CREATE TABLE `reimbursements` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`purpose` text NOT NULL,
	`amount` integer NOT NULL,
	`submitted_on` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`paid_on` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reimbursements_user_submitted` ON `reimbursements` (`user_id`,`submitted_on`,`created_at`,`id`);--> statement-breakpoint
ALTER TABLE `user_settings` ADD `reimbursements_enabled` integer DEFAULT false NOT NULL;