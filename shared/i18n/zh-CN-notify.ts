// 提醒中心的 9 类提醒名（宽限期与可能漏扣同一类），前后端共用：服务端用作推送标题，设置页开关标签由它派生。
// 单独成文件，是因为 zh-CN.ts 引用 zh-CN-ui.ts，两边都要用时放在任一方都会循环引用。
export const notifyType: Record<string, string> = {
  due: '订阅即将扣费', trial: '试用转正', 'price-change': '金额变化', grace: '宽限期 / 可能漏扣', 'auto-posted': '订阅自动记账',
  repayment: '还款日', calibrate: '余额校准', 'fx-failed': '汇率拉取失败', 'backup-failed': '备份失败',
};
