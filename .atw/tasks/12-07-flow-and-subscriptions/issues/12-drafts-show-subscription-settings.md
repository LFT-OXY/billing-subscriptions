# 12 — 草稿箱：订阅草稿与修改提议显示「到期自动记一笔」「提前几天提醒」

**What to build:** 确认 AI 提交的订阅草稿时，能看到它是否到期自动记一笔、提前几天提醒（含默认值）；修改提议对比表里这两项用中文名和「开 / 关」「N 天」显示，不露英文字段名。

**Impl:** ready

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

来源：跨模型复查报告 `cross-model-review/2026-12-08-012350.md`「要改 2」。证据：`src/pages/Drafts.tsx:249–273` 的 SubDraft 只显示名称、周期、金额、开始日、备注；`:276–279` 的 `FIELD_LABEL` 没有 `autoPost`、`remindDays`，`:314` 的 `{FIELD_LABEL[k] ?? k}` 会把英文键原样显示，值显示 true/false。

- [ ] 订阅草稿卡显示「到期自动记一笔：开 / 关」与「提前几天提醒：N 天」，草稿里没带时显示生效的默认值（开、3 天）。
- [ ] 修改提议对比表里这两项显示中文名与「开 / 关」「N 天」，不出现 autoPost、remindDays、true、false。
- [ ] 文案来自消息目录；`src/lib/types.ts` 的草稿 payload 类型补上这两个字段。
- [ ] 测试覆盖：草稿箱渲染订阅草稿与修改提议时显示这两项（端到端或组件层，改前失败、改后通过）。
- [ ] UI: 草稿箱 / 桌面 1440 与手机 390 / 有一条 AI 订阅草稿与一条改了自动记账的修改提议 — 截图里两处都显示中文设置名与值。
