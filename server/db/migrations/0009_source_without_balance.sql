-- 来源只是标签：删除期初余额、期初日期、还款日、最近校准日（无账单导入留给工单 04 的迁移）
ALTER TABLE `accounts` DROP COLUMN `opening_balance`;--> statement-breakpoint
ALTER TABLE `accounts` DROP COLUMN `opening_date`;--> statement-breakpoint
ALTER TABLE `accounts` DROP COLUMN `repayment_day`;--> statement-breakpoint
ALTER TABLE `accounts` DROP COLUMN `last_calibrated_on`;