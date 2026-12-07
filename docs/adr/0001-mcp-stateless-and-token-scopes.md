# MCP 端点无状态，令牌分三档、按档位注册工具

`/mcp` 用官方 SDK v2（`@modelcontextprotocol/server`）的 `createMcpHandler` 无状态模式：每个请求新建一个 `McpServer`，不开会话，GET/DELETE 由 SDK 返回 405（`server/mcp/server.ts:419`）。本项目的工具都是「请求 → 结果」型，跨调用的去重靠工具参数里的幂等键落库，主动推送走 Telegram/Bark，用不上 MCP 会话与通知流；有状态模式要自己维护会话表、空闲回收和续传，单进程自部署不值得。

访问令牌只用自有的 Bearer 令牌（库里只存哈希），不做 OAuth。每个令牌三档之一：只读（`read`）、提交草稿（`submit`）、确认草稿（`confirm`）。每个请求只注册该档位允许的工具（`server/mcp/server.ts:382`–`:386`），AI 看不到注定被拒的工具；写操作执行时再按本次请求的档位核对一次（`server/mcp/server.ts:373`）。AI 的写操作一律进草稿箱；修改、删除提议在任何档位都只能由用户在网页上确认。

## Considered Options

- 有状态会话（`NodeStreamableHTTPServerTransport` + 会话表）：放弃，理由见上。
- 所有档位注册同一套工具、调用时拒绝：放弃，AI 会反复尝试注定失败的工具。2026-07-28 版规范允许 `tools/list` 按授权变化。
