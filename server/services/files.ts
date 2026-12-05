// 数据目录里的文件操作：删除、读取前解析符号链接，并确认路径仍在数据目录的指定子目录内
import { existsSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';

const ALLOWED_TOP = new Set(['imports', 'backups']);

/** 把数据目录下的相对路径解析为真实绝对路径；越出数据目录或不在允许的子目录里时抛错 */
export function resolveUnder(dataDir: string, rel: string) {
  const root = realpathSync(dataDir);
  const target = path.resolve(root, rel);
  const real = existsSync(target) ? realpathSync(target) : target;
  const relReal = path.relative(root, real);
  const parts = relReal.split(path.sep);
  if (!relReal || relReal.startsWith('..') || path.isAbsolute(relReal) || !ALLOWED_TOP.has(parts[0]) || parts.length < 2) {
    throw new Error(`refusing path outside data dir: ${rel}`);
  }
  return real;
}
export function removeUnder(dataDir: string, rel: string) {
  if (!existsSync(dataDir)) return;
  const target = resolveUnder(dataDir, rel);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}
