// 工单 04 取证兼交互检查：沿用工单 03 的造数（自起构建好的服务、临时数据目录），
// 截成本墙、续费日历、付款来源三种视图，并断言视图切换保持筛选、日历跨年与网址、已支付 / 撤销、手机溢出与点击区。
// 用法：pnpm build && node .atw/tasks/12-11-sub-filter-views-icons/capture-04.mjs
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'screenshots');
mkdirSync(OUT, { recursive: true });
const dataDir = mkdtempSync(path.join(tmpdir(), 'bs-capture-04-'));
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


  const month = today.slice(0, 7);
  const addMonth = (ym, n) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  for (const [vp, size, scheme] of [['1440x900', { width: 1440, height: 900 }, 'light'], ['1440x900', { width: 1440, height: 900 }, 'dark'], ['390x844', { width: 390, height: 844 }, 'light']]) {
    const context = await browser.newContext({ viewport: size, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: scheme, deviceScaleFactor: 2 });
    await context.addCookies([{ name: jars.admin.split('=')[0], value: jars.admin.split('=').slice(1).join('='), url: BASE }]);
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const main = page.locator('main');
    const settle = () => page.waitForTimeout(700);
    const shot = (name, full = false) => page.screenshot({ path: path.join(OUT, `04-${name}-${scheme}-${vp}${full ? '-full' : ''}.png`), fullPage: full });
    const noOverflow = async (label) => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll('main *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).slice(-4).map((el) => `${el.tagName}.${String(el.className).slice(0, 80)} → ${Math.round(el.getBoundingClientRect().right)}`)
        : []);
      assert.deepEqual(over, [], `${label}: 横向溢出`);
    };
    const view = (name) => page.getByRole('radiogroup', { name: '视图' }).getByRole('radio', { name });

    if (scheme === 'dark') {
      await page.goto(`${BASE}/subscriptions?view=bento`);
      await main.getByRole('link', { name: '房租' }).waitFor();
      await settle();
      await shot('subs-bento');
      await snapshot(page, '04-bento-dark-1440x900-snap');
      results.push('成本墙深色 1440 截图');
      await context.close();
      continue;
    }

    // 成本墙：从列表带着筛选切过去，筛选、搜索、排序都留在网址里；本机记下视图
    await page.goto(`${BASE}/subscriptions?sort=monthly&cycle=month`);
    await main.getByText('ChatGPT Plus').first().waitFor();
    await view('成本墙').click();
    await main.getByRole('list', { name: '成本墙' }).waitFor();
    assert.match(page.url(), /view=bento/);
    assert.match(page.url(), /sort=monthly/);
    assert.match(page.url(), /cycle=month/);
    assert.equal(await page.evaluate(() => localStorage.getItem('bs.subView')), 'bento');
    assert.equal(await main.getByText('车险').count(), 0, '周期筛选在成本墙仍生效');
    results.push(`${vp} 列表 → 成本墙：sort、cycle 保留在网址，本机记下 bento，筛选仍生效`);
    // 大卡：月均最高的两项跨两列
    await page.goto(`${BASE}/subscriptions?view=bento`);
    await main.getByRole('link', { name: '房租' }).waitFor();
    await settle();
    const cards = main.getByRole('list', { name: '成本墙' }).locator('> li');
    const firstName = await cards.nth(0).getByRole('link').innerText();
    assert.equal(firstName, '房租', '月均最高的在最前');
    if (vp === '1440x900') {
      const w = await cards.evaluateAll((els) => els.slice(0, 3).map((el) => Math.round(el.getBoundingClientRect().width)));
      assert.ok(w[0] > w[2] * 1.8 && w[1] > w[2] * 1.8, `前两张是大卡：${w}`);
    }
    await shot('subs-bento');
    await shot('subs-bento', true);
    if (vp === '1440x900') await snapshot(page, '04-bento-light-1440x900-snap');
    await noOverflow(`成本墙 ${vp}`);
    // 卡内快捷已支付：同位置换成撤销，焦点不丢，点它不进详情页
    const mark = main.getByRole('button', { name: `标记 健身房月卡 ${md(shift(-2))} 这一期已支付` });
    await mark.click();
    const undo = main.getByRole('button', { name: `撤销 健身房月卡 ${md(shift(-2))} 这一期的已支付` });
    await undo.waitFor();
    await settle();
    assert.equal(await undo.evaluate((el) => el === document.activeElement), true, '成本墙标记后焦点在撤销');
    assert.match(page.url(), /\/subscriptions\?/);
    await undo.click();
    await mark.waitFor();
    results.push(`${vp} 成本墙：大卡跨两列、卡内已支付 → 撤销同位置且焦点不丢、无横向溢出`);

    // 续费日历：默认本月，选中今天；切到下个月写进网址，前后翻 13 个月跨年
    await page.goto(`${BASE}/subscriptions?view=calendar`);
    const cal = main.getByRole('region', { name: '续费日历' });
    await cal.waitFor();
    await settle();
    assert.equal(await cal.getByRole('button', { pressed: true }).getAttribute('aria-label').then((l) => l.includes('今天')), true, '默认选中今天');
    await cal.getByRole('button', { name: '下个月' }).click();
    assert.match(page.url(), new RegExp(`month=${addMonth(month, 1)}`));
    await cal.getByText(`${Number(addMonth(month, 1).slice(0, 4))}年${Number(addMonth(month, 1).slice(5))}月`, { exact: true }).waitFor({ timeout: 3000 });
    for (let i = 0; i < 13; i++) await cal.getByRole('button', { name: '上个月' }).click();
    assert.match(page.url(), new RegExp(`month=${addMonth(month, -12)}`));
    await cal.getByRole('button', { name: '今天', exact: true }).click();
    await page.waitForURL((u) => !u.search.includes('month='));
    await cal.getByText(`${Number(month.slice(0, 4))}年${Number(month.slice(5))}月`, { exact: true }).waitFor({ timeout: 3000 });
    // 周一开头：第一行第一格之前的空格数 = 1 日是周几（周一为 0）
    const lead = await cal.evaluate((el) => { const grid = el.querySelectorAll('.grid-cols-7')[1]; let n = 0; for (const c of grid.children) { if (c.tagName === 'BUTTON') break; n++; } return n; });
    assert.equal(lead, (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7, '周一开头');
    results.push(`${vp} 日历：默认选中今天、下个月写入网址并跨年、连退 13 个月、「今天」回到本月且网址去掉 month、周一开头`);
    // 选一个有扣费的日期：当天明细 + 已支付 / 撤销
    const gymDay = cal.getByRole('button', { name: new RegExp(`^${md(shift(-2))} `) });
    if (shift(-2).startsWith(month)) {
      await gymDay.click();
      const detail = main.getByRole('region', { name: '当日扣费计划' });
      await detail.getByRole('link', { name: '健身房月卡' }).waitFor();
      const dm = detail.getByRole('button', { name: `标记 健身房月卡 ${md(shift(-2))} 这一期已支付` });
      await dm.click();
      const du = detail.getByRole('button', { name: `撤销 健身房月卡 ${md(shift(-2))} 这一期的已支付` });
      await du.waitFor();
      await settle();
      assert.equal(await du.evaluate((el) => el === document.activeElement), true, '日历明细标记后焦点在撤销');
      await du.click();
      await dm.waitFor();
      results.push(`${vp} 日历明细：健身房月卡 已支付 → 撤销 → 已支付，焦点不丢`);
    }
    // 截图选中一个有扣费的日期：重开页面清掉轻提示；优先选可标记已支付的健身房月卡那天，不在本月就选第一个有扣费的日子
    await page.reload();
    await cal.waitFor();
    if (shift(-2).startsWith(month)) await gymDay.click(); else await cal.getByRole('button', { name: /笔计划扣费/ }).first().click();
    await settle();
    // 视口图把月历卡片顶到顶栏下方（月历与当日明细同屏），整页图另截
    await cal.evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 100));
    await settle();
    await shot('subs-calendar');
    await shot('subs-calendar', true);
    if (vp === '1440x900') await snapshot(page, '04-calendar-light-1440x900-snap');
    await noOverflow(`日历 ${vp}`);
    // 全年节奏：点某月跳到该月月历；有年付高峰时带「年付」文字
    const rhythm = main.getByRole('region', { name: /全年扣费节奏/ });
    const peaks = await rhythm.getByRole('button', { name: /年付高峰/ }).count();
    assert.ok(peaks >= 1, '至少一个年付高峰月');
    const peakLabel = await rhythm.getByRole('button', { name: /年付高峰/ }).first().getAttribute('aria-label');
    await rhythm.getByRole('button', { name: /年付高峰/ }).first().click();
    const m = peakLabel.match(/跳到(\d+)月/)[1];
    await cal.getByText(new RegExp(`年${m}月$`)).first().waitFor({ timeout: 3000 });
    results.push(`${vp} 全年节奏：${peaks} 个年付高峰月带「年付」文字，点「${peakLabel}」跳到该月月历`);

    // 付款来源泳道：每个来源一块，卡面头显示尾号（有才显示）、绑定数量、月均与占比
    await page.goto(`${BASE}/subscriptions?view=source`);
    const lane = main.getByRole('region', { name: '招行信用卡 付款来源' });
    await lane.waitFor();
    await settle();
    assert.ok(await lane.getByText('尾号 0123').isVisible());
    assert.ok(await lane.getByText(/^绑定 \d+ 个订阅$/).isVisible());
    assert.ok(await lane.getByText(/^占当前月均 \d+\.\d%$/).isVisible());
    assert.equal(await main.getByRole('region', { name: '花呗 付款来源' }).getByText(/^尾号/).count(), 0, '无尾号不显示尾号');
    await shot('subs-source');
    await shot('subs-source', true);
    if (vp === '1440x900') await snapshot(page, '04-source-light-1440x900-snap');
    await noOverflow(`来源 ${vp}`);
    results.push(`${vp} 来源泳道：尾号、绑定数、占比可见，无尾号来源不显示尾号，无横向溢出`);

    // 三种视图的筛选无匹配空态都与列表一致
    for (const v of ['bento', 'calendar', 'source']) {
      await page.goto(`${BASE}/subscriptions?view=${v}&q=zzzz`);
      await main.getByText('没有匹配的订阅').waitFor();
      await settle();
      await shot(`subs-empty-nomatch-${v}`);
      await main.getByRole('button', { name: '清除筛选' }).click();
      await page.waitForURL((u) => !u.search.includes('q='));
      assert.match(page.url(), new RegExp(`view=${v}`));
    }
    results.push(`${vp} 三种视图无匹配空态：「清除筛选」后去掉 q、视图不变`);

    if (vp === '390x844') {
      // 手机点击区：日历格、翻月按钮、节奏条月份、卡内已支付
      await page.goto(`${BASE}/subscriptions?view=calendar`);
      await main.getByRole('region', { name: '续费日历' }).waitFor();
      const hits = await page.evaluate(() => {
        const out = [];
        const probe = (el, label) => {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const pts = [[cx, cy - 21.5], [cx, cy + 21.5], [cx - 21.5, cy], [cx + 21.5, cy]];
          const ok = pts.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit && (hit === el || el.contains(hit)); });
          out.push([label, Math.round(r.width), Math.round(r.height), ok]);
        };
        const cal = document.querySelector('section[aria-label="续费日历"]');
        cal.querySelectorAll('button[aria-pressed]').forEach((b, i) => { if (i % 9 === 0) probe(b, `日期 ${b.getAttribute('aria-label').slice(0, 8)}`); });
        ['上个月', '下个月'].forEach((n) => probe(cal.querySelector(`button[aria-label="${n}"]`), n));
        document.querySelectorAll('section[aria-label$="全年扣费节奏"] button').forEach((b, i) => { if (i % 4 === 0) probe(b, `节奏 ${b.getAttribute('aria-label').slice(0, 5)}`); });
        return out;
      });
      const bad = hits.filter((h) => !h[3]);
      results.push(`手机点击区探测：${hits.map((h) => `${h[0]} ${h[1]}×${h[2]}${h[3] ? '' : '（不足）'}`).join('、')}`);
      assert.deepEqual(bad, [], `手机点击区不足 44px：${JSON.stringify(bad)}`);
    }
    await context.close();
  }
  console.log(results.map((r) => `PASS: ${r}`).join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
