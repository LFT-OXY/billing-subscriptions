# 11 — Bark 出站请求封住 DNS 重绑定间隙

**What to build:** 向 Bark 服务器发请求时，实际连接的就是检查通过的那个 IP；即使域名在检查后改解析到内网，请求也不会发到内网。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：工单 07 修复后的剩余风险（决定日志 2026-12-07T12:53:08）；用户要求补完再验收。现状：`server/services/notify-bark.ts` 保存时与发送前各解析一次并拒绝内网地址，但随后 `fetch` 连接时会再解析一次主机名，TTL 很短的 DNS 重绑定可在两次解析之间把地址换成内网。

- [ ] 发送 Bark 请求（测试消息与投递）时，连接使用检查通过的那个 IP（例如 Node `https`/`http` 请求的 `lookup` 选项，或 fetch 的自定义连接器），同时保留 TLS 的 SNI 与证书校验按原主机名进行；优先不新增依赖，若必须新增依赖在报告中说明理由。
- [ ] 「允许内网 Bark 服务器」打开时行为不变（照常连接）。
- [ ] 保留现有限制：只收 http/https、不跟随跳转、10 秒超时、响应只读 4 KB、报错不带 key；出站仍经可注入的 `fetchImpl` 或等效可注入点，测试不发真实网络请求。
- [ ] 测试：模拟「检查时解析到公网、连接时解析到内网」，断言请求没有发往内网地址；原有 `tests/notify.test.ts` 内网地址相关用例仍通过。
- [ ] 更新 `.atw/spec/backend/quality-guidelines.md` 规则表中出站地址校验那一行，去掉「DNS 重绑定间隙未封住」的剩余风险说明并指向新测试。
