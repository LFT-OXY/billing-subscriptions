CREATE TABLE `merchant_merges` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`keep_id` text NOT NULL,
	`keep_name` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`undone_at` text,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `merges_ledger_keep` ON `merchant_merges` (`ledger_id`,`keep_id`);