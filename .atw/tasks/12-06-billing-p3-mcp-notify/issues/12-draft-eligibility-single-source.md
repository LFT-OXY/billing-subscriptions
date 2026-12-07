# 12 — 「哪些草稿可以直接处理」只保留一处判断

**What to build:** Telegram 草稿汇总列出的「可直接确认/丢弃」的草稿，和 AI 确认、按钮处理用同一个判断，改一处就同时生效。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：工单 09 审查判断项（决定日志 09 审查分诊行）；用户要求补完再验收。现状：`server/services/ledger.ts` 的 `draftDigest` 手写了一遍「来源为 AI 或手动、类型为交易或订阅、blockers 为空」，与 `aiDraftProblem` 重复；工单 07 另有重复常量（前端 `AUTO_DISABLE_AFTER`、「已重试 3 次」文案与 `MAX_RETRIES`、`ui.notify.typeLabels` 与 `zhCN.notifyType` 两份 9 类标签）。

- [ ] `draftDigest` 的可列出条件改为复用 `aiDraftProblem`（或把规则抽成一个共用的纯函数，二者都调用它），行为不变：汇总、AI 确认、按钮三处范围一致。
- [ ] 通知的连续失败上限、重试次数在前后端各只定义一处（文案用参数带入数字），9 类提醒标签只保留一份来源。
- [ ] 测试：已有 `tests/mcp.test.ts` AI 确认用例与 `tests/notify-telegram.test.ts` 汇总用例全部仍通过；补一条用例证明汇总列出的范围与 AI 确认可确认的范围一致（同一组草稿，两边结果相同）。
- [ ] 不改变任何用户可见行为。
