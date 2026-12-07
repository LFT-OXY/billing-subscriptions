// 设置页的分组：前端导航与服务端提醒、推送里的设置页链接共用这一处定义
export const SETTINGS_SECTIONS = ['personal', 'security', 'data', 'fx', 'catalog', 'ai', 'notify', 'admin'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** 指向设置页某个分组的站内链接 */
export const settingsLink = (section: SettingsSection) => `/settings?section=${section}`;
