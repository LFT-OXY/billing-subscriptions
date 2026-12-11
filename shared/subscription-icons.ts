export interface SubscriptionIconPreset { key: string; group: 'brand' | 'semantic'; label: string; colors: readonly [string, string]; keywords: readonly string[] }
// 唯一预设清单：前端图标网格与后端白名单都从这里取键。
export const SUBSCRIPTION_ICON_PRESETS: readonly SubscriptionIconPreset[] = [
  { key: 'openai', group: 'brand', label: 'ChatGPT', colors: ['#27B59B', '#0A7A65'], keywords: ['chatgpt', 'openai'] },
  { key: 'claude', group: 'brand', label: 'Claude', colors: ['#D98B69', '#A94F31'], keywords: ['claude', 'anthropic'] },
  { key: 'github', group: 'brand', label: 'GitHub', colors: ['#5B6068', '#202329'], keywords: ['github', 'copilot'] },
  { key: 'icloud', group: 'brand', label: 'iCloud', colors: ['#63B7FF', '#1676D2'], keywords: ['icloud'] },
  { key: 'notion', group: 'brand', label: 'Notion', colors: ['#5A5751', '#24231F'], keywords: ['notion'] },
  { key: 'netflix', group: 'brand', label: 'Netflix', colors: ['#D93831', '#8B0710'], keywords: ['netflix', '奈飞'] },
  { key: 'spotify', group: 'brand', label: 'Spotify', colors: ['#2ED672', '#138A3E'], keywords: ['spotify'] },
  { key: 'bilibili', group: 'brand', label: '哔哩哔哩', colors: ['#FF8AA8', '#D94E79'], keywords: ['bilibili', '哔哩', 'b站'] },
  { key: 'tencent-video', group: 'brand', label: '腾讯视频', colors: ['#FF8D32', '#D94C00'], keywords: ['腾讯视频'] },
  { key: 'iqiyi', group: 'brand', label: '爱奇艺', colors: ['#3BD641', '#008F05'], keywords: ['iqiyi', '爱奇艺'] },
  { key: 'netease-music', group: 'brand', label: '网易云音乐', colors: ['#E33546', '#960617'], keywords: ['网易云', 'netease'] },
  { key: 'baidu-pan', group: 'brand', label: '百度网盘', colors: ['#4B54F2', '#1720B5'], keywords: ['百度网盘', 'baidu'] },
  { key: 'youtube', group: 'brand', label: 'YouTube', colors: ['#F23855', '#A60021'], keywords: ['youtube'] },
  { key: 'nintendo', group: 'brand', label: 'Nintendo', colors: ['#EE4A4E', '#A60E14'], keywords: ['nintendo', '任天堂', 'switch online'] },
  { key: 'aliyun', group: 'brand', label: '阿里云', colors: ['#FF8A31', '#CF4C00'], keywords: ['aliyun', '阿里云'] },
  { key: 'apple-music', group: 'brand', label: 'Apple Music', colors: ['#F04C5C', '#A80E20'], keywords: ['apple music', '苹果音乐'] },
  { key: 'semantic:home', group: 'semantic', label: '住房', colors: ['#7A8796', '#47505B'], keywords: ['房租', '住房', '房贷', 'rent'] },
  { key: 'semantic:fitness', group: 'semantic', label: '健身', colors: ['#F2A63B', '#A95400'], keywords: ['健身', '私教', 'fitness', 'gym'] },
  { key: 'semantic:insurance', group: 'semantic', label: '保险', colors: ['#858A92', '#474A50'], keywords: ['保险', 'insurance'] },
  { key: 'semantic:cloud', group: 'semantic', label: '云存储', colors: ['#69A5ED', '#366DAF'], keywords: ['云', '存储', '服务器', 'cloud', 'storage'] },
  { key: 'semantic:music', group: 'semantic', label: '音乐', colors: ['#D988AB', '#A44E77'], keywords: ['音乐', 'music'] },
  { key: 'semantic:badge', group: 'semantic', label: '通用', colors: ['#8B9CD4', '#5264A4'], keywords: [] },
  // 已存储的旧键仍是公开预设，避免已有订阅失去手选图标。
  { key: 'home', group: 'semantic', label: '住房', colors: ['#7A8796', '#47505B'], keywords: [] },
  { key: 'insurance', group: 'semantic', label: '保险', colors: ['#858A92', '#474A50'], keywords: [] },
];
export const SUBSCRIPTION_ICON_KEYS = SUBSCRIPTION_ICON_PRESETS.map(p => p.key);
export function matchSubscriptionIcon(name: string, category = ''): string {
  const match = (text: string, group: SubscriptionIconPreset['group']) => SUBSCRIPTION_ICON_PRESETS.find(p => p.group === group && p.keywords.some(k => text.toLocaleLowerCase().includes(k)));
  return (match(name, 'brand') ?? match(name, 'semantic') ?? match(category, 'semantic'))?.key ?? 'semantic:badge';
}
export function resolveSubscriptionIcon(icon: string | undefined, name: string, category = ''): { key: string; image: string | null } {
  const auto = matchSubscriptionIcon(name, category);
  if (icon && SUBSCRIPTION_ICON_KEYS.includes(icon)) return { key: icon, image: null };
  if (icon?.startsWith('upload:') && /^[a-zA-Z0-9_-]+$/.test(icon.slice(7))) return { key: auto, image: `/api/subscription-icons/${icon.slice(7)}` };
  if (icon?.startsWith('url:https://') && icon.length <= 512) {
    try {
      const url = new URL(icon.slice(4));
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) return { key: auto, image: url.href };
    } catch { return { key: auto, image: null }; }
  }
  return { key: auto, image: null };
}
