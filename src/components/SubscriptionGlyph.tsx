import type { ReactNode } from 'react';

/** 品牌感图形沿用已确认原型的轮廓，语义图形用半透明填充与描边形成双色。 */
export function SubscriptionGlyph({ preset }: { preset: string }) {
  let shape: ReactNode;
  switch (preset) {
    case 'openai': shape = <>{[0, 60, 120, 180, 240, 300].map(angle => <circle key={angle} cx="12" cy="8.1" r="3.25" transform={`rotate(${angle} 12 12)`} />)}</>; break;
    case 'claude': shape = <path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3.5 3.5M14.9 14.9l3.5 3.5M18.4 5.6l-3.5 3.5M9.1 14.9l-3.5 3.5" />; break;
    case 'github': shape = <><path fill="currentColor" fillOpacity=".2" d="M5 9 4 4l5 2h6l5-2-1 5c3 8-2 11-7 11S2 17 5 9Z" /><path d="M5 9 4 4l5 2h6l5-2-1 5c3 8-2 11-7 11S2 17 5 9ZM9 13v2m6-2v2M9 20v2m6-2v2" /></>; break;
    case 'icloud': shape = <path fill="currentColor" stroke="none" d="M7.35 17.65h9.2a3.85 3.85 0 0 0 .33-7.68A5.45 5.45 0 0 0 6.3 9.2a4.25 4.25 0 0 0 1.05 8.45Z" />; break;
    case 'notion': shape = <><rect x="4" y="3.5" width="16" height="17" rx="2.6" /><path d="M8.5 17V7.2l7 9.8V7" /></>; break;
    case 'netflix': shape = <g fill="currentColor" stroke="none"><path d="M6.8 3h3.15l7.25 18H14.1z" /><path d="M6.8 3h3.1v18H6.8zM14.1 3h3.1v18h-3.1z" fillOpacity=".7" /></g>; break;
    case 'spotify': shape = <><circle cx="12" cy="12" r="8.6" /><path d="M7.3 9.3c3.4-.9 6.5-.5 9.3 1M7.9 12.4c2.8-.65 5.2-.33 7.6 1M8.6 15.3c1.8-.35 3.4-.13 5.1.65" /></>; break;
    case 'bilibili': shape = <><rect x="3" y="6.4" width="18" height="13" rx="3.2" /><path d="m7 3.5 3 3M17 3.5l-3 3M7.3 11v1M16.7 11v1M8 15.2c2.4 1.5 5.6 1.5 8 0" /></>; break;
    case 'youtube': case 'iqiyi': shape = <><rect x="3" y="5" width="18" height="14" rx="4" /><path d="m10 8.5 6 3.5-6 3.5z" fill="currentColor" /></>; break;
    case 'tencent-video': shape = <><path d="m6.2 4.7 12.2 7.3-12.2 7.3z" fill="currentColor" fillOpacity=".25" /><path d="M18.4 3.5v3.2M16.8 5.1h3.2" /></>; break;
    case 'netease-music': shape = <><circle cx="12" cy="12" r="8" /><path d="M15 5v8.5c0 3-5 4-6.5 1.4-1.2-2.2.5-4.9 2.9-4.9 2 0 2.5 2.6.6 3.4M15 5l3-1" /></>; break;
    case 'apple-music': case 'semantic:music': shape = <><path d="M9 18V6.2l8.8-2v11.6" /><circle cx="6.4" cy="18" r="2.7" fill="currentColor" fillOpacity=".3" /><circle cx="15.2" cy="15.8" r="2.7" fill="currentColor" fillOpacity=".3" /></>; break;
    case 'aliyun': shape = <><path d="M9 6H5v12h4M15 6h4v12h-4M9 12h6" /><path d="M5 6h4v12H5zM15 6h4v12h-4z" fill="currentColor" fillOpacity=".2" stroke="none" /></>; break;
    case 'baidu-pan': case 'semantic:cloud': shape = <><path d="M7.2 17.5h9.2a3.8 3.8 0 0 0 .3-7.58A5.2 5.2 0 0 0 6.4 9.5a4.05 4.05 0 0 0 .8 8Z" fill="currentColor" fillOpacity=".22" /><path d="M8 13.8h1M11.5 13.8h1M15 13.8h1" /></>; break;
    case 'nintendo': shape = <><rect x="3" y="4.5" width="8" height="15" rx="3" /><rect x="13" y="4.5" width="8" height="15" rx="3" /><circle cx="7" cy="9" r="1.5" fill="currentColor" /><path d="M15.5 8.5h3M17 7v3M15.5 16h3" /></>; break;
    case 'home': case 'semantic:home': shape = <><path d="m4 10.2 8-6 8 6v9.3H4z" fill="currentColor" fillOpacity=".22" /><path d="M9.2 19.5v-5.7h5.6v5.7" /></>; break;
    case 'semantic:fitness': shape = <><path d="M4 9v6M7 6.8v10.4M17 6.8v10.4M20 9v6M7 12h10" /><rect x="5" y="7" width="3" height="10" rx="1" fill="currentColor" fillOpacity=".3" /><rect x="16" y="7" width="3" height="10" rx="1" fill="currentColor" fillOpacity=".3" /></>; break;
    case 'insurance': case 'semantic:insurance': shape = <><path d="M12 3.2 19.2 6v5.6c0 4.4-3 7.5-7.2 9.2-4.2-1.7-7.2-4.8-7.2-9.2V6z" fill="currentColor" fillOpacity=".22" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>; break;
    default: shape = <><path d="m12 3 8 5v8l-8 5-8-5V8z" fill="currentColor" fillOpacity=".2" /><path d="m12 7 4 5-4 5-4-5z" fill="currentColor" fillOpacity=".6" /></>;
  }
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-[64%] text-white" focusable="false" aria-hidden>{shape}</svg>;
}
