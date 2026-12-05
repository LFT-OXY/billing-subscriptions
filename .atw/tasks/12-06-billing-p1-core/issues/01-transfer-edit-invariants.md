# 01 — 修改转账保持两端金额一致

**What to build:** 修改一笔转账时，结果必须仍是一笔合法的转账：同币种转账只改金额时，到账金额跟着变；只改转出账户时，也要检查是否与转入账户相同。规则与新建转账一致。

来源：跨模型复查第 2 组「要改 1」（报告：`cross-model-review/2026-12-06-024901.md`）。证据：`server/services/ledger.ts:401-425` `editTransaction` 只改 `amount` 时不同步 `toAmount`；同账户检查只在传了 `toAccountId` 时做（`:414-416`）。

**Blocked by:** None
**Status:** ready-for-agent
**Impl:** ready

## Acceptance

- [ ] 同币种转账 ¥100 改成 ¥200 后，转出账户少 200、转入账户多 200（服务测试）
- [ ] 只把转出账户改成与转入账户相同时被拒绝，字段为 `accountId`
- [ ] 跨币种转账改转出金额而没给到账金额时被拒绝，字段为 `toAmount`（与新建转账同一规则）
