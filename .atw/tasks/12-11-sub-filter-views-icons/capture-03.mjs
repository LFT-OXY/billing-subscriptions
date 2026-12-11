// 工单 03 取证兼交互检查：自起构建好的服务（临时数据目录），经接口造一份接近原型的订阅数据，
// 截订阅页精炼列表的默认、筛选、手机、两种空态，并断言 URL 同步、分组折叠、已支付 / 撤销焦点、手机溢出与点击区。
// 用法：pnpm build && node .atw/tasks/12-11-sub-filter-views-icons/capture-03.mjs
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), 'screenshots');
mkdirSync(OUT, { recursive: true });
const dataDir = mkdtempSync(path.join(tmpdir(), 'bs-capture-03-'));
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
    const auth = (who) => context.addCookies([{ name: jars[who].split('=')[0], value: jars[who].split('=').slice(1).join('='), url: BASE }]);
    await auth('admin');
    await context.addInitScript(() => sessionStorage.setItem('bs.intro.seen', '1'));
    const page = await context.newPage();
    const noOverflow = async (label) => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        ? [...document.querySelectorAll('main *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).slice(-4).map((el) => `${el.tagName}.${String(el.className).slice(0, 80)} → ${Math.round(el.getBoundingClientRect().right)}`)
        : []);
      assert.deepEqual(over, [], `${label}: 横向溢出`);
    };
    const main = page.locator('main');
    const settle = () => page.waitForTimeout(700);

    // 默认数据、无筛选：已取消默认隐藏，总览为全部口径
    await page.goto(`${BASE}/subscriptions`);
    await main.getByText('ChatGPT Plus').first().waitFor();
    await settle();
    assert.equal(await main.getByText('腾讯视频').count(), 0, '已取消默认隐藏');
    assert.ok(await main.getByText('全部订阅', { exact: true }).first().isVisible(), '总览标为全部订阅');
    await page.screenshot({ path: path.join(OUT, `03-subs-list-default-light-${vp}.png`) });
    await page.screenshot({ path: path.join(OUT, `03-subs-list-default-light-${vp}-full.png`), fullPage: true });
    await snapshot(page, `03-list-${vp}-snap`);
    await noOverflow(`默认 ${vp}`);
    results.push(`默认 ${vp}：已取消隐藏、总览为全部口径、无横向溢出`);

    if (vp === '1440x900') {
      // 选「7 天内扣费」+ 一个来源：URL 同步、标签可见、总览切换口径并显示占全部月均
      await page.getByRole('radio', { name: '7 天内扣费' }).click();
      await page.getByRole('button', { name: '更多筛选' }).click();
      await page.getByRole('button', { name: /付款来源：全部来源/ }).click();
      await page.getByRole('checkbox', { name: /招行信用卡/ }).click();
      await page.keyboard.press('Escape');
      await settle();
      assert.match(page.url(), /smart=due7d/);
      assert.match(page.url(), /accountId=/);
      assert.ok(await main.getByText('筛选结果', { exact: true }).isVisible(), '总览标为筛选结果');
      assert.ok(await main.getByText(/占全部月均 \d+\.\d%/).isVisible(), '占全部月均百分比可见');
      assert.ok(await main.getByRole('button', { name: '去掉条件：招行信用卡' }).isVisible(), '来源标签可见');
      assert.ok(await main.getByRole('button', { name: '去掉条件：7 天内扣费' }).isVisible(), '视角标签可见');
      assert.equal(await page.getByRole('button', { name: '更多筛选，已选 1 个条件' }).count(), 1, '更多筛选按钮显示数量');
      await page.screenshot({ path: path.join(OUT, `03-subs-list-due7d-source-light-${vp}.png`) });
      await snapshot(page, `03-filtered-${vp}-snap`);
      results.push('筛选：7 天内扣费 + 招行信用卡 → URL 同步、标签与数量可见、总览切换为匹配口径并显示占全部月均');

      // 刷新后状态与地址一致；删一个标签只去掉那个条件
      const before = page.url();
      await page.reload();
      await main.getByRole('button', { name: '去掉条件：招行信用卡' }).waitFor();
      assert.equal(page.url(), before);
      assert.equal(await page.getByRole('radio', { name: '7 天内扣费' }).getAttribute('aria-checked'), 'true');
      await main.getByRole('button', { name: '去掉条件：招行信用卡' }).click();
      await settle();
      assert.doesNotMatch(page.url(), /accountId=/);
      assert.match(page.url(), /smart=due7d/);
      results.push('刷新后状态与地址一致；删来源标签只去掉来源');

      // 前进后退：两个不同地址之间来回，界面跟着地址
      await page.goto(`${BASE}/subscriptions?smart=trial`);
      await main.getByText('Notion Plus').first().waitFor();
      await page.goto(`${BASE}/subscriptions?smart=annual`);
      await main.getByText('车险').first().waitFor();
      await page.goBack();
      await main.getByText('Notion Plus').first().waitFor();
      assert.equal(await page.getByRole('radio', { name: '试用中' }).getAttribute('aria-checked'), 'true');
      assert.equal(await main.getByText('车险').count(), 0);
      await page.goForward();
      await main.getByText('车险').first().waitFor();
      assert.equal(await page.getByRole('radio', { name: '年付大额' }).getAttribute('aria-checked'), 'true');
      results.push('后退 / 前进：界面随地址切换（试用中 ↔ 年付大额）');

      // 包含已取消：可查看，但不计入月均
      await page.goto(`${BASE}/subscriptions`);
      await main.getByText('ChatGPT Plus').first().waitFor();
      await settle();
      const monthly = async () => (await main.locator('dl dd').first().innerText()).trim();
      const m0 = await monthly();
      await page.goto(`${BASE}/subscriptions?cancelled=1`);
      await main.getByText('腾讯视频').first().waitFor();
      await settle();
      assert.equal(await monthly(), m0, '包含已取消后月均不变');
      results.push(`包含已取消：腾讯视频出现，月均仍为 ${m0}`);

      // 分组改为按分类并折叠一组：URL 写 group，折叠按钮 aria-expanded 切换、组内行隐藏
      await page.goto(`${BASE}/subscriptions`);
      await main.getByText('ChatGPT Plus').first().waitFor();
      await page.getByRole('combobox', { name: '分组' }).click();
      await page.getByRole('option', { name: '按付款来源' }).click();
      await settle();
      assert.match(page.url(), /group=source/);
      const head = main.getByRole('button', { name: /^工行储蓄卡/ });
      assert.equal(await head.getAttribute('aria-expanded'), 'true');
      await head.click();
      assert.equal(await head.getAttribute('aria-expanded'), 'false');
      assert.equal(await main.getByRole('link', { name: '房租' }).isVisible(), false, '折叠后组内行隐藏');
      await head.click();
      assert.equal(await main.getByRole('link', { name: '房租' }).isVisible(), true);
      results.push('分组按付款来源、折叠与展开：aria-expanded 同步、组内行隐藏 / 显示');

      // 撤销后这一期转为已跳过：按钮不能停在「撤销」这一期（修复前会卡住，再点就对已跳过的期调撤销）
      await page.goto(`${BASE}/subscriptions?q=自动记账会员`);
      const autoMark = page.getByRole('button', { name: `标记 自动记账会员 ${md(shift(-1))} 这一期已支付` });
      await autoMark.click();
      const autoUndo = page.getByRole('button', { name: `撤销 自动记账会员 ${md(shift(-1))} 这一期的已支付` });
      await autoUndo.waitFor();
      const fresh = (await call('admin', 'GET', `/api/subscriptions/${auto.id}`));
      await call('admin', 'PUT', `/api/subscriptions/${auto.id}`, { changes: { autoPost: true }, version: fresh.version });
      await autoUndo.click();
      await page.getByText(/已撤销/).first().waitFor();
      await page.waitForTimeout(1500);
      assert.equal(await autoUndo.count(), 0, '撤销后这一期已跳过，按钮不应停在「撤销」');
      results.push('自动记账订阅撤销已支付后这一期转为已跳过：按钮不再停在「撤销」');

      // 视图偏好：手动切到精炼列表会记下；四种视图自工单 04 起全部启用（验收时更新这条过时断言）
      await page.getByRole('radio', { name: '精炼列表' }).click();
      assert.equal(await page.evaluate(() => localStorage.getItem('bs.subView')), 'list');
      assert.equal(await page.getByRole('radio', { name: '成本墙' }).isDisabled(), false);
      results.push('视图：手动切换写入本机偏好 bs.subView；四种视图都可选');
    }

    // 已支付 → 撤销：同一位置换成「撤销」、焦点不丢；撤销后回到「已支付」
    await page.goto(`${BASE}/subscriptions`);
    const mark = page.getByRole('button', { name: `标记 健身房月卡 ${md(shift(-2))} 这一期已支付` });
    await mark.waitFor();
    await mark.click();
    const undo = page.getByRole('button', { name: `撤销 健身房月卡 ${md(shift(-2))} 这一期的已支付` });
    await undo.waitFor();
    await page.getByText(`已标记 健身房月卡 ${md(shift(-2))} 这一期已支付`).waitFor();
    await settle();
    assert.equal(await undo.evaluate((el) => el === document.activeElement), true, '标记后焦点在「撤销」');
    // 行会按新的扣费日换位置：滚到「撤销」所在处再截
    await undo.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `03-subs-row-undo-light-${vp}.png`) });
    await undo.click();
    await mark.waitFor();
    await settle();
    assert.equal(await mark.evaluate((el) => el === document.activeElement), true, '撤销后焦点在「已支付」');
    results.push(`已支付 / 撤销 ${vp}：同一位置切换，焦点不丢`);

    if (vp === '390x844') {
      // 手机点击区：智能视角小标签（伪元素扩区）、视图分段、组头、清空搜索
      await page.goto(`${BASE}/subscriptions?q=健身房`);
      await main.getByText('健身房月卡').first().waitFor();
      const hits = await page.evaluate(() => {
        const out = [];
        const probe = (el, label) => {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          // 以中心为准向四周各探 22px：落点仍是这个控件（或其子元素），点击区就 ≥ 44×44
          const pts = [[cx, cy - 21.5], [cx, cy + 21.5], [cx - 21.5, cy], [cx + 21.5, cy]];
          const miss = pts.map(([x, y]) => document.elementFromPoint(x, y)).filter((hit) => !hit || (hit !== el && !el.contains(hit))).map((hit) => hit ? `${hit.tagName}.${String(hit.className).slice(0, 40)}` : 'null');
          const bad = pts.filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return !hit || (hit !== el && !el.contains(hit)); }).map(([x, y]) => `${Math.round(x - cx)},${Math.round(y - cy)}`);
          out.push([label, Math.round(r.width), Math.round(r.height), miss.length === 0, miss, miss.length ? `pts:${bad.join(' ')}|z:${getComputedStyle(el).zIndex}|top:${Math.round(r.top)}|vh:${innerHeight}` : '']);
        };
        document.querySelectorAll('[role=radiogroup][aria-label="智能视角"] > button').forEach((b, i) => { if (i < 3) probe(b, `视角 ${b.textContent}`); });
        document.querySelectorAll('[role=radiogroup][aria-label="视图"] > button:not(:disabled)').forEach((b) => probe(b, `视图 ${b.textContent}`));
        document.querySelectorAll('main section[aria-label] > div > button[aria-expanded]').forEach((b, i) => { if (i < 2) probe(b, '组头'); });
        const clear = document.querySelector('button[aria-label="清空搜索"]');
        if (clear) probe(clear, '清空搜索');
        const tagX = document.querySelector('button[aria-label^="去掉条件"]');
        if (tagX) probe(tagX, '条件标签 ×');
        const rowBtn = document.querySelector('main li button[aria-label^="标记 "]');
        if (rowBtn) probe(rowBtn, '行内已支付');
        return out;
      });
      const bad = hits.filter((h) => !h[3]);
      assert.deepEqual(bad, [], `手机点击区不足 44px：${JSON.stringify(bad)}`);
      results.push(`手机点击区：${hits.length} 个探测项全部 ≥ 44×44（${hits.map((h) => h[0]).join('、')}）`);
    }

    // 筛选无匹配空态（主操作「清除筛选」）
    await page.goto(`${BASE}/subscriptions?q=zzzz`);
    await main.getByText('没有匹配的订阅').waitFor();
    await settle();
    await page.screenshot({ path: path.join(OUT, `03-subs-empty-nomatch-light-${vp}.png`) });
    await noOverflow(`无匹配 ${vp}`);
    await main.getByRole('button', { name: '清除筛选' }).click();
    await main.getByText('ChatGPT Plus').first().waitFor();
    assert.doesNotMatch(page.url(), /q=/);
    results.push(`无匹配空态 ${vp}：「清除筛选」后回到全部、地址去掉 q`);

    // 首次无订阅空态（另一账号）
    await context.clearCookies();
    await auth('fresh');
    await page.goto(`${BASE}/subscriptions`);
    await main.getByText('还没有订阅').waitFor();
    await settle();
    assert.ok(await main.locator('section').getByRole('button', { name: '添加订阅' }).isVisible());
    await page.screenshot({ path: path.join(OUT, `03-subs-empty-first-light-${vp}.png`) });
    await noOverflow(`首次空态 ${vp}`);
    results.push(`首次无订阅空态 ${vp}：图标 + 一句话 + 添加订阅`);
    await context.close();
  }
  console.log(results.map((r) => `PASS: ${r}`).join('\n'));
} finally {
  await browser.close();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}
