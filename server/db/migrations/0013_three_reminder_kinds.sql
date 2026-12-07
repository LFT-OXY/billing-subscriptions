-- 提醒只保留即将扣费、试用转正、已自动记账（另有系统的汇率拉取失败、备份失败）：删除价格变化、宽限期、可能漏扣、还款日、余额校准的未读提醒（已读的留作历史），
-- 并从各推送渠道的类型开关里去掉这几类（宽限期与可能漏扣共用 grace 一个开关），保留类型的开关不变。
DELETE FROM `reminders` WHERE `read_at` IS NULL AND `kind` IN ('price-change', 'grace', 'missed', 'repayment', 'calibrate');--> statement-breakpoint
UPDATE `notify_channels` SET `types` = json_remove(`types`, '$."price-change"', '$.grace', '$.repayment', '$.calibrate');
