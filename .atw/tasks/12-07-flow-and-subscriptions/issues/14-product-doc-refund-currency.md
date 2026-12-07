# 14 — PRODUCT.md：退款与币种的说法与现状一致

**What to build:** PRODUCT.md 不再写「退款可从原支出发起」「交易币种可改」这类现在没有的能力，与 PRD 用户故事 4、5（D18 修订）一致。

**Impl:** ready

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

来源：跨模型复查报告 `cross-model-review/2026-12-08-012350.md`「值得考虑 4」「值得考虑 5」，用户选择不做功能、只改说法；PRD D18。证据：`PRODUCT.md:43` 写「退款由导入或从原支出发起」，交易页与接口没有这个入口（`src/pages/Transactions.tsx` TxEditor、`server/services/ledger.ts:1011` 拒收手动退款）；交易币种固定取来源币种（`src/components/QuickAdd.tsx:57`、`server/services/ledger.ts:1022`）。

- [ ] PRODUCT.md 里退款写成「由导入时关联原支出，冲减原支出分类」，不再提「从原支出发起」。
- [ ] PRODUCT.md 若提到交易币种，写成「跟随来源币种，外币消费另记原币金额」；README.md 同步检查。
