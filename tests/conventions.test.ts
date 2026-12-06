// 项目约定的自动检查：界面文字集中管理；红色只用于可能漏扣与危险操作
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(n) ? [p] : [];
  });
}
const rel = (p: string) => path.relative(root, p);
// 去掉注释后再查
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

describe('界面文字全部来自消息目录（shared/i18n/zh-CN*.ts）', () => {
  it('src/ 下的组件与页面不出现中文字面量', () => {
    const CJK = /[一-龥]/;
    // 订阅图标的首字是图标内容，不是界面文字
    const allowed = new Set(['src/components/common.tsx:SICON']);
    const hits: string[] = [];
    for (const f of files(path.join(root, 'src'), /\.(tsx?|css)$/)) {
      stripComments(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
        if (!CJK.test(line)) return;
        if (rel(f) === 'src/components/common.tsx' && /^\s*(icloud|nintendo|iqiyi):/.test(line) && allowed.has('src/components/common.tsx:SICON')) return;
        hits.push(`${rel(f)}:${i + 1}  ${line.trim().slice(0, 80)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

describe('红色（danger 令牌）只用于可能漏扣与危险操作', () => {
  it('只在状态色映射、按钮危险变体与提示色映射里引用 danger', () => {
    // 这几处把「状态 → 颜色」集中定义一次，页面只能通过 tone / variant="destructive" 使用
    const ALLOWED = new Set(['src/components/common.tsx', 'src/components/ui/button.tsx', 'src/lib/toast.tsx', 'src/lib/types.ts', 'src/index.css']);
    const hits = files(path.join(root, 'src'), /\.(tsx?|css)$/)
      .filter((f) => !ALLOWED.has(rel(f)))
      .flatMap((f) => stripComments(readFileSync(f, 'utf8')).split('\n').map((l, i) => [rel(f), i + 1, l] as const))
      .filter(([, , l]) => /(text|bg|border|ring)-danger|tone="danger"|'danger'/.test(l))
      .map(([f, n, l]) => `${f}:${n}  ${l.trim().slice(0, 80)}`);
    expect(hits).toEqual([]);
  });
});

describe('图表系列色只用于图形，文字与数值用文字色令牌', () => {
  it('src/ 下不出现 text-chart-* 或用系列色变量给文字上色', () => {
    const hits = files(path.join(root, 'src'), /\.(tsx?|css)$/)
      .flatMap((f) => stripComments(readFileSync(f, 'utf8')).split('\n').map((l, i) => [rel(f), i + 1, l] as const))
      .filter(([, , l]) => /text-chart-|text-\[var\(--chart-|color:\s*var\(--chart-/.test(l))
      .map(([f, n, l]) => `${f}:${n}  ${l.trim().slice(0, 80)}`);
    expect(hits).toEqual([]);
  });
});
