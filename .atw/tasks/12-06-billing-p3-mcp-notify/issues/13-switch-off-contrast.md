# 13 — 共用开关关闭态看得清

**What to build:** 全站的开关在关闭状态下也能一眼认出边界，浅色和深色主题都满足非文字对比度要求。

**Blocked by:** None — can start immediately
**Status:** ready-for-agent
**Impl:** ready

来源：工单 09 视觉审查（关闭态开关几乎看不见，非文字对比度不足 3:1），记在 `.atw/spec/backend/quality-guidelines.md` 规则表 Docs only 行；用户要求补完再验收。组件 `src/components/ui/switch.tsx`，使用处：`src/pages/Settings.tsx`、`src/pages/Accounts.tsx`。

- [ ] 关闭态开关的轨道与所在背景的对比度不低于 3:1（浅色、深色主题各自量一次，在报告里写出数值与取值依据），开启态外观不变。
- [ ] 颜色只用 `.atw/spec/frontend/design-system.md` 里的令牌（或在该文件里新增令牌并说明用途），不写死色值。
- [ ] 不改开关尺寸、点击区与读屏行为。
- [ ] UI: 设置页 / 通知渠道类型开关含关闭项 / 1280 浅色与深色、390 浅色 — 关闭态边界清楚
- [ ] UI: 账户页 / 用到开关的位置 / 1280 浅色 — 关闭态边界清楚
- [ ] 更新规则表中「共用开关组件关闭态对比度不足」那一行：改为已修复，指向检查方式。
