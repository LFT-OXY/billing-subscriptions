// 工单 05 取证兼交互检查：沿用工单 04 的造数（自起构建好的服务、临时数据目录），
// 截预览抽屉（桌面右侧、手机底部）与四种视图收口，并断言抽屉的打开、关闭、焦点回归、网址恢复与抽屉内操作。
// 用法：pnpm build && node .atw/tasks/12-11-sub-filter-views-icons/capture-05.mjs
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8805;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'screenshots');
mkdirSync(OUT, { recursive: true });
const dataDir = mkdtempSync(path.join(tmpdir(), 'bs-capture-05-'));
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

  for (const [vp, size, scheme] of [['1440x900', { width: 1440, height: 900 }, 'light'], ['1440x900', { width: 1440, height: 900 }, 'dark'], ['390x844', { width: 390, height: 844 }, 'light']]) {
    const context = await browser.newContext({ viewport: size, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: scheme, deviceScaleFactor: 2 });
    await context.addCookies([{ name: jars.admin.split('=')[0], value: jars.admin.split('=').slice(1).join('='), url: BASE }]);
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const main = page.locator('main');
    const settle = () => page.waitForTimeout(700);
    const shot = (name, full = false) => page.screenshot({ path: path.join(OUT, `05-${name}-${scheme}-${vp}${full ? '-full' : ''}.png`), fullPage: full });
    const noOverflow = async (label) => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('[role="dialog"] *')].some((el) => el.getBoundingClientRect().right > innerWidth + 0.5)
        ? [...document.querySelectorAll('main *, [role="dialog"] *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).slice(-4).map((el) => `${el.tagName}.${String(el.className).slice(0, 80)} → ${Math.round(el.getBoundingClientRect().right)}`)
        : []);
      assert.deepEqual(over, [], `${label}: 横向溢出`);
    };
    const view = (name) => page.getByRole('radiogroup', { name: '视图' }).getByRole('radio', { name });
    const drawer = page.getByRole('dialog');
    const mobile = size.width < 768;

    if (scheme === 'dark') {
      // 深色只截收口后的成本墙，对照「订阅页 · 成本 Bento 墙（深色）」
      await page.goto(`${BASE}/subscriptions?view=bento`);
      await main.getByRole('link', { name: '房租' }).waitFor();
      await settle();
      await shot('subs-bento');
      await snapshot(page, '05-bento-dark-1440x900-snap');
      await main.getByRole('link', { name: '房租' }).click();
      await drawer.getByRole('heading', { name: '房租' }).waitFor();
      await settle();
      await shot('subs-bento-preview');
      results.push('深色：成本墙与抽屉截图');
      await context.close();
      continue;
    }

    // 1. 精炼列表：点名称打开抽屉，网址写 sub，摘要、近期期次与快捷操作都在
    await page.goto(`${BASE}/subscriptions?view=list`);
    const gymLink = main.getByRole('link', { name: '健身房月卡' });
    await gymLink.waitFor();
    if (!mobile) { await settle(); await shot('subs-list'); await snapshot(page, '05-list-light-1440x900-snap'); }
    await gymLink.click();
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    assert.match(page.url(), /[?&]sub=/, '打开后网址带 sub');
    assert.match(page.url(), /\/subscriptions\?/, '打开抽屉不离开订阅页');
    const cls = await drawer.getAttribute('class');
    assert.ok(cls.includes('glass') && cls.includes('glass-pop'), '抽屉是 .glass.glass-pop');
    for (const text of ['下次扣费', '扣费来源', '折算月均', '折算年化', '近期期次']) await drawer.getByText(text, { exact: true }).waitFor();
    await drawer.getByText('工行储蓄卡').waitFor();
    await drawer.getByText('尾号 6688').waitFor();
    await settle();
    const box = await drawer.boundingBox();
    if (mobile) {
      assert.ok(Math.abs(box.y + box.height - size.height) < 1.5, `手机抽屉贴底：${JSON.stringify(box)}`);
      assert.ok(box.height <= size.height * 0.9, `手机抽屉不盖满整屏：${box.height}`);
      assert.ok(box.x <= 0.5 && box.width >= size.width - 1, '手机抽屉占满宽度');
    } else {
      assert.ok(box.x > size.width - 440 && box.x + box.width <= size.width - 11, `桌面抽屉靠右：${JSON.stringify(box)}`);
      assert.ok(box.height >= size.height - 25, '桌面抽屉占满高度（上下各留 12px）');
    }
    await noOverflow(`${vp} 抽屉`);
    // 快捷操作在视口内可见
    for (const name of [/^标记 健身房月卡 .* 这一期已支付$/, /^编辑$/, /^不续费$/, /^退订$/]) {
      const b = drawer.getByRole('button', { name });
      const bb = await b.boundingBox();
      assert.ok(bb && bb.y >= 0 && bb.y + bb.height <= size.height, `${name} 在视口内`);
    }
    const fullLink = drawer.getByRole('link', { name: '查看完整详情' });
    const fb = await fullLink.boundingBox();
    assert.ok(fb.y + fb.height <= size.height, '「查看完整详情」在视口内');
    await shot('subs-list-preview');
    await snapshot(page, `05-list-preview-light-${vp}-snap`);
    results.push(`${vp} 列表点名称：抽屉打开（${mobile ? '底部' : '右侧'}、glass-pop）、网址带 sub、摘要/期次/操作在视口内、无横向溢出`);

    // 2. 刷新后抽屉仍对应同一订阅
    await page.reload();
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    results.push(`${vp} 刷新：抽屉恢复为同一订阅`);

    // 3. 关闭方式：Esc、关闭按钮、点遮罩；关闭后网址去掉 sub，焦点回到触发项
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    assert.doesNotMatch(page.url(), /sub=/, 'Esc 关闭后去掉 sub');
    await gymLink.click();
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    assert.equal(await gymLink.evaluate((el) => el === document.activeElement), true, 'Esc 关闭后焦点在触发链接');
    await gymLink.click();
    await drawer.getByRole('button', { name: '关闭' }).click();
    await drawer.waitFor({ state: 'detached' });
    assert.equal(await gymLink.evaluate((el) => el === document.activeElement), true, '关闭按钮关闭后焦点在触发链接');
    await gymLink.click();
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    await settle();
    // 遮罩：点抽屉外的一角
    await page.mouse.click(mobile ? 20 : 40, mobile ? 40 : 450);
    await drawer.waitFor({ state: 'detached' });
    assert.equal(await gymLink.evaluate((el) => el === document.activeElement), true, '点遮罩关闭后焦点在触发链接');
    results.push(`${vp} 关闭：Esc、关闭按钮、点遮罩都关闭，焦点回到触发链接，网址去掉 sub`);

    // 4. 抽屉内标记已支付 → 同位置换成撤销、焦点不丢，列表同步；撤销恢复
    await gymLink.click();
    const mark = drawer.getByRole('button', { name: /^标记 健身房月卡 .* 这一期已支付$/ });
    await mark.click();
    const undo = drawer.getByRole('button', { name: /^撤销 健身房月卡 .* 这一期的已支付$/ });
    await undo.waitFor();
    // 组件等列表刷新后才把焦点放回按钮：等焦点落到「撤销」上，5 秒内不落就算失败
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('撤销 健身房月卡'), null, { timeout: 5000 });
    // 抽屉外的列表行同步：这一行不再有「标记已支付」
    await page.waitForFunction(() => !document.querySelector('main button[aria-label^="标记 健身房月卡"]'));
    // 抽屉里的近期期次同步出现「已记账」
    await drawer.getByText(/已支付|已记账/).first().waitFor();
    await undo.click();
    await drawer.getByRole('button', { name: /^标记 健身房月卡 .* 这一期已支付$/ }).waitFor();
    await page.waitForFunction(() => !!document.querySelector('main button[aria-label^="标记 健身房月卡"]'));
    results.push(`${vp} 抽屉内：已支付 → 撤销同位置、焦点不丢，抽屉外列表同步；撤销后恢复`);

    // 5. 切换状态：不续费 → 恢复扣费（抽屉与列表同步）
    await drawer.getByRole('button', { name: '不续费' }).click();
    await drawer.getByRole('button', { name: '恢复扣费' }).waitFor();
    await drawer.getByRole('button', { name: '恢复扣费' }).click();
    await drawer.getByRole('button', { name: '不续费' }).waitFor();
    // 退订走二次确认，取消后不变
    await drawer.getByRole('button', { name: '退订' }).click();
    const confirm = page.getByRole('alertdialog');
    await confirm.getByText('退订这个订阅？').waitFor();
    await confirm.getByRole('button', { name: '取消' }).click();
    await confirm.waitFor({ state: 'detached' });
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    results.push(`${vp} 抽屉内：不续费 / 恢复扣费即时生效，退订弹二次确认，取消后抽屉仍在`);

    // 6. 编辑：打开含图标区块的表单，改名保存后抽屉与列表同步
    await drawer.getByRole('button', { name: '编辑' }).click();
    const form = page.getByRole('dialog', { name: '编辑订阅' });
    await form.getByText('图标', { exact: true }).waitFor();
    // 等前面几步的轻提示收起再截
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="status"]')].some((n) => n.textContent.includes('健身房月卡')), null, { timeout: 8000 });
    await settle();
    if (!mobile) await shot('subs-preview-edit');
    await form.getByLabel('名称').fill('健身房月卡 Pro');
    await form.getByRole('button', { name: '保存' }).click();
    await form.waitFor({ state: 'detached' });
    await drawer.getByRole('heading', { name: '健身房月卡 Pro' }).waitFor();
    // 抽屉是模态，外面的列表此时对读屏隐藏，直接查 DOM
    await page.waitForFunction(() => [...document.querySelectorAll('main [data-sub-link]')].some((a) => a.textContent === '健身房月卡 Pro'));
    await drawer.getByRole('button', { name: '编辑' }).click();
    await form.getByLabel('名称').fill('健身房月卡');
    await form.getByRole('button', { name: '保存' }).click();
    await form.waitFor({ state: 'detached' });
    await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
    results.push(`${vp} 抽屉内编辑：表单含图标区块，保存后抽屉标题与列表同步`);

    // 7. 查看完整详情
    await drawer.getByRole('link', { name: '查看完整详情' }).click();
    await page.waitForURL(/\/subscriptions\/[^/?]+$/);
    await page.getByRole('heading', { name: '健身房月卡', level: 1 }).waitFor();
    results.push(`${vp} 「查看完整详情」进入 /subscriptions/:id`);

    // 8. 其余三种视图都打开同一个抽屉
    for (const [v, name, open] of [
      ['bento', '成本墙', async () => main.getByRole('link', { name: '房租' }).click()],
      ['calendar', '续费日历', async () => main.getByRole('region', { name: '当日扣费计划' }).getByRole('link').first().click()],
      ['source', '付款来源', async () => main.getByRole('link', { name: 'Spotify 家庭' }).click()],
    ]) {
      await page.goto(`${BASE}/subscriptions`);
      await view(name).click();
      await page.waitForURL(new RegExp(`view=${v}`));
      if (v === 'calendar') {
        // 选一个有扣费的日子
        await main.locator('button[aria-pressed][aria-label*="笔计划扣费"]').first().click();
      }
      if (!mobile) { await settle(); await shot(`subs-${v}`); await snapshot(page, `05-${v}-light-1440x900-snap`); }
      await open();
      await drawer.getByRole('heading').filter({ hasNotText: '订阅预览' }).first().waitFor();
      assert.match(page.url(), /sub=/);
      const title = await drawer.getByRole('heading').filter({ hasNotText: '订阅预览' }).first().textContent();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-sub-link') != null), true, `${name} 关闭后焦点回到订阅链接`);
      results.push(`${vp} ${name}：点「${title}」打开抽屉，Esc 后焦点回到链接`);
    }

    // 9. 减少动态效果：抽屉不位移，只淡入
    if (!mobile) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`${BASE}/subscriptions?view=list`);
      await gymLink.click();
      const samples = [];
      for (let i = 0; i < 6; i++) {
        samples.push(await page.evaluate(() => { const el = document.querySelector('[role="dialog"]'); if (!el) return null; const cs = getComputedStyle(el); return { t: new DOMMatrix(cs.transform).m41, o: Number(cs.opacity) }; }));
        await page.waitForTimeout(25);
      }
      const seen = samples.filter(Boolean);
      assert.ok(seen.length && seen.every((x) => Math.abs(x.t) < 0.5), `减少动效时不位移：${JSON.stringify(seen)}`);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(`${BASE}/subscriptions?view=list`);
      await gymLink.click();
      const moving = [];
      for (let i = 0; i < 6; i++) {
        moving.push(await page.evaluate(() => { const el = document.querySelector('[role="dialog"]'); return el ? new DOMMatrix(getComputedStyle(el).transform).m41 : null; }));
        await page.waitForTimeout(25);
      }
      assert.ok(moving.some((x) => x != null && x > 1), `正常时从右侧滑入：${JSON.stringify(moving)}`);
      results.push(`减少动效：抽屉位移 ${JSON.stringify(seen.map((x) => Math.round(x.t)))}、透明度 ${JSON.stringify(seen.map((x) => x.o.toFixed(2)))}；正常时位移 ${JSON.stringify(moving.map((x) => x == null ? null : Math.round(x)))}`);
    }

    // 10. 手机：抽屉内容可滚动，滚到底后操作仍可见
    if (mobile) {
      await page.goto(`${BASE}/subscriptions?view=list`);
      await gymLink.click();
      await drawer.getByRole('heading', { name: '健身房月卡' }).waitFor();
      await settle();
      const scroll = await drawer.evaluate((el) => { const s = [...el.querySelectorAll('*')].find((n) => getComputedStyle(n).overflowY === 'auto'); return s ? { sh: s.scrollHeight, ch: s.clientHeight } : null; });
      assert.ok(scroll, '手机抽屉有 overflow-y:auto 的内容区');
      // 底部操作区不随内容滚走：始终贴在抽屉底部
      const foot = await drawer.getByRole('link', { name: '查看完整详情' }).boundingBox();
      assert.ok(foot.y + foot.height <= size.height, '「查看完整详情」在视口内');
      // 底部快捷操作与关闭按钮的点击区（含伪元素扩展）
      const hits = await drawer.evaluate((el) => [...el.querySelectorAll('button, a')].map((b) => {
        const r = b.getBoundingClientRect();
        const a = getComputedStyle(b, '::after');
        const ext = a.content !== 'none' && a.position === 'absolute' ? -parseFloat(a.top) - parseFloat(a.bottom) : 0;
        return [b.getAttribute('aria-label') || b.textContent.trim(), Math.round(r.width), Math.round(r.height + Math.max(0, ext))];
      }));
      const small = hits.filter(([name, w, h]) => name !== '关闭' && (w < 44 || h < 44));
      assert.deepEqual(small, [], `抽屉手机点击区不足 44px：${JSON.stringify(small)}`);
      results.push(`390 抽屉点击区：${hits.map(([n, w, h]) => `${n} ${w}×${h}`).join('、')}（共用关闭按钮不在本票范围）`);
      results.push(`390 抽屉内容区 overflow-y:auto（这份数据内容 ${scroll.sh}px / 可见 ${scroll.ch}px，${scroll.sh > scroll.ch ? '超出可滚' : '未超出'}），快捷操作在底部视口内`);
      await page.keyboard.press('Escape');
    }
    await context.close();
  }
  console.log(results.map((r) => `PASS: ${r}`).join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
