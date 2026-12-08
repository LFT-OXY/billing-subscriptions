# 状态管理

- **服务器状态**：@tanstack/react-query。查询键统一以 `['ledger', …]` 开头（`src/lib/queries.ts`），任何账本写操作成功后 `invalidateQueries({ queryKey: ['ledger'] })` 一次刷新全部账本数据。
- **写操作**：用 `useLedgerAction(fn, { onDone, silent })`：成功时用接口返回的 `message` 弹轻提示（`ok:false` 用 warning），失败时提示原因，409 时顺带刷新。不要在页面里各写一套 `useMutation`（设置页的 `useApiMutation` 是用于非账本接口的例外，见质量规则表）。非账本数据（如 MCP 令牌 `['mcp-tokens']`）的写操作用 `useApiMutation(fn, after, { queryKey, onFieldError })`（`src/pages/Settings.tsx:22`）：`queryKey` 只刷新这一类数据，`onFieldError` 把带字段的报错显示在字段旁；不要为非账本数据用 `useLedgerAction`（它每次刷新整个 `['ledger']`），也不要在组件里另写 `useMutation`。
- **网址状态**：交易筛选、草稿箱筛选写进地址参数（刷新、分享、返回都回到同一视图）。
- **本地状态**：表单字段用组件内 `useState`；全局只有记一笔弹层（`QuickAddProvider`）、轻提示仓库（`lib/toast.tsx`）与开场阶段（`lib/intro.ts`：模块级 `play → land → off`，`useSyncExternalStore` 订阅；标签页级 sessionStorage 标记 `bs.intro.seen` 决定播不播，刷新不播、新标签页播，登录/首次创建管理员/接受邀请成功时 `resetIntro()` 清标记；存储抛 `DOMException` 时按「不播」处理）。开场播放中正文容器设 `inert`（透明内容不可点、不可 Tab），顶栏与「记一笔」不在正文里照常可用（`src/components/Shell.tsx` main 内的 motion.div）。
- **当前用户与主题**：`useMe()`；主题与「减少动效」由 `useApplyTheme()` 写到 `<html>` 的 `.dark` / `.rm`。
