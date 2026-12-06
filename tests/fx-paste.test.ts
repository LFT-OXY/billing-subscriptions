// 粘贴「日期,汇率」两列文本的解析与预览（工单 12-06-billing-p2-reports #10）
import { describe, expect, it } from 'vitest';
import { parseRatePaste, splitBatchError } from '@/lib/fx-paste';
import { t } from '@/lib/i18n';

const m = t.ui.settings.fxPaste;

describe('粘贴汇率文本', () => {
  it('逗号、中文逗号、制表符、空格分隔都认；日期可写成斜杠或点，统一成 YYYY-MM-DD；空行忽略', () => {
    const rows = parseRatePaste('2026-11-01,7.1\n\n2026/11/2，7.12\n2026.11.3\t7.13\n2026-11-04  7.14\n');
    expect(rows).toEqual([
      { line: 1, raw: '2026-11-01,7.1', date: '2026-11-01', rate: 7.1, error: null },
      { line: 3, raw: '2026/11/2，7.12', date: '2026-11-02', rate: 7.12, error: null },
      { line: 4, raw: '2026.11.3\t7.13', date: '2026-11-03', rate: 7.13, error: null },
      { line: 5, raw: '2026-11-04  7.14', date: '2026-11-04', rate: 7.14, error: null },
    ]);
  });
  it('首行是不含数字的表头时跳过', () => {
    expect(parseRatePaste('日期,汇率\n2026-11-01,7.1').map((r) => r.line)).toEqual([2]);
  });
  it('无效行写明原因：不是两列、日期不存在、汇率不是正数、日期重复', () => {
    const rows = parseRatePaste('2026-11-01\n2026-02-30,7.1\n2026-11-02,0\n2026-11-03,abc\n2026-11-04,-7\n2026-11-05,7.1,8\n2026-11-06,7.2\n2026-11-06,7.3');
    expect(rows.map((r) => [r.line, r.error])).toEqual([
      [1, m.badColumns],
      [2, m.badDate],
      [3, m.badRate],
      [4, m.badRate],
      [5, m.badRate],
      [6, m.badColumns],
      [7, null],
      [8, m.duplicate('2026-11-06')],
    ]);
  });
  it('空文本没有行', () => {
    expect(parseRatePaste('  \n ')).toEqual([]);
  });
});

describe('批量保存被拒时错误放在哪', () => {
  it('表单里有的字段显示在字段旁，其余显示在操作按钮附近，不会被吞掉', () => {
    expect(splitBatchError({ message: '日期格式不对', field: 'from' }, ['from', 'to', 'rate'], [])).toEqual({ fields: { from: '日期格式不对' }, rows: {}, general: null });
    expect(splitBatchError({ message: '不支持的币种', field: 'currency' }, ['from', 'to', 'rate'], [])).toEqual({ fields: {}, rows: {}, general: '不支持的币种' });
    expect(splitBatchError({ message: '一次最多 366 条', field: 'items' }, [], [1, 2])).toEqual({ fields: {}, rows: {}, general: '一次最多 366 条' });
    expect(splitBatchError({ message: '网络出错了' }, [], [])).toEqual({ fields: {}, rows: {}, general: '网络出错了' });
  });
  it('逐行错误按请求里的序号对回预览的行号，总的原因也显示出来', () => {
    const r = splitBatchError({ message: '有 1 行不对', field: 'items', rows: [{ index: 1, field: 'rate', message: '汇率要大于 0' }] }, [], [2, 5, 7]);
    expect(r).toEqual({ fields: {}, rows: { 5: '汇率要大于 0' }, general: '有 1 行不对' });
  });
});
