# 10 — README 补充 MCP 与通知的部署说明

**What to build:** 部署的人只看 README 就能把 AI 接入（`/mcp`）、Telegram 机器人和 Bark 推送配起来，知道每个环境变量和管理员开关的作用。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：验收时发现（2026-12-07，决定日志验收结论行；用户要求开工单补完再验收）。完成标准「公开接口和用户可见行为有文档」未满足。

- [ ] README 新增「AI 接入（MCP）」一节：端点为部署地址 + `/mcp`；令牌在设置页「AI 接入」创建、三档含义；客户端配置示例指向设置页（不重复粘贴可能过时的配置）；`PUBLIC_ORIGIN` 对 Origin/Host 校验与接入地址的影响；每令牌每分钟 60 次限流。
- [ ] README 新增「通知」一节：Bark（默认官方服务器、可填自建、暂不支持开了 Basic Auth 的自建服务器、内网地址默认拒绝，管理员在管理区打开「允许内网 Bark 服务器」才放行）；Telegram（管理员在管理区填 bot token、长轮询无需公网回调、用户用一次性绑定链接绑定、每日草稿汇总时间）。
- [ ] 列出本任务新增或用到的环境变量与默认值（至少 `PUBLIC_ORIGIN`、`MAX_UPLOAD_MB` 及其对附件与恢复上限的影响），与 `server/config.ts` 实际读取的一致。
- [ ] 写明导出与恢复对秘密的处理：导出不含令牌、device key、bot token、Telegram 绑定；恢复后令牌全部失效、Bark 需重填 key、Telegram 需重新绑定。
- [ ] 文档用现状语言描述，不写变更历史；不出现任何真实令牌或 key。
