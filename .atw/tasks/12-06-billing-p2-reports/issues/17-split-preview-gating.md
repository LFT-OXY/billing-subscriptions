# 17 — 拆出别名：预览就绪前不允许带迁移提交

**What to build:** 拆出别名弹窗里，勾选了迁移时，预览（将迁走的交易与草稿数）成功加载前「拆出」按钮不可用；预览失败时显示原因与重试。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

来源：跨模型复查报告 `.atw/tasks/12-06-billing-p2-reports/cross-model-review/2026-12-07-005537.md`，第 2 组「值得考虑」第 4 条。证据：`src/pages/Catalog.tsx` `SplitDialog`（约 444 行起）提交按钮不看预览是否就绪，预览 `retry: false` 且失败不显示。

- [ ] 勾选迁移且预览未就绪或失败时「拆出」禁用；预览失败显示原因与重试。
- [ ] 不勾选迁移时不受预览影响。
- [ ] e2e 覆盖预览失败（拦截请求）时按钮禁用。
