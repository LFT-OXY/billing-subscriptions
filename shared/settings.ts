// 设置页的分组：前端导航与服务端提醒、推送里的设置页链接共用这一处定义
export const SETTINGS_SECTIONS = ['personal', 'security', 'data', 'fx', 'catalog', 'ai', 'notify', 'admin'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** 指向设置页某个分组的站内链接 */
export const settingsLink = (section: SettingsSection) => `/settings?section=${section}`;

/** 液态玻璃卡的色调：数据库枚举、设置接口、恢复校验与前端设置页共用 */
export const GLASS_TINTS = ['clear', 'blue', 'warm'] as const;
export type GlassTint = (typeof GLASS_TINTS)[number];
export const isGlassTint = (x: unknown): x is GlassTint => GLASS_TINTS.includes(x as GlassTint);
