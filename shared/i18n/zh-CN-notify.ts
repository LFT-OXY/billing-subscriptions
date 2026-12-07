// 推送类型名（订阅的 3 类提醒与系统的汇率拉取失败、备份失败），前后端共用：服务端用作推送标题，设置页开关标签由它派生。
// 单独成文件，是因为 zh-CN.ts 引用 zh-CN-ui.ts，两边都要用时放在任一方都会循环引用。
export const notifyType: Record<string, string> = {
  due: '订阅即将扣费', trial: '试用结束', 'auto-posted': '订阅自动记账', 'fx-failed': '汇率拉取失败', 'backup-failed': '备份失败',
};
