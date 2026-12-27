// 项目约定的自动检查：界面文字集中管理；红色只用于危险操作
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

describe('消息目录里没有旧模型的说法（流水统计 + 订阅提醒清单）', () => {
  it('shared/i18n 不出现余额、期初、校准、可能漏扣、无账单导入、转正；转账只出现在 MCP 拒收旧类型的说明里', () => {
    const OLD = /余额|期初|校准|可能漏扣|无账单导入|转正|转账/;
    const hits: string[] = [];
    for (const f of files(path.join(root, 'shared/i18n'), /\.ts$/)) {
      stripComments(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
        // 「余额宝」是支付宝的产品名；aiKindRemoved 是 AI 提交转账时的拒收原因，要点名被删的类型
        const s = line.replace(/余额宝/g, '');
        if (!OLD.test(s) || /^\s*aiKindRemoved:/.test(line)) return;
        hits.push(`${rel(f)}:${i + 1}  ${line.trim().slice(0, 80)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

describe('普通毛玻璃面板一律用不透明一档的 glass-pop，只有垫着渐隐底衬的两条导航用 glass；液态玻璃卡不受这一条约束', () => {
  it('src/ 里写了 glass 的地方都同时写了 glass-pop，桌面顶部胶囊与手机底部标签栏（aria-label={n.main}）除外', () => {
    const hits: string[] = [];
    for (const f of files(path.join(root, 'src'), /\.tsx$/)) {
      stripComments(readFileSync(f, 'utf8')).split('\n').forEach((line, i) => {
        if (!/['"` ]glass[ '"`]/.test(line) || line.includes('glass-pop')) return;
        if (rel(f) === 'src/components/Shell.tsx' && line.includes('aria-label={n.main}')) return;
        hits.push(`${rel(f)}:${i + 1}  ${line.trim().slice(0, 80)}`);
      });
    }
    expect(hits).toEqual([]);
  });
  it('液态玻璃卡（design-system.md「液态玻璃卡」，2026-12-08 放宽）用自己的 lg-* 类名，不借用普通毛玻璃的 glass 类', () => {
    const src = stripComments(readFileSync(path.join(root, 'src/components/GlassCard.tsx'), 'utf8'));
    expect(src).toMatch(/['"` ]lg-card[ '"`]/);
    expect(src.split('\n').filter((l) => /['"` ]glass(-pop)?[ '"`]/.test(l))).toEqual([]);
  });
});

describe('红色（danger 令牌）只用于危险操作', () => {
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

describe('写操作只经两个封装，组件里不另写 useMutation', () => {
  it('useMutation( 只出现在 useLedgerAction（账本）与 useApiMutation（非账本）里各一次', () => {
    const ALLOWED: Record<string, number> = { 'src/lib/queries.ts': 1, 'src/pages/SettingsShared.tsx': 1 };
    const hits = files(path.join(root, 'src'), /\.tsx?$/).flatMap((f) => {
      const n = (stripComments(readFileSync(f, 'utf8')).match(/\buseMutation\s*\(/g) ?? []).length;
      return n > (ALLOWED[rel(f)] ?? 0) ? [`${rel(f)}  useMutation( ×${n}`] : [];
    });
    expect(hits).toEqual([]);
  });
});

describe('蓝色操作色用 accent-c / accent-text，不用 Tailwind 的 accent（映射到灰色 --fill）', () => {
  it('src/ 下（shadcn 组件 src/components/ui/ 除外）不出现 bg-accent、border-accent 等灰色 accent 类与 var(--accent)', () => {
    // shadcn 组件里的 focus:bg-accent 就是要灰色悬停底，保留
    const GREY_ACCENT = /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|shadow|caret)-accent(?![\w-])|-accent-foreground\b|var\(--accent\)/;
    const hits = files(path.join(root, 'src'), /\.tsx?$/)
      .filter((f) => !rel(f).startsWith('src/components/ui/'))
      .flatMap((f) => stripComments(readFileSync(f, 'utf8')).split('\n').map((l, i) => [rel(f), i + 1, l] as const))
      .filter(([, , l]) => GREY_ACCENT.test(l))
      .map(([f, n, l]) => `${f}:${n}  ${l.trim().slice(0, 80)}`);
    expect(hits).toEqual([]);
  });
});

describe('日期、下拉、复选、单选与悬停提示用组件库，不用浏览器原生控件', () => {
  // title 是这些组件自己的属性（标题文字），不落到 DOM 上当悬停提示
  const TITLE_PROP = new Set(['PageHeader', 'CardTitle', 'EmptyState', 'ErrorState', 'ConfirmDialog', 'Frame', 'Tooltip']);
  // 往回找 title= 所在的 JSX 开标签名；跳过 {…} 里的表达式，遇到开标签外的 > 说明不在标签里
  function tagOf(src: string, at: number): string | null {
    let depth = 0;
    for (let i = at - 1; i >= 0; i--) {
      const c = src[i];
      if (c === '}') depth++;
      else if (c === '{') depth--;
      else if (depth === 0 && c === '>' && src[i - 1] !== '=') return null;
      else if (depth === 0 && c === '<') return /^<([A-Za-z][\w.]*)/.exec(src.slice(i))?.[1] ?? null;
    }
    return null;
  }
  it('src/（组件库 src/components/ui/ 除外）不出现原生 <select、type="date"、type="checkbox"、type="radio" 与 JSX 元素上的 title= 悬停提示', () => {
    const NATIVE = /<select\b|type=["'](?:date|checkbox|radio)["']/;
    const hits: string[] = [];
    for (const f of files(path.join(root, 'src'), /\.tsx$/).filter((f) => !rel(f).startsWith('src/components/ui/'))) {
      const src = stripComments(readFileSync(f, 'utf8'));
      const lineAt = (i: number) => src.slice(0, i).split('\n').length;
      src.split('\n').forEach((l, i) => { if (NATIVE.test(l)) hits.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 80)}`); });
      for (const m of src.matchAll(/\stitle=/g)) {
        const tag = tagOf(src, m.index);
        if (tag && !TITLE_PROP.has(tag)) hits.push(`${rel(f)}:${lineAt(m.index)}  <${tag} title=…>`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('动效的曲线与时长不手写（design-system.md「动效令牌」「液态玻璃卡」「页面反馈动效」）', () => {
  // 曲线只在 src/lib/motion.ts 定义（CSS 里用 --ease-* / --dur-* 令牌），其余文件引用具名常量；时长与依次间隔写成具名常量
  const MOTION = 'src/lib/motion.ts';
  const scan = (bad: RegExp) => files(path.join(root, 'src'), /\.tsx?$/).filter((f) => rel(f) !== MOTION)
    .flatMap((f) => stripComments(readFileSync(f, 'utf8')).split('\n').flatMap((line, i) => (bad.test(line) ? [`${rel(f)}:${i + 1}  ${line.trim().slice(0, 100)}`] : [])));
  it('曲线一律引用 motion.ts 的具名常量：不另写 cubic-bezier、曲线数组、关键字曲线或 Tailwind 任意曲线', () => {
    expect(scan(/cubic-bezier\(|\[0?\.\d+,\s*0?\.\d+,\s*0?\.\d+,\s*[\d.]+\]|['"`](ease|ease-in|ease-out|ease-in-out|linear)['"`]|\bease-\[/)).toEqual([]);
  });
  it('duration / delay 与依次间隔不写裸数字，Tailwind 不写任意时长', () => {
    expect(scan(/\b(duration|delay)\s*[:=]\s*\{?\s*\(?\s*[\d.]|\bi \* [\d.]|\b(duration|delay)-\[/)).toEqual([]);
  });
  it('减少动效判断与曲线只从 motion.ts 导入，fly.ts 不做转手再导出', () => {
    const viaFly = /import\s*\{[^}]*\b(reduced|EASE_\w+|DUR_\w+)\b[^}]*\}\s*from\s*['"](@\/lib\/fly|(\.{1,2}\/)+(lib\/)?fly)['"]/;
    expect(files(path.join(root, 'src'), /\.tsx?$/).filter((f) => viaFly.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([]);
    expect(readFileSync(path.join(root, 'src/lib/fly.ts'), 'utf8')).not.toMatch(/^\s*export\s*(\{|\*)/m);
  });
});

describe('颜色、背景、尺寸不做过渡（quality-guidelines.md 规则表「过渡与动画只改 transform / opacity」）', () => {
  // 存量写法按文件记数：数量只许减少不许增加；新文件一处都不许有。改掉存量后把这里的数字同步调小
  const BASELINE: Record<string, number> = {
    'src/components/RankBars.tsx': 1, 'src/components/Shell.tsx': 3, 'src/components/common.tsx': 1, 'src/components/filters.tsx': 1,
    'src/components/ui/button.tsx': 1, 'src/components/ui/checkbox.tsx': 1, 'src/components/ui/input.tsx': 1, 'src/components/ui/radio-group.tsx': 1,
    'src/pages/Import.tsx': 1, 'src/pages/Reports.tsx': 1, 'src/pages/SettingsAi.tsx': 1,
  };
  it('Tailwind 的 transition-colors 与含颜色、背景、尺寸属性的 transition-[…] 不新增', () => {
    const bad = /transition-colors|transition-\[[^\]]*(color|background|padding|width|height)[^\]]*\]/g;
    const over = files(path.join(root, 'src'), /\.tsx?$/).flatMap((f) => {
      const n = (stripComments(readFileSync(f, 'utf8')).match(bad) ?? []).length;
      return n > (BASELINE[rel(f)] ?? 0) ? [`${rel(f)}：${n} 处（允许 ${BASELINE[rel(f)] ?? 0}）`] : [];
    });
    expect(over).toEqual([]);
  });
});
