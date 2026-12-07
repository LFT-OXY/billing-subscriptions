-- 导入记录也记下格式不对被跳过的行数，与其他跳过计数并列显示
ALTER TABLE `import_batches` ADD `skipped_malformed` integer DEFAULT 0 NOT NULL;