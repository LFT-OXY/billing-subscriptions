import { parseAmount } from '../../shared/money.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import type { Platform, StandardRow } from '../domain/types.ts';
import { RuleError } from '../services/errors.ts';
import { parseCsv } from './csv.ts';
import { excelSerialToDateTime, readXlsxFirstSheet } from './xlsx.ts';

export type BillFormat = 'alipay-app-csv' | 'alipay-web-csv' | 'wechat-csv' | 'wechat-xlsx';
export interface ParsedBill {
  platform: Platform;
  format: BillFormat;
  rows: StandardRow[];
  /** 表头之后日期或金额解析不了、被跳过的数据行数（空行与尾部汇总不算） */
  skippedMalformed: number;
}

// 每种格式：用于定位表头的必备列，以及标准字段对应的列名（按内容匹配表头，不靠固定行号）
interface Layout {
  platform: Platform;
  required: string[];
  cols: { time: string; direction: string; amount: string; counterparty: string; goods: string; payMethod?: string; status: string; platformTxId: string; merchantOrderId: string; txType: string; note: string };
}
const LAYOUTS: Record<BillFormat, Layout> = {
  'alipay-app-csv': {
    platform: 'alipay', required: ['交易时间', '交易订单号', '收/付款方式', '金额'],
    cols: { time: '交易时间', direction: '收/支', amount: '金额', counterparty: '交易对方', goods: '商品说明', payMethod: '收/付款方式', status: '交易状态', platformTxId: '交易订单号', merchantOrderId: '商家订单号', txType: '交易分类', note: '备注' },
  },
  'alipay-web-csv': {
    platform: 'alipay', required: ['交易号', '交易创建时间', '金额（元）'],
    cols: { time: '交易创建时间', direction: '收/支', amount: '金额（元）', counterparty: '交易对方', goods: '商品名称', status: '交易状态', platformTxId: '交易号', merchantOrderId: '商家订单号', txType: '类型', note: '备注' },
  },
  'wechat-csv': {
    platform: 'wechat', required: ['交易时间', '交易单号', '当前状态', '金额(元)'],
    cols: { time: '交易时间', direction: '收/支', amount: '金额(元)', counterparty: '交易对方', goods: '商品', payMethod: '支付方式', status: '当前状态', platformTxId: '交易单号', merchantOrderId: '商户单号', txType: '交易类型', note: '备注' },
  },
  'wechat-xlsx': { platform: 'wechat', required: [], cols: { time: '', direction: '', amount: '', counterparty: '', goods: '', status: '', platformTxId: '', merchantOrderId: '', txType: '', note: '' } },
};
LAYOUTS['wechat-xlsx'] = { ...LAYOUTS['wechat-csv'] };
// 网页版没有付款方式列：用一个固定名称，让用户一次性对应到账户
export const ALIPAY_WEB_PAY_METHOD = '支付宝网页账单';

const clean = (v: unknown) => String(v ?? '').replace(/[\t ]/g, '').trim();
// 平台用「/」表示空值
const blankSlash = (v: string) => (v === '/' ? '' : v);

function findHeader(table: (string | number)[][], required: string[]) {
  return table.findIndex((r) => {
    const cells = r.map(clean);
    return required.every((h) => cells.includes(h));
  });
}
function toRows(table: (string | number)[][], format: BillFormat, headerIdx: number): Pick<ParsedBill, 'rows' | 'skippedMalformed'> {
  const L = LAYOUTS[format];
  const header = table[headerIdx].map(clean);
  const col = (name: string | undefined) => (name ? header.indexOf(name) : -1);
  const idx = Object.fromEntries(Object.entries(L.cols).map(([k, v]) => [k, col(v)])) as Record<keyof Layout['cols'], number>;
  const rows: StandardRow[] = [];
  let skippedMalformed = 0;
  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i];
    const first = clean(r[0]);
    if (/^-{5,}/.test(first)) break; // 网页版尾部汇总前的分隔线
    if (r.every((c) => clean(c) === '')) continue;
    const get = (k: keyof Layout['cols']) => (idx[k] >= 0 ? r[idx[k]] : '');
    const rawTime = get('time');
    const time = typeof rawTime === 'number' ? excelSerialToDateTime(rawTime) : clean(rawTime);
    if (!/^\d{4}-\d{2}-\d{2}/.test(time)) { skippedMalformed++; continue; }
    const rawAmount = get('amount');
    const amount = typeof rawAmount === 'number' ? Math.round(rawAmount * 100) : parseAmount(clean(rawAmount));
    if (amount == null) { skippedMalformed++; continue; }
    const raw: Record<string, string> = {};
    header.forEach((h, j) => { if (h) raw[h] = typeof r[j] === 'number' ? String(r[j]) : clean(r[j]); });
    const direction = clean(get('direction'));
    rows.push({
      line: i + 1, time, direction: format === 'alipay-web-csv' && !direction ? '不计收支' : direction, amount: Math.abs(amount),
      counterparty: blankSlash(clean(get('counterparty'))), goods: blankSlash(clean(get('goods'))),
      payMethod: format === 'alipay-web-csv' ? ALIPAY_WEB_PAY_METHOD : blankSlash(clean(get('payMethod'))), status: clean(get('status')),
      platformTxId: blankSlash(clean(get('platformTxId'))), merchantOrderId: blankSlash(clean(get('merchantOrderId'))), txType: blankSlash(clean(get('txType'))),
      note: blankSlash(clean(get('note'))), raw,
    });
  }
  return { rows, skippedMalformed };
}

/** 严格按 UTF-8 解码；字节不是合法 UTF-8 时返回 null */
function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
}
function decodeText(bytes: Uint8Array): string[] {
  const utf8 = decodeUtf8(bytes);
  // 支付宝固定导出 GB18030
  return [...(utf8 == null ? [] : [utf8]), new TextDecoder('gb18030').decode(bytes)];
}

export function parseBill(bytes: Uint8Array): ParsedBill {
  const unsupported = () => new RuleError(t.rule.unsupportedFile, 'file');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let table: (string | number)[][];
    try {
      table = readXlsxFirstSheet(bytes);
    } catch {
      throw unsupported();
    }
    const h = findHeader(table, LAYOUTS['wechat-xlsx'].required);
    if (h < 0) throw unsupported();
    return { platform: 'wechat', format: 'wechat-xlsx', ...toRows(table, 'wechat-xlsx', h) };
  }
  for (const text of decodeText(bytes)) {
    const table = parseCsv(text);
    for (const format of ['alipay-app-csv', 'alipay-web-csv', 'wechat-csv'] as const) {
      const h = findHeader(table, LAYOUTS[format].required);
      if (h >= 0) return { platform: LAYOUTS[format].platform, format, ...toRows(table, format, h) };
    }
  }
  throw unsupported();
}
