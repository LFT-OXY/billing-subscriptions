# 日志

- 用 `server/logger.ts`：单行 JSON（`t`、`level`、`msg` 加字段）。`LOG_LEVEL=silent` 关闭；测试里不输出 info。
- **不记录**：密码、会话令牌、邀请令牌、TOTP 密钥、MCP 令牌明文、Bark device key、Telegram bot token（含带 token 的 Telegram API URL——出站请求的异常信息可能带它，catch 后只记脱敏后的原因）、附件内容、账单原文、账本内容（金额、商户、备注）。由 `tests/mcp.test.ts`、`tests/notify.test.ts:321`、`tests/notify-telegram.test.ts:435` 的「日志里没有…」用例兜底。
- HTTP 访问日志只记方法、路径、状态码、耗时；路径经 `redactPath()` 把 `/invites/<token>` 换成 `***`。新增带令牌的路径时同样加进 `redactPath`。
- 定时任务失败记 `error`，只带用户 id 与错误信息，不带账本数据。
