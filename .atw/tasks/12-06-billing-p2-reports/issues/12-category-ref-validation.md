# 12 — 交易与订阅的写路径校验分类引用

**What to build:** 交易、订阅（以及记一笔、草稿确认等所有写入分类的路径）保存时校验分类：分类必须存在、属于当前账本、收支类型与记录对得上；不合法时按字段拒绝（422，field=categoryId）。保留「分类迁移不升版本号」不变。修复：打开着的旧编辑表单在分类被迁移删除后保存，会把已删分类的 ID 写回交易。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

来源：跨模型复查报告 `.atw/tasks/12-06-billing-p2-reports/cross-model-review/2026-12-07-005537.md`，第 1 组「要改」第 1 条。证据：`server/services/ledger.ts` `editTransaction`（约 976 行起）对 categoryId 不做存在性校验；`src/pages/Transactions.tsx:163` 编辑表单总带上打开时的分类；工单 05 迁移不升版本号后旧表单不会得到 409。

- [ ] 复现测试先红：删除在用分类迁移到目标后，用迁移前的分类 ID 与旧版本号编辑交易（只改备注），被拒绝且交易分类仍是迁移目标。
- [ ] 交易新增、编辑、草稿确认、订阅新增与编辑都校验分类存在、属于本账本、收支类型对得上；不合法时 422 且错误显示在分类字段旁。
- [ ] 分类迁移仍不升交易、订阅的版本号（已有测试 `tests/categories.test.ts:144` 继续通过）。
