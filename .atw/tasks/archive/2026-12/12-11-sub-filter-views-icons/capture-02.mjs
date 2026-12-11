// 工单 02 取证：自起构建好的服务（临时数据目录），经接口造数据，截订阅表单图标区块三种状态与订阅列表，并断言关键交互。
// 用法：pnpm build && node .atw/tasks/12-11-sub-filter-views-icons/capture-02.mjs
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const PORT = 8797;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'screenshots');
mkdirSync(OUT, { recursive: true });
const dataDir = mkdtempSync(path.join(tmpdir(), 'bs-capture-02-'));
const server = spawn('node', ['dist-server/server/index.js'], { env: { ...process.env, DATA_DIR: dataDir, SCHEDULER: 'false', PORT: String(PORT), HOST: '127.0.0.1', LOG_LEVEL: 'silent' }, stdio: 'inherit' });

// 生成一张真实可显示的 PNG：暖色渐变底 + 白色圆环，模拟用户上传的小众服务 logo
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4;
      const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2);
      const ring = d > 0.42 && d < 0.6;
      raw[i] = ring ? 255 : 120 + (x / w) * 120; raw[i + 1] = ring ? 255 : 60 + (y / h) * 60; raw[i + 2] = ring ? 255 : 200 - (x / w) * 80; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const LOGO = png(96, 96);

