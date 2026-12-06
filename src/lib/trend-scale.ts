import { t } from '@/lib/i18n';

const STEPS = [1, 2, 2.5, 5, 10];
/** 每格取 1、2、2.5、5 乘 10 的幂，至少能覆盖 raw */
function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  return STEPS.map((k) => k * p).find((s) => s >= raw)!;
}

/**
 * 月度收支柱状图的纵轴（单位：分）。没有负值时从 0 起分 4 格；
 * 退款大于支出的月份支出为负，这时刻度向下延伸到负值，零线在中间
 */
export function trendScale(values: number[], top: number, height: number) {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  let ticks: number[];
  if (min === 0) {
    const step = max > 0 ? niceStep(max / 4) : 2500;
    ticks = [0, 1, 2, 3, 4].map((i) => i * step);
  } else {
    const step = niceStep((max - min) / 4);
    const lo = Math.floor(min / step);
    const hi = Math.ceil(max / step);
    // `|| 0` 去掉 -0
    ticks = Array.from({ length: hi - lo + 1 }, (_, i) => (lo + i) * step || 0);
  }
  const lo = ticks[0];
  const span = ticks[ticks.length - 1] - lo;
  return { ticks, y: (v: number) => top + height - ((v - lo) / span) * height };
}

/** 刻度文字用「万」简写；不足一万按元取整；负值用与金额相同的减号 */
export function tickLabel(minor: number) {
  const yuan = Math.abs(minor) / 100;
  const sign = minor < 0 ? '−' : '';
  if (yuan >= 10000) return sign + t.ui.reports.wan(String(Math.round((yuan / 10000) * 10) / 10));
  return sign + String(Math.round(yuan));
}
