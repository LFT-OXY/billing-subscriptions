// 设置页分组的唯一定义：链接格式、服务端不另写设置页地址、前端分组与共享定义一致
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS, settingsLink } from '../shared/settings.ts';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : [];
});

describe('设置页分组', () => {
  it('分组按需求顺序：个人、安全、数据、汇率、分类与商户、AI 接入、通知、管理', () => {
    expect([...SETTINGS_SECTIONS]).toEqual(['personal', 'security', 'data', 'fx', 'catalog', 'ai', 'notify', 'admin']);
  });
  it('settingsLink 生成带 section 参数的站内链接', () => {
    expect(settingsLink('fx')).toBe('/settings?section=fx');
    expect(settingsLink('notify')).toBe('/settings?section=notify');
  });
  it('服务端的提醒与推送不手写设置页地址，一律经 settingsLink', () => {
    const hits = files('server').flatMap((f) => readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l] as const))
      .filter(([, , l]) => /['"`]\/settings/.test(l))
      .map(([f, n]) => `${f}:${n}`);
    expect(hits).toEqual([]);
  });
  it('设置页的分组来自共享定义，不另写一份 id 列表', () => {
    const src = readFileSync('src/pages/Settings.tsx', 'utf8');
    expect(src).toContain('SETTINGS_SECTIONS');
    expect(src).not.toMatch(/['"]personal['"]\s*,\s*['"]security['"]|id:\s*['"]personal['"]/);
  });
});
