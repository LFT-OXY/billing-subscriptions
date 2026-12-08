import { useSyncExternalStore } from 'react';

/**
 * 开场过场的状态：play 播放中（页面内容先压住）→ land 卡片飞向品牌位、页面内容升起 → off 结束。
 * 「每次打开应用都播、刷新不播」用标签页级的 sessionStorage 标记：标记不存在时播放并写入；
 * 刷新保留标记所以不播，新标签页没有标记所以播；登录成功时清掉标记，同一标签页里进入外壳时再播。
 */
export type IntroPhase = 'play' | 'land' | 'off';
const KEY = 'bs.intro.seen';
let phase: IntroPhase | null = null;
const subs = new Set<() => void>();

function seenInThisTab() {
  try {
    const seen = sessionStorage.getItem(KEY) === '1';
    sessionStorage.setItem(KEY, '1');
    return seen;
  } catch (e) {
    // 存储被禁用（SecurityError）或已满（QuotaExceededError）时浏览器抛 DOMException：
    // 这时记不住「播过」，宁可不播，免得每次刷新都播；其他异常照常抛出
    if (!(e instanceof DOMException)) throw e;
    return true;
  }
}
// 第一次读取时才决定播不播（只在进入外壳后读），之后同一页面内保持不变
function current(): IntroPhase {
  if (phase === null) phase = seenInThisTab() ? 'off' : 'play';
  return phase;
}
export function setIntroPhase(next: IntroPhase) {
  if (current() === next) return;
  phase = next;
  subs.forEach((f) => f());
}
/** 登录（含首次创建管理员、接受邀请）成功后调用：同一标签页里下次进入外壳时播放开场 */
export function resetIntro() {
  try {
    sessionStorage.removeItem(KEY);
  } catch (e) {
    // 存储被禁用时抛 DOMException：标记本来就写不进去，下次读取同样按「不播」处理，可以忽略
    if (!(e instanceof DOMException)) throw e;
  }
  phase = null;
}
export function useIntroPhase() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), current, () => 'off' as const);
}
