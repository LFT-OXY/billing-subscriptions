CREATE TABLE `ai_catalog_ops` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`result` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`ledger_id`) REFERENCES `ledgers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_catalog_ops_ledger_idem` ON `ai_catalog_ops` (`ledger_id`,`idempotency_key`);