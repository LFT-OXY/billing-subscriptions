// 通知推送的次数规则（前后端共用）：服务端按它重试、停用，设置页与提醒文案按它显示数字。

/** 推送失败后每次重试前等多久（毫秒）；重试次数就是它的长度 */
export const RETRY_DELAYS_MS = [1000, 3000, 10_000] as const;
/** 一次推送失败后最多再重试这么多次 */
export const MAX_RETRIES = RETRY_DELAYS_MS.length;
/** 连续失败这么多次后自动停用渠道 */
export const AUTO_DISABLE_AFTER = 5;
