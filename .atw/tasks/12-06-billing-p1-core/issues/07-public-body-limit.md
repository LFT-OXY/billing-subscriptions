# 07 — JSON 请求体加大小上限

**What to build:** 所有 JSON 接口在解析请求体之前先限制大小（例如 64 KB），超过返回 413；导入和恢复保留各自更大的上限。登录接口先判断限流，再读请求体。

来源：跨模型复查第 1 组「要改 1」（报告：`cross-model-review/2026-12-06-024901.md`）。证据：`server/http/app.ts:87` `body()` 整体读入；`bodyLimit` 只挂在导入（`:287`）和恢复（`:380`）；登录在限流判断（`:121`）之前读请求体。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

## Acceptance

- [ ] 向 `/api/auth/login`、`/api/setup`、接受邀请接口发超过上限的请求体，返回 413，服务不读完整个请求体（接口测试）
- [ ] 已被限流的 IP 再发登录请求直接 429，不解析请求体
- [ ] 导入与恢复的大文件上限不变（现有测试仍通过）