let cookie = '';
async function call(method, url, body) {
  const headers = { origin: BASE, ...(cookie ? { cookie } : {}) };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json();
  assert.ok(res.ok, `${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}
async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/api/setup`)).ok) return;
    } catch (e) {
      // 只吞连接失败（fetch 抛 TypeError）：服务还没起来
      if (!(e instanceof TypeError)) throw e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

const browser = await chromium.launch({ args: ['--use-mock-keychain', '--password-store=basic'] });
const results = [];
try {
  await waitServer();
  await call('POST', '/api/setup', { username: 'admin', password: 'admin password 123' });
  await call('POST', '/api/me/onboarded');
  const acc = (await call('POST', '/api/accounts', { name: '招行信用卡', type: 'credit', currency: 'CNY', last4: '0123' })).data.id;
  const fd = new FormData();
  fd.append('file', new Blob([LOGO], { type: 'image/png' }), 'logo.png');
  const uploaded = (await call('POST', '/api/subscription-icons', fd)).data.icon;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const sub = (name, amount, icon, every = 1, unit = 'month') => call('POST', '/api/subscriptions', { name, amount, currency: 'CNY', accountId: acc, cycle: { unit, every }, startDate: today, icon, autoPost: false });
  const podcast = (await sub('独立播客会员', 1800, uploaded)).data;
  await sub('小众笔记 Pro', 2500, 'url:https://logo.invalid/notes.png');
  await sub('iCloud+ 200GB', 2100, '');
  await sub('Netflix 标准', 6800, 'netflix');
  await sub('健身房月卡', 39900, 'semantic:fitness');

  for (const [vp, size] of [['1440x900', { width: 1440, height: 900 }], ['390x844', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport: size, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: 'light', deviceScaleFactor: 2 });
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const noOverflow = async (label) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${label}: 横向溢出`);
    const notRed = async (loc, label) => {
      const color = await loc.evaluate((el) => getComputedStyle(el).color);
      const [r, g, b] = color.match(/[\d.]+/g).map(Number);
      // 橙色：红 > 绿 > 蓝 且绿色分量明显（红色的绿分量很低）
      assert.ok(r > g && g > b && g > r * 0.4, `${label}: 报错颜色 ${color} 不是橙色`);
    };

    // 订阅页精炼列表：上传图标显示为图片，失效外链回退为矢量图标
    await page.goto(`${BASE}/subscriptions`);
    await page.getByText('独立播客会员').first().waitFor();
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('img')];
      return imgs.some((i) => i.src.includes('/api/subscription-icons/') && i.complete && i.naturalWidth > 0) && !imgs.some((i) => i.src.includes('logo.invalid'));
    }, null, { timeout: 15000 });
    await page.waitForTimeout(600);
    if (vp === '1440x900') {
      await page.screenshot({ path: path.join(OUT, `02-subs-list-upload-and-broken-link-light-${vp}.png`) });
      results.push(`列表 ${vp}：上传图标已加载，失效外链已回退为矢量图标`);
      // 对比图输入：把已渲染页面存成静态快照（样式内联、图片转 data URL），供截图工具越过登录重开
      const html = await page.evaluate(() => {
        const root = document.documentElement.cloneNode(true);
        const live = [...document.querySelectorAll('img')];
        [...root.querySelectorAll('img')].forEach((img, i) => {
          const c = document.createElement('canvas');
          c.width = live[i].naturalWidth; c.height = live[i].naturalHeight;
          c.getContext('2d').drawImage(live[i], 0, 0);
          img.setAttribute('src', c.toDataURL('image/png'));
          img.removeAttribute('loading');
        });
        const css = [...document.styleSheets].map((sh) => [...sh.cssRules].map((r) => r.cssText).join('\n')).join('\n');
        root.querySelectorAll('script, link[rel="stylesheet"], style').forEach((n) => n.remove());
        return `<!doctype html>${root.outerHTML.replace('</head>', `<style>${css}</style></head>`)}`;
      });
      const snapDir = path.join(OUT, '02-list-compare');
      mkdirSync(snapDir, { recursive: true });
      writeFileSync(path.join(snapDir, 'index.html'), html);
    }
    await noOverflow(`订阅列表 ${vp}`);

    // 新建订阅弹窗 · 预设网格
    await page.getByRole('button', { name: '添加订阅' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('Spotify 家庭');
    const picker = dialog.locator('[data-sub-icon-picker]');
    await picker.getByRole('radio', { name: 'Spotify' }).click();
    assert.equal(await picker.getByRole('radio', { name: 'Spotify' }).getAttribute('aria-checked'), 'true');
    await picker.getByRole('radio', { name: '自动匹配' }).click();
    assert.equal(await picker.getByRole('radio', { name: '自动匹配' }).getAttribute('aria-checked'), 'true');
    await picker.getByRole('radio', { name: 'Spotify' }).click();
    if (vp === '390x844') {
      // 手机点击区：网格每项与三个模式按钮都 ≥ 44×44
      const boxes = await picker.locator('[role="radio"]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute('aria-label') ?? e.textContent, Math.round(r.width), Math.round(r.height)]; }));
      const small = boxes.filter(([, w, h]) => w < 44 || h < 44);
      assert.deepEqual(small, [], `手机点击区不足 44px：${JSON.stringify(small)}`);
      results.push(`手机点击区：${boxes.length} 个可点项全部 ≥ 44×44`);
    }
    await page.waitForTimeout(300);
    await noOverflow(`预设网格 ${vp}`);
    assert.equal(await dialog.evaluate((d) => d.scrollWidth > d.clientWidth + 1), false, `弹窗 ${vp} 横向溢出`);
    await page.screenshot({ path: path.join(OUT, `02-form-icon-preset-grid-light-${vp}.png`) });

    // 上传：超限 → 橙色提示；SVG（伪装 png）→ 服务端拒绝，橙色提示；合法 PNG → 立即预览
    await picker.getByRole('radio', { name: '上传图片' }).click();
    const file = picker.locator('[data-icon-file]');
    await file.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([LOGO, Buffer.alloc(600 * 1024)]) });
    const alert = picker.getByRole('alert');
    await alert.waitFor();
    assert.equal(await alert.textContent(), '图标图片太大：最多 512 KB');
    await notRed(alert, `超限提示 ${vp}`);
    await page.screenshot({ path: path.join(OUT, `02-form-icon-upload-too-large-light-${vp}.png`) });
    await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>') });
    await picker.getByText('图标只支持 PNG、JPEG、WebP 图片（按文件内容判断，不看扩展名）').waitFor();
    await notRed(alert, `类型提示 ${vp}`);
    if (vp === '1440x900') await page.screenshot({ path: path.join(OUT, `02-form-icon-upload-bad-type-light-${vp}.png`) });
    await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: LOGO });
    await picker.getByText('已上传的图片').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-sub-icon-picker] img')].some((i) => i.complete && i.naturalWidth > 0));
    assert.equal(await picker.getByRole('alert').count(), 0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `02-form-icon-upload-done-light-${vp}.png`) });

    // 链接：非 https → 橙色字段提示；合法 https 预览（打不开时回退）
    await picker.getByRole('radio', { name: '图片链接' }).click();
    await picker.getByLabel('图片链接').fill('http://example.com/logo.png');
    await alert.waitFor();
    assert.equal(await alert.textContent(), '只支持 https:// 开头的图片链接');
    await notRed(alert, `链接提示 ${vp}`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `02-form-icon-url-invalid-light-${vp}.png`) });
    // 非法链接时不能保存：留在弹窗，错误还在
    if (vp === '1440x900') {
      await dialog.getByLabel('金额').fill('15');
      await dialog.getByRole('button', { name: '保存' }).click();
      await page.waitForTimeout(300);
      assert.equal(await dialog.isVisible(), true);
      // 切回上传模式保存：列表出现新订阅，图标为刚上传的图片
      await picker.getByRole('radio', { name: '上传图片' }).click();
      await dialog.getByRole('button', { name: '保存' }).click();
      await dialog.waitFor({ state: 'detached' });
      await page.waitForFunction(() => [...document.querySelectorAll('img')].filter((i) => i.src.includes('/api/subscription-icons/') && i.naturalWidth > 0).length >= 2, null, { timeout: 15000 });
      results.push('保存：上传图标的新订阅出现在列表，图标为图片');

      // 编辑回显：已有上传图标的订阅打开编辑，模式为「上传图片」
      await page.goto(`${BASE}/subscriptions/${podcast.id}`);
      await page.getByRole('button', { name: '编辑' }).first().click();
      const edit = page.getByRole('dialog').locator('[data-sub-icon-picker]');
      assert.equal(await edit.getByRole('radio', { name: '上传图片' }).getAttribute('aria-checked'), 'true');
      await edit.getByText('已上传的图片').waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(OUT, `02-form-icon-edit-echo-upload-light-${vp}.png`) });
      results.push('编辑回显：上传图标的订阅打开编辑时模式为「上传图片」并显示该图');
    } else {
      await page.keyboard.press('Escape');
    }
    results.push(`弹窗 ${vp}：预设网格 / 超限 / 类型错误 / 上传成功 / 链接非法 状态截图完成，报错均为橙色，无横向溢出`);
    await context.close();
  }
  console.log(results.map((r) => `PASS: ${r}`).join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
