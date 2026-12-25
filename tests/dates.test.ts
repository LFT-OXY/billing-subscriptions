import { describe, expect, it } from 'vitest';
import { addDays, addMonths, addMonthsAnchored, diffDays, isIsoDate, monthEnd } from '../shared/dates.ts';

describe('isIsoDate', () => {
  it('接受补零的年月日和闰年的 2 月 29 日', () => {
    expect(isIsoDate('2024-01-09')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('9999-12-31')).toBe(true);
  });
  it('整百年只有能被 400 整除才是闰年', () => {
    expect(isIsoDate('1900-02-29')).toBe(false);
    expect(isIsoDate('2000-02-29')).toBe(true);
  });
  it.each([
    '2023-02-29', '2024-02-30', '2024-04-31', '2024-00-01', '2024-13-01', '2024-01-00',
  ])('拒绝不存在的日期 %s', (date) => {
    expect(isIsoDate(date)).toBe(false);
  });
  it.each([
    '', '24-01-01', '2024-1-01', '2024-01-1', '2024/01/01', ' 2024-01-01', '2024-01-01T00:00:00Z',
  ])('拒绝非 YYYY-MM-DD 格式：%j', (date) => {
    expect(isIsoDate(date)).toBe(false);
  });
  it.each([null, undefined, 20240101])('拒绝非字符串：%s', (value) => {
    expect(isIsoDate(value)).toBe(false);
  });
});

describe('addDays', () => {
  it('平年 2 月 28 日后是 3 月 1 日，闰年多一天', () => {
    expect(addDays('2023-02-28', 1)).toBe('2023-03-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });
  it('正负偏移可以跨年，偏移 0 天保留原日期', () => {
    expect(addDays('2023-12-31', 2)).toBe('2024-01-02');
    expect(addDays('2024-01-01', -1)).toBe('2023-12-31');
    expect(addDays('2024-02-29', 0)).toBe('2024-02-29');
  });
});

describe('diffDays', () => {
  it('前一个日期减后一个日期，跨年保留正负号，同日为 0', () => {
    expect(diffDays('2024-01-01', '2023-12-31')).toBe(1);
    expect(diffDays('2023-12-31', '2024-01-01')).toBe(-1);
    expect(diffDays('2024-02-29', '2024-02-29')).toBe(0);
  });
  it('跨过闰日时多算一天', () => {
    expect(diffDays('2023-03-01', '2023-02-28')).toBe(1);
    expect(diffDays('2024-03-01', '2024-02-28')).toBe(2);
  });
});

describe('addMonthsAnchored', () => {
  it('31 日在短月落到月末，之后恢复到 31 日', () => {
    expect(addMonthsAnchored('2023-01-31', 1, 31)).toBe('2023-02-28');
    expect(addMonthsAnchored('2023-02-28', 1, 31)).toBe('2023-03-31');
    expect(addMonthsAnchored('2023-03-31', 1, 31)).toBe('2023-04-30');
  });
  it('往前推到闰年 2 月取 29 日，往后一年取平年 2 月末', () => {
    expect(addMonthsAnchored('2024-03-31', -1, 31)).toBe('2024-02-29');
    expect(addMonthsAnchored('2024-02-29', 12, 29)).toBe('2025-02-28');
  });
  it('跨年回退时用指定的锚定日，而不是起始日', () => {
    expect(addMonthsAnchored('2024-01-31', -1, 15)).toBe('2023-12-15');
  });
});

describe('addMonths', () => {
  it('跨年后仍返回补零的 YYYY-MM', () => {
    expect(addMonths('2023-12', 1)).toBe('2024-01');
    expect(addMonths('2024-01', -1)).toBe('2023-12');
  });
  it('支持超过一年的正负偏移和零偏移', () => {
    expect(addMonths('2023-12', 14)).toBe('2025-02');
    expect(addMonths('2025-02', -14)).toBe('2023-12');
    expect(addMonths('2024-02', 0)).toBe('2024-02');
  });
});

describe('monthEnd', () => {
  it('区分平年和闰年的 2 月末', () => {
    expect(monthEnd('2023-02')).toBe('2023-02-28');
    expect(monthEnd('2024-02')).toBe('2024-02-29');
  });
  it('小月止于 30 日，大月止于 31 日，12 月末仍在当年', () => {
    expect(monthEnd('2024-04')).toBe('2024-04-30');
    expect(monthEnd('2024-07')).toBe('2024-07-31');
    expect(monthEnd('2024-12')).toBe('2024-12-31');
  });
});
