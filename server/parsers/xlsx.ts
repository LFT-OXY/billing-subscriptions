import { strFromU8, unzipSync } from 'fflate';

const decodeXml = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    return String.fromCodePoint(k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join('');
const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};

export interface XlsxLimits { entryBytes: number; totalBytes: number }
// 解压上限：单个条目与本次解压总量。真实微信账单一年也远小于此
export const XLSX_LIMITS: XlsxLimits = { entryBytes: 32 * 1024 * 1024, totalBytes: 64 * 1024 * 1024 };

/** 读取 XLSX 第一张表为二维字符串数组；数字单元格保留为数字。只解压需要的条目，解压后大小超过上限时抛错 */
export function readXlsxFirstSheet(bytes: Uint8Array, limits: XlsxLimits = XLSX_LIMITS): (string | number)[][] {
  let total = 0;
  // fflate 按中央目录里声明的原始大小分配输出缓冲且不再扩容，所以在筛选时卡住声明大小就卡住了实际内存
  const extract = (names: string[]) => unzipSync(bytes, {
    filter: (f) => {
      if (!names.includes(f.name)) return false;
      total += f.originalSize;
      if (f.originalSize > limits.entryBytes || total > limits.totalBytes) throw new Error('xlsx entry too large');
      return true;
    },
  });
  const meta = extract(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml']);
  const read = (files: Record<string, Uint8Array>, name: string) => (files[name] ? strFromU8(files[name]) : null);
  const shared = [...(read(meta, 'xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = read(meta, 'xl/workbook.xml');
  const rels = read(meta, 'xl/_rels/workbook.xml.rels');
  const firstRid = wb?.match(/<sheet\b[^>]*r:id="([^"]+)"/)?.[1];
  if (firstRid && rels) {
    const target = rels.match(new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`))?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = read(extract([sheetPath]), sheetPath);
  if (!sheet) throw new Error('no sheet');
  const out: (string | number)[][] = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: (string | number)[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const inner = cm[2] ?? '';
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value: string | number = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = texts(inner);
      else if (type === 'str' || type === 'b' || type === 'e') value = decodeXml(v ?? '');
      else if (v != null) value = Number(v);
      const idx = ref ? colIndex(ref) : row.length;
      while (row.length < idx) row.push('');
      row[idx] = value;
    }
    out.push(row);
  }
  return out;
}

/** Excel 日期序列号 → 'YYYY-MM-DD HH:MM:SS'（1900 日期系统） */
export function excelSerialToDateTime(serial: number) {
  const ms = Math.round((serial - 25569) * 86400) * 1000;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
