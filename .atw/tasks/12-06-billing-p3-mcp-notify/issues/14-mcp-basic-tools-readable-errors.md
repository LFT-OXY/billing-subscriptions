# 14 — 账户与汇率查询工具也返回中文可读错误

**What to build:** AI 调用 `list_accounts`、`get_fx_rate`（以及工单 01 其余早期工具）传错参数类型或不认识的参数时，收到和其他 MCP 工具一样的中文可读错误，而不是 SDK 的英文校验信息。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：工单 02 修复时的遗留（决定日志 2026-12-07T10:44:42）；用户要求补完再验收。约定见 `.atw/spec/backend/quality-guidelines.md` 规则表「MCP 工具参数」那一行（宽松 schema + `badParam`、错误统一走 `fail()`）。

- [ ] `server/mcp/server.ts` 中工单 01 的查询工具（`list_accounts`、`list_categories`、`list_merchants`、`get_fx_rate`）按同一约定改造：类型不对、不认识的参数名都返回中文错误并指明参数名。
- [ ] 发给客户端的参数说明仍带正确类型，不出现 `default: null`。
- [ ] 测试：每个工具至少一条类型错误、一条未知参数的用例，断言错误含参数名、含中文、不含 SDK 英文校验信息；原有查询用例全部仍通过。
- [ ] 更新规则表「MCP 工具参数」那一行，去掉「工单 01 的工具尚未改」的说明。
