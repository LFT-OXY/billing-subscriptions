# 状态管理

- **服务器状态**：@tanstack/react-query。查询键统一以 `['ledger', …]` 开头（`src/lib/queries.ts`），任何账本写操作成功后 `invalidateQueries({ queryKey: ['ledger'] })` 一次刷新全部账本数据。
- **写操作**：用 `useLedgerAction(fn, { onDone, silent })`：成功时用接口返回的 `message` 弹轻提示（`ok:false` 用 warning），失败时提示原因，409 时顺带刷新。不要在页面里各写一套 `useMutation`（设置页的 `useApiMutation` 是用于非账本接口的例外，见质量规则表）。
- **网址状态**：交易筛选、草稿箱筛选写进地址参数（刷新、分享、返回都回到同一视图）。
- **本地状态**：表单字段用组件内 `useState`；全局只有记一笔弹层（`QuickAddProvider`）与轻提示仓库（`lib/toast.tsx`）。
- **当前用户与主题**：`useMe()`；主题与「减少动效」由 `useApplyTheme()` 写到 `<html>` 的 `.dark` / `.rm`。
