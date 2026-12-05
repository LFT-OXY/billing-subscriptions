# 日志

- 用 `server/logger.ts`：单行 JSON（`t`、`level`、`msg` 加字段）。`LOG_LEVEL=silent` 关闭；测试里不输出 info。
- **不记录**：密码、会话令牌、邀请令牌、TOTP 密钥、账单原文、账本内容（金额、商户、备注）。
- HTTP 访问日志只记方法、路径、状态码、耗时；路径经 `redactPath()` 把 `/invites/<token>` 换成 `***`。新增带令牌的路径时同样加进 `redactPath`。
- 定时任务失败记 `error`，只带用户 id 与错误信息，不带账本数据。
