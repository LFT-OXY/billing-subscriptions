// 金额一律用整数最小单位：人民币、美元为「分」，日元为「1 日元」。
export const CURRENCIES = {
  CNY: { symbol: '¥', digits: 2 },
  USD: { symbol: '$', digits: 2 },
  JPY: { symbol: 'JP¥', digits: 0 },
} as const;
export type Currency = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as Currency[];

export const isCurrency = (x: unknown): x is Currency => typeof x === 'string' && Object.hasOwn(CURRENCIES, x);

/** 主单位（元）→ 最小单位 */
export const toMinor = (amount: number, cur: Currency = 'CNY') => Math.round(amount * 10 ** CURRENCIES[cur].digits);
/** 最小单位 → 主单位（元） */
export const toMajor = (minor: number, cur: Currency = 'CNY') => minor / 10 ** CURRENCIES[cur].digits;

/** 解析用户或账单里的金额文本（可带 ¥、千分位、空格），返回最小单位；无法解析返回 null */
export function parseAmount(text: string, cur: Currency = 'CNY'): number | null {
  const cleaned = text.replace(/[¥￥$,\s]/g, '').replace(/^JP/, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return toMinor(Number(cleaned), cur);
}

export function formatMoney(minor: number, cur: Currency = 'CNY', opts: { sign?: boolean } = {}) {
  const c = CURRENCIES[cur];
  const s = Math.abs(toMajor(minor, cur)).toLocaleString('zh-CN', { minimumFractionDigits: c.digits, maximumFractionDigits: c.digits });
  const sign = minor < 0 ? '−' : opts.sign && minor > 0 ? '+' : '';
  return sign + c.symbol + s;
}

/** 按汇率（1 主单位外币 = rate 人民币）折合为人民币分 */
export const convertToBase = (minor: number, cur: Currency, rate: number) =>
  cur === 'CNY' ? minor : Math.round(toMajor(minor, cur) * rate * 100);
/** convertToBase 的反向：人民币分按汇率（1 主单位外币 = rate 人民币）折合为外币最小单位 */
export const convertFromBase = (cnyMinor: number, cur: Currency, rate: number) =>
  cur === 'CNY' ? cnyMinor : toMinor(toMajor(cnyMinor, 'CNY') / rate, cur);
