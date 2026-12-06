// 日期一律用 'YYYY-MM-DD' 字符串，按 UTC 计算，避免时区漂移。
const pd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const iso = (dt: Date) => dt.toISOString().slice(0, 10);

export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(pd(s)) === s;
export const addDays = (s: string, n: number) => {
  const x = pd(s);
  x.setUTCDate(x.getUTCDate() + n);
  return iso(x);
};
/** a − b，单位天 */
export const diffDays = (a: string, b: string) => Math.round((pd(a).getTime() - pd(b).getTime()) / 86400000);
/** 按锚定日加月：目标月份没有锚定日时取月末 */
export function addMonthsAnchored(s: string, n: number, anchorDay: number) {
  const x = pd(s);
  const y = x.getUTCFullYear();
  const m = x.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(anchorDay, last))));
}
export const monthOf = (s: string) => s.slice(0, 7);
/** 'YYYY-MM' 加减月份 */
export function addMonths(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1 + n, 1));
  return iso(x).slice(0, 7);
}
/** 'YYYY-MM' 的最后一天 */
export const monthEnd = (ym: string) => addDays(`${addMonths(ym, 1)}-01`, -1);
export const dayOfMonth = (s: string) => Number(s.slice(8, 10));
export const weekdayIndex = (s: string) => pd(s).getUTCDay();

/** 某时区的「今天」 */
export function todayIn(timeZone: string, now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
