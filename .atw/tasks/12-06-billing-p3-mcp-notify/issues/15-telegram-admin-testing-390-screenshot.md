# 15 — 补齐管理区 Telegram「测试中」手机截图

**What to build:** 工单 08 管理区「Telegram 机器人」各状态在手机 390 下都有截图证据，「测试中」状态也能看清按钮与状态提示。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：验收时工单 08 的 UI 验收行「管理区 / Telegram 机器人 … 测试中 … / 1280 与 390」缺 390 截图，未勾选；用户要求补完再验收。截图服务与脚本可参考 `.atw/tasks/12-06-billing-p3-mcp-notify/screenshots/logs/08-shots-server.ts`、`08-shots.mjs`（假服务器有 `slow` 模式让「测试连接」停在进行中）。

- [ ] UI: 管理区 / 「Telegram 机器人」测试中 / 390 — 按钮与「正在连接…」状态可辨，无横向溢出，存到任务目录 `screenshots/`。
- [ ] 若截图暴露布局问题，在本工单内修复并补截；没有问题则不改代码。
