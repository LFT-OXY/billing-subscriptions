# 16 — 设置页汇率区块：加载中与加载失败重试

**What to build:** 设置页汇率区块的首个请求加载中时显示骨架，失败时显示原因与重试；月视图与批量填写不再整体依赖当前汇率请求成功。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

来源：跨模型复查报告 `.atw/tasks/12-06-billing-p2-reports/cross-model-review/2026-12-07-005537.md`，第 2 组「值得考虑」第 3 条。证据：`src/pages/Settings.tsx` 汇率区块的当前汇率、月视图、批量填写都包在 `q.data &&` 里，没有加载中与失败状态。

- [ ] /api/fx 失败时汇率区块显示 ErrorState（原因 + 重试），重试成功后正常显示。
- [ ] 加载中显示骨架；当前汇率请求失败时月视图与批量填写仍可用（或说明为何不可用并给出重试）。
- [ ] UI: 设置 / 汇率区块加载失败 / 1440 截图。
