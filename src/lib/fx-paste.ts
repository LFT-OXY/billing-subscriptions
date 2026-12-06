// 粘贴「日期,汇率」两列文本：前端解析成列表供预览，保存时后端再逐条校验
import { isIsoDate } from '@shared/dates.ts';
import { t } from './i18n';

export interface PasteRow {
  line: number;
  raw: string;
  date: string | null;
  rate: number | null;
  error: string | null;
}

const m = t.ui.settings.fxPaste;

/** 2026/11/2、2026.11.2 统一成 2026-11-02；格式不对返回原文，交给 isIsoDate 判无效 */
function normalizeDate(s: string) {
  const x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  return x ? `${x[1]}-${x[2].padStart(2, '0')}-${x[3].padStart(2, '0')}` : s;
}

export function parseRatePaste(text: string): PasteRow[] {
  const rows: PasteRow[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    // 从表格复制时常带一行表头：第一行有内容且不含数字就跳过
    if (!rows.length && !/\d/.test(line)) return;
    const cells = line.split(/[,，\t]|\s+/).map((c) => c.trim()).filter(Boolean);
    const row: PasteRow = { line: i + 1, raw, date: null, rate: null, error: null };
    rows.push(row);
    if (cells.length !== 2) return void (row.error = m.badColumns);
    const date = normalizeDate(cells[0]);
    if (!isIsoDate(date)) return void (row.error = m.badDate);
    row.date = date;
    const rate = /^\d+(\.\d+)?$/.test(cells[1]) ? Number(cells[1]) : Number.NaN;
    if (!(rate > 0)) return void (row.error = m.badRate);
    row.rate = rate;
    if (seen.has(date)) row.error = m.duplicate(date);
    seen.add(date);
  });
  return rows;
}

export interface BatchErrorBody { message: string; field?: string; rows?: { index: number; field: string; message: string }[] }
/** 批量保存被拒：表单里有的字段放字段旁，逐行错误按请求序号对回预览行号，其余（币种、条数上限等）放操作按钮附近 */
export function splitBatchError(e: BatchErrorBody, formFields: string[], lines: number[]): { fields: Record<string, string>; rows: Record<number, string>; general: string | null } {
  if (e.field && formFields.includes(e.field)) return { fields: { [e.field]: e.message }, rows: {}, general: null };
  const rows: Record<number, string> = {};
  for (const r of e.rows ?? []) if (lines[r.index] != null) rows[lines[r.index]] = r.message;
  return { fields: {}, rows, general: e.message };
}
