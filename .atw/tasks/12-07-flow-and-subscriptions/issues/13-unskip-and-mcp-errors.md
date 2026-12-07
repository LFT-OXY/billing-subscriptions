# 13 — 撤销跳过不受重开日期限制；MCP 提交交易草稿报出全部坏条

**What to build:** (a) 用户主动撤销跳过的那一期立刻记账，不受「重开自动记账只管今天及以后」的限制；系统自己补记仍受限制。(b) MCP 提交交易草稿时，参数类型错与类型不收等语义错误混在一批里，也把所有坏条一起报出，仍整次不写。

**Impl:** ready

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

来源：跨模型复查报告 `cross-model-review/2026-12-08-012350.md`「值得考虑 3」「值得考虑 6」，用户选择改；PRD D18。证据：(a) `server/services/ledger.ts:2067–2072` 的 `unskipPeriod` 改回 scheduled 后调 `settle()`，`:2097` 的 `p.due < s.autoPostFrom` 把该期跳过，只显示「已到期」。(b) `server/mcp/server.ts:292–294` 参数类型错误非空就直接返回，`submitAiTransactionDrafts` 的语义校验不会跑。

- [ ] 自动记的那一笔被删→该期已跳过→关掉再打开自动记账（autoPostFrom 晚于该期）→撤销跳过：该期立刻记一笔、显示已记账（服务测试，改前失败、改后通过）。
- [ ] 重开后系统自己不补记打开前已过扣费日的期（原测试 `tests/ledger.test.ts:382` 仍通过）。
- [ ] MCP 一批里第 1 条是转账、第 2 条金额是字符串：返回同时列出第 1 条与第 2 条的原因，一条都不写（MCP 测试，改前失败、改后通过）。
- [ ] 后端规则表里订阅自动记账一行与 AI 提交校验一行按新行为更新。
