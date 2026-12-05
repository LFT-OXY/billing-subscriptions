# 账单订阅 P3：MCP 接入与 Telegram/Bark 通知

> 父任务：`12-05-billing-subscriptions`（`prd.md` 已于 2026-12-06 经用户确认）。本任务处于 discover，**待 P1 交付后再细化验收标准**，届时按 ATW 流程确认。

## Goal

让外部 AI 客户端经 MCP 查询账本、提交草稿与修改提议；提供 Telegram、Bark 推送，以及 Telegram 草稿汇总与按钮确认。

## Requirements（要点，来自父任务）

- 父任务用户故事第 65–66、70–76 条，以及第 39–41 条规则（P1 已实现）的实际投入使用。
- MCP：Streamable HTTP 端点，`Authorization: Bearer` 令牌鉴权；令牌三档权限（只读 / 提交草稿 / 确认草稿）；写入幂等；所有写操作经草稿箱，确认草稿不含修改/删除提议。
- 目标客户端：Claude Code、Codex、pi、omp（用户 2026-12-06 指定）；开始前逐一核实各客户端的 MCP 连接方式，必要时提供 stdio 桥接；需要网页版连接器时再加 OAuth。
- 通知：Telegram、Bark 渠道配置、测试、停用；按提醒类型推送；Telegram 草稿汇总与按钮确认/丢弃，修改类草稿只提示去网页确认。部署按公网 HTTPS 设计，Telegram 用 webhook 或轮询在细化时定。

## Acceptance Criteria

- [ ] 待细化（P1 交付后，以父任务「验收标准 → P3 第三阶段」要点为基础写成可逐条验收的条目，并经用户确认）。

## Notes

- 依赖：P1（`12-06-billing-p1-core`）；P2 非必需前置。
