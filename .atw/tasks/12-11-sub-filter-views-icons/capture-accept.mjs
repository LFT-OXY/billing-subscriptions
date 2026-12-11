// 验收取证（3.1）：沿用工单 05 的造数，截工单 01 要求的总览钱包卡、订阅详情页、统计页订阅成本（1440 与 390，浅色），并检查无横向溢出。
// 用法：pnpm build && node .atw/tasks/12-11-sub-filter-views-icons/capture-accept.mjs
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8806;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'screenshots');
mkdirSync(OUT, { recursive: true });
const dataDir = mkdtempSync(path.join(tmpdir(), 'bs-capture-accept-'));
const server = spawn('node', ['dist-server/server/index.js'], { env: { ...process.env, DATA_DIR: dataDir, SCHEDULER: 'false', PORT: String(PORT), HOST: '127.0.0.1', LOG_LEVEL: 'silent' }, stdio: 'inherit' });

const jars = {};
async function call(who, method, url, body) {
  const headers = { origin: BASE, ...(jars[who] ? { cookie: jars[who] } : {}) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) jars[who] = set.split(';')[0];
  const data = await res.json();
  assert.ok(res.ok, `${method} ${url} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}
async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/setup`)).ok) return; } catch (e) { if (!(e instanceof TypeError)) throw e; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const shift = (n) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const md = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;

// 已渲染页面存成静态快照（样式内联），供截图工具越过登录重开做对比图
async function snapshot(page, dir) {
  const html = await page.evaluate(() => {
    const root = document.documentElement.cloneNode(true);
    const css = [...document.styleSheets].map((sh) => [...sh.cssRules].map((r) => r.cssText).join('\n')).join('\n');
    root.querySelectorAll('script, link[rel="stylesheet"], style').forEach((n) => n.remove());
    return `<!doctype html>${root.outerHTML.replace('</head>', `<style>${css}</style></head>`)}`;
  });
  mkdirSync(path.join(OUT, dir), { recursive: true });
  writeFileSync(path.join(OUT, dir, 'index.html'), html);
}

const browser = await chromium.launch({ args: ['--use-mock-keychain', '--password-store=basic'] });
const results = [];
try {
  await waitServer();
  await call('admin', 'POST', '/api/setup', { username: 'admin', password: 'admin password 123' });
  await call('admin', 'POST', '/api/me/onboarded');
  await call('admin', 'POST', '/api/admin/users', { username: 'fresh', password: 'fresh password 123', role: 'user' });
  await call('fresh', 'POST', '/api/auth/login', { username: 'fresh', password: 'fresh password 123' });
  await call('fresh', 'POST', '/api/me/onboarded');

  await call('admin', 'POST', '/api/fx/batch', { currency: 'USD', from: shift(-230), to: today, rate: 7.2 });
  await call('admin', 'POST', '/api/fx/batch', { currency: 'JPY', from: shift(-230), to: today, rate: 0.048 });
  const acc = async (name, type, last4) => (await call('admin', 'POST', '/api/accounts', { name, type, currency: 'CNY', ...(last4 ? { last4 } : {}) })).data.id;
  const card = await acc('招行信用卡', 'credit', '0123');
  const huabei = await acc('花呗', 'credit_line');
  const wechat = await acc('微信支付', 'platform');
  const bank = await acc('工行储蓄卡', 'debit', '6688');
  const cats = (await call('admin', 'GET', '/api/categories')).items.filter((c) => c.kind === 'expense' && !c.parentId);
  const cat = (i) => cats[i % cats.length].id;
  const sub = async (name, x) => (await call('admin', 'POST', '/api/subscriptions', { name, currency: 'CNY', cycle: { unit: 'month', every: 1 }, autoPost: false, ...x })).data;
  await sub('Notion Plus', { amount: 1000, currency: 'USD', accountId: huabei, startDate: shift(-27), trialEnd: shift(3), trialAmount: 0, categoryId: cat(0) });
  await sub('ChatGPT Plus', { amount: 2000, currency: 'USD', accountId: card, startDate: shift(-26), categoryId: cat(0), icon: 'openai' });
  await sub('Claude Pro', { amount: 2000, currency: 'USD', accountId: card, startDate: shift(-12), categoryId: cat(0), icon: 'claude' });
  const gym = await sub('健身房月卡', { amount: 39900, accountId: bank, startDate: shift(-2), categoryId: cat(1) });
  await sub('房租', { amount: 450000, accountId: bank, startDate: shift(-25), categoryId: cat(2) });
  await sub('iCloud+ 200GB', { amount: 2100, accountId: card, startDate: shift(-20), categoryId: cat(3) });
  await sub('Spotify 家庭', { amount: 1500, accountId: wechat, startDate: shift(-10), categoryId: cat(4) });
  await sub('网易云音乐', { amount: 4500, accountId: wechat, startDate: shift(-40), cycle: { unit: 'month', every: 3 }, categoryId: cat(4) });
  await sub('车险', { amount: 380000, accountId: card, startDate: shift(-200), cycle: { unit: 'year', every: 1 }, categoryId: cat(5) });
  await sub('阿里云 ECS', { amount: 120000, accountId: huabei, startDate: shift(-100), cycle: { unit: 'year', every: 1 }, categoryId: cat(3) });
  await sub('Nintendo Switch Online', { amount: 2000, currency: 'JPY', accountId: wechat, startDate: shift(5), cycle: { unit: 'year', every: 1 }, categoryId: cat(4) });
  const netflix = await sub('Netflix 标准', { amount: 6800, accountId: card, startDate: shift(-15), categoryId: cat(4), icon: 'netflix' });
  await call('admin', 'POST', `/api/subscriptions/${netflix.id}/status`, { status: 'no-renew', version: netflix.version });
  // 先不开自动记账（建好就自动记账就没有可标记的期），在页面上标记已支付后再打开自动记账：
  // 这时撤销已支付，这一期转为已跳过，不会再回到列表的「下一期」
  const auto = await sub('自动记账会员', { amount: 990, accountId: card, startDate: shift(-1), categoryId: cat(4) });
  const old = await sub('腾讯视频', { amount: 2500, accountId: wechat, startDate: shift(-60), categoryId: cat(4) });
  await call('admin', 'POST', `/api/subscriptions/${old.id}/status`, { status: 'cancelled', version: old.version });

  // 历史各期按已支付处理，只留健身房月卡一期已到期未付，接近真实使用中的账本
  for (const x of (await call('admin', 'GET', '/api/subscriptions?cancelled=1')).items) {
    if (x.id === gym.id || x.id === auto.id) continue;
    for (const p of (await call('admin', 'GET', `/api/subscriptions/${x.id}`)).periods) {
      if (p.canMarkPaid && p.due < today) await call('admin', 'POST', `/api/periods/${p.id}/mark-paid`, {});
    }
  }

  for (const [vp, size] of [['1440x900', { width: 1440, height: 900 }], ['390x844', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport: size, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: 'light', deviceScaleFactor: 2 });
    await context.addCookies([{ name: jars.admin.split('=')[0], value: jars.admin.split('=').slice(1).join('='), url: BASE }]);
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const shot = (name, full = false) => page.screenshot({ path: path.join(OUT, `accept-01-${name}-light-${vp}${full ? '-full' : ''}.png`), fullPage: full });
    const noOverflow = async (label) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${label} ${vp}: 横向溢出`);

    // 总览钱包卡：最上面一张是健身房月卡（已到期未付）
    await page.goto(`${BASE}/`);
    await page.locator('[data-wallet]').waitFor();
    await page.waitForTimeout(900);
    await noOverflow('总览');
    await shot('overview-wallet');
    results.push(`${vp} 总览钱包卡截图，无横向溢出`);

    // 订阅详情页（60px 图标）
    await page.goto(`${BASE}/subscriptions/${gym.id}`);
    await page.getByRole('heading', { name: '健身房月卡', level: 1 }).waitFor();
    await page.waitForTimeout(900);
    await noOverflow('详情');
    await shot('sub-detail');
    results.push(`${vp} 订阅详情页截图，无横向溢出`);

    // 统计页订阅成本卡
    await page.goto(`${BASE}/reports`);
    const cost = page.locator('[data-cost-total]');
    await cost.waitFor();
    await cost.scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    await noOverflow('统计');
    await shot('reports-sub-cost');
    results.push(`${vp} 统计页订阅成本截图，无横向溢出`);
    await context.close();
  }
  // 工单 05「跨视图收口，浅 / 深色均检查」：深色下其余三种视图，以及「更多筛选」弹层浅 / 深色、1440 / 390
  for (const [vp, size, scheme] of [['1440x900', { width: 1440, height: 900 }, 'dark'], ['1440x900', { width: 1440, height: 900 }, 'light'], ['390x844', { width: 390, height: 844 }, 'light'], ['390x844', { width: 390, height: 844 }, 'dark']]) {
    const context = await browser.newContext({ viewport: size, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: scheme, deviceScaleFactor: 2 });
    await context.addCookies([{ name: jars.admin.split('=')[0], value: jars.admin.split('=').slice(1).join('='), url: BASE }]);
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const shot = (name) => page.screenshot({ path: path.join(OUT, `accept-05-${name}-${scheme}-${vp}.png`) });
    if (scheme === 'dark' && vp === '1440x900') {
      for (const v of ['list', 'calendar', 'source']) {
        await page.goto(`${BASE}/subscriptions?view=${v}`);
        await page.getByRole('radiogroup', { name: '视图' }).waitFor();
        await page.waitForTimeout(900);
        await shot(`subs-${v}`);
      }
      results.push('深色 1440：列表、日历、来源三种视图截图');
    }
    await page.goto(`${BASE}/subscriptions`);
    await page.locator('main [data-sub-link]').first().waitFor();
    await page.getByRole('button', { name: '更多筛选' }).click();
    await page.getByRole('group', { name: '周期' }).getByRole('button', { name: '年付' }).click();
    const panel = page.locator('.glass-pop').filter({ hasText: '包含已取消' });
    await panel.waitFor();
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `更多筛选 ${scheme} ${vp}: 横向溢出`);
    await shot('more-filters-open');
    results.push(`${scheme} ${vp}：「更多筛选」弹层打开（选了年付）截图，弹层是 .glass-pop，无横向溢出`);
    await context.close();
  }
  console.log(results.map((r) => `PASS: ${r}`).join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
