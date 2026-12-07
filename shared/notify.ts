// 通知推送的次数规则（前后端共用）：服务端按它重试、停用，设置页与提醒文案按它显示数字。

/** 一次推送失败后最多再重试这么多次 */
export const MAX_RETRIES = 3;
/** 连续失败这么多次后自动停用渠道 */
export const AUTO_DISABLE_AFTER = 5;
