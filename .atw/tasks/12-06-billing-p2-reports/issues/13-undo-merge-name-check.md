# 13 — 撤销合并的名称查重覆盖保留商户

**What to build:** 撤销合并时，恢复的被并入商户名称与每个别名，要和所有其他商户（含保留商户撤销后的名称与剩余别名）比对，不分大小写；撞上就拒绝撤销并说明撞上哪个商户，什么都不改。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

来源：跨模型复查报告 `.atw/tasks/12-06-billing-p2-reports/cross-model-review/2026-12-07-005537.md`，第 1 组「要改」第 2 条。证据：`server/services/ledger.ts` `undoMerge`（约 553–559 行）查重排除了保留商户，补加的检查只比对被并入商户原名且区分大小写。复现：B 有别名「Bee」并入 A，把 A 改名为「Bee」，撤销后 B 的「Bee」别名被恢复，同一个名字识别两个商户。

- [ ] 复现测试先红：上述步骤撤销被拒，提示撞上的商户，商户、别名、交易都不变。
- [ ] 只改大小写的改名（如 A 改名为「bee」）同样被拦下。
- [ ] 没有冲突的撤销照常可用（已有 `tests/merchant-merge.test.ts` 继续通过）。
