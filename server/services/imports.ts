// 账单文件：保存原始文件、解析、导入、重新解析；原始文件只存在数据目录
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { removeUnder, resolveUnder } from './files.ts';
import path from 'node:path';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import { parseBill } from '../parsers/index.ts';
import { notFound, type Result } from './errors.ts';
import type { LedgerService } from './ledger.ts';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const safeExt = (name: string) => (/\.(csv|xlsx)$/i.exec(name)?.[1].toLowerCase() ?? 'bin');

export function previewFile(ledger: LedgerService, bytes: Uint8Array) {
  const bill = parseBill(bytes);
  return { platform: bill.platform, format: bill.format, platformLabel: t.platform[bill.platform], formatLabel: t.format[bill.format], ...ledger.previewRows(bill.platform, bill.rows), skippedMalformed: bill.skippedMalformed };
}
export function importFile(ledger: LedgerService, dataDir: string, fileName: string, bytes: Uint8Array) {
  const bill = parseBill(bytes);
  const rel = path.join('imports', ledger.ledgerId, `${randomUUID()}.${safeExt(fileName)}`);
  const abs = path.join(dataDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  try {
    return ledger.importRows({ platform: bill.platform, format: bill.format, fileName: path.basename(fileName).slice(0, 200), rows: bill.rows, skippedMalformed: bill.skippedMalformed, fileHash: sha256(bytes), filePath: rel });
  } catch (e) {
    removeUnder(dataDir, rel);
    throw e;
  }
}
export function readBatchFile(ledger: LedgerService, dataDir: string, batchId: string) {
  const b = ledger.getBatch(batchId) ?? notFound(t.rule.batchNotFound);
  if (!b.filePath) notFound(t.rule.batchNotFound);
  try {
    return { batch: b, bytes: readFileSync(resolveUnder(dataDir, b.filePath!)) };
  } catch {
    return notFound(t.rule.batchNotFound);
  }
}
export function reparseBatch(ledger: LedgerService, dataDir: string, batchId: string): Result {
  const { batch, bytes } = readBatchFile(ledger, dataDir, batchId);
  const bill = parseBill(bytes);
  const res = ledger.importRows({ platform: bill.platform, format: bill.format, fileName: batch.fileName, rows: bill.rows, batchId: batch.id });
  return { ok: true, message: t.result.reparsed(res.data.draftCount) };
}
export function undoBatchWithFile(ledger: LedgerService, dataDir: string, batchId: string) {
  const res = ledger.undoBatch(batchId);
  // 撤销批次时一并删除原始文件
  if (res.data.filePath) {
    removeUnder(dataDir, res.data.filePath);
    ledger.clearBatchFile(batchId);
  }
  return { ok: res.ok, message: res.message };
}
