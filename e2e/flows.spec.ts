// 关键流程的浏览器测试：首次部署与引导、记一笔、导入 → 对应付款方式 → 批量确认 → 撤销、订阅到期自动记账 / 只提醒 / 跳过某期、AI 草稿按批次处理、导航随滚动收缩、手机标签栏、统计页入口与月度收支、分类占比、订阅成本、统计按来源筛选、分类与商户页的分类管理、商户管理与合并撤销、拆出别名、商户 → 分类规则、AI 附件、Bark 通知渠道、Telegram 未配置时的提示、交易筛选收拢（来源多选、可删标签、刷新保留）
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deflateSync } from 'node:zlib';
import iconv from 'iconv-lite';
import { expect, test, type Locator, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
const ADMIN = { username: 'admin', password: 'admin password 123' };

// 服务端按上海时区算「今天」，造数据的日期跟它对齐
const shanghaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());

// 组件库下拉（不是原生 <select>）：点开触发器，在毛玻璃弹层里点选项
async function pick(trigger: Locator, name: string) {
  await trigger.click();
  await trigger.page().getByRole('option', { name, exact: true }).click();
}

// 元素及其子孙上由脚本发起、还在播的动画（翻面、弹性落下这类）；不算 CSS 过渡，减少动效时它们缩成 1ms
const scriptedAnimations = (el: Element) => el.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length;

// 订阅页点订阅名打开预览抽屉，再经「查看完整详情」进详情页
async function openSubDetail(page: Page, name: RegExp | string) {
  await page.getByRole('link', { name }).click();
  await page.getByRole('dialog').getByRole('link', { name: '查看完整详情' }).click();
  await expect(page).toHaveURL(/\/subscriptions\/[^/?]+$/);
}

// 订阅页总览卡三列说明文字的词（换行只许落在词与词之间），按文案手工切分
const OVERVIEW_HINT_WORDS: Record<string, string[]> = {
  全部订阅折算月均: ['全部', '订阅', '折算', '月均'],
  '按 12 个月累计': ['按', ' ', '12', ' ', '个月', '累计'],
  不含已取消: ['不含', '已', '取消'],
  当前筛选范围内的月均: ['当前', '筛选', '范围内的', '月均'],
  符合当前筛选条件: ['符合', '当前', '筛选', '条件'],
};

// 手机总览卡：三列排在一行，每列说明不小于 13px、只在词与词之间换行，卡片不横向溢出
async function expectOverviewHintsWhole(overview: Locator) {
  const cols = await overview.locator('dl > div').evaluateAll((divs) => divs.map((div) => {
    const hint = div.querySelector('dd:last-of-type')!;
    // 逐字取矩形顶边：比前一个字低就是换到了下一行，记下这个字在整段里的位置
    const breaks: number[] = [];
    let index = 0;
    let lastTop: number | null = null;
    const walker = document.createTreeWalker(hint, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      for (let k = 0; k < node.data.length; k++, index++) {
        if (node.data[k] === ' ') continue;
        const range = document.createRange();
        range.setStart(node, k);
        range.setEnd(node, k + 1);
        const top = range.getClientRects()[0]!.top;
        if (lastTop !== null && top > lastTop + 2) breaks.push(index);
        lastTop = top;
      }
    }
    return { text: hint.textContent!, breaks, fontSize: parseFloat(getComputedStyle(hint).fontSize), top: Math.round(div.getBoundingClientRect().top) };
  }));
  expect(cols).toHaveLength(3);
  expect(new Set(cols.map((c) => c.top)).size, '三列排在一行').toBe(1);
  for (const col of cols) {
    const words = OVERVIEW_HINT_WORDS[col.text];
    expect(words, `未登记切词的说明：${col.text}`).toBeDefined();
    const bounds = new Set(words!.map((_, n) => words!.slice(0, n).join('').length));
    expect(col.fontSize, col.text).toBeGreaterThanOrEqual(13);
    expect(col.breaks.filter((b) => !bounds.has(b)), `「${col.text}」在词中间断行`).toEqual([]);
  }
  expect(await overview.evaluate((el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth), '无横向溢出').toBe(true);
}

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('用户名').fill(ADMIN.username);
  await page.getByLabel('密码', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '总览' })).toBeVisible();
}

test('首次部署：创建管理员，看到首次使用引导，跳过后各区块是空状态', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel('用户名').fill(ADMIN.username);
  await page.getByLabel('密码', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: '创建管理员并进入' }).click();
  await expect(page.getByRole('heading', { name: '欢迎使用账单订阅' })).toBeVisible();
  await page.getByRole('button', { name: '先随便看看' }).click();
  await expect(page.getByText('还没有订阅')).toBeVisible();
  await expect(page.getByText('草稿箱是空的，导入的账单会先放在这里')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '欢迎使用账单订阅' })).toHaveCount(0);
});

// 开场覆盖层：卡片层带 data-intro，对读屏隐藏，所以「跳过」按钮要带 includeHidden 才找得到
const intro = (page: Page) => page.locator('[data-intro]');
const introSkip = (page: Page) => page.getByRole('button', { name: '跳过', exact: true, includeHidden: true });

test('开场：新标签页打开时播放，期间点「记一笔」直接打开对话框；刷新不再播放；跳过、Esc 结束；直接打开深层地址结束后停在该页；手机上卡片完整在屏内', async ({ page }) => {
  await login(page);
  await expect(intro(page)).toBeVisible();
  // 覆盖层不拦截点击：直接点下面的「记一笔」
  // 开场约 2.5 秒后会自己结束：这几处只等 300ms，确认是这次操作结束了开场
  await page.getByRole('button', { name: '记一笔' }).first().click();
  await expect(intro(page)).toHaveCount(0, { timeout: 300 });
  await expect(page.getByRole('dialog').getByRole('heading', { name: '记一笔' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 刷新：同一标签页已播过，不再出现
  await page.reload();
  await expect(page.getByRole('heading', { name: '总览' })).toBeVisible();
  await expect(intro(page)).toHaveCount(0);

  // 已登录时新开标签页：再播一次；直接打开深层地址，等开场自然结束后仍停在该页
  const deep = await page.context().newPage();
  await deep.goto('/drafts');
  await expect(intro(deep)).toBeVisible();
  await expect(intro(deep)).toHaveCount(0, { timeout: 5_000 });
  await expect(deep).toHaveURL(/\/drafts$/);
  await expect(deep.getByRole('heading', { name: '草稿箱', level: 1 })).toBeVisible();
  await deep.close();

  // 「跳过」
  const skip = await page.context().newPage();
  await skip.goto('/');
  await expect(intro(skip)).toBeVisible();
  await introSkip(skip).click();
  await expect(intro(skip)).toHaveCount(0, { timeout: 300 });
  await skip.close();

  // Esc
  const esc = await page.context().newPage();
  await esc.goto('/');
  await expect(intro(esc)).toBeVisible();
  await esc.keyboard.press('Escape');
  await expect(intro(esc)).toHaveCount(0, { timeout: 300 });
  await esc.close();

  // 播放中正文透明且 inert（点不到、Tab 不进去）；点在正文区域照样结束开场
  const body = await page.context().newPage();
  await body.goto('/');
  await expect(intro(body)).toBeVisible();
  await expect(body.locator('main > div')).toHaveAttribute('inert', '');
  await body.mouse.click(300, 700);
  await expect(intro(body)).toHaveCount(0, { timeout: 300 });
  await expect(body.locator('main > div')).not.toHaveAttribute('inert');
  await body.close();

  // 手机：卡宽约 280px，完整在屏幕内，无横向滚动
  const phone = await page.context().newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto('/');
  await expect(intro(phone)).toBeVisible();
  // 升起过程中带缩放和旋转，按布局尺寸与位置量（不含 transform）
  const card = await intro(phone).locator('.lg-card').evaluate((el: HTMLElement) => {
    let left = 0;
    for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) left += n.offsetLeft;
    return { width: el.offsetWidth, left };
  });
  expect(card.width).toBe(280);
  expect(card.left).toBeGreaterThanOrEqual(0);
  expect(card.left + card.width).toBeLessThanOrEqual(390);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // 「跳过」点击区 ≥44px：按钮上下沿外 2px 仍点得到它
  const sb = (await introSkip(phone).boundingBox())!;
  const hit = await introSkip(phone).evaluate((el, b) => [b.y - 2, b.y + b.height + 2].every((y) => el.contains(document.elementFromPoint(b.x + b.width / 2, y))), sb);
  expect(sb.height + 4).toBeGreaterThanOrEqual(44);
  expect(hit).toBe(true);
  await phone.close();
});

test('开场：未完成引导的用户也播放，结束后停在引导页；系统或应用内「减少动效」时覆盖层在 300ms 内消失', async ({ browser, page }) => {
  await login(page);
  const user = { username: 'introuser', password: 'introuser password 123' };
  expect((await page.request.post('/api/admin/users', { data: { ...user, role: 'user' } })).ok()).toBe(true);
  // 记下覆盖层出现与消失的时刻
  const watch = () => {
    const w = window as unknown as { __intro: { shown?: number; gone?: number } };
    w.__intro = {};
    new MutationObserver(() => {
      const on = !!document.querySelector('[data-intro]');
      if (on && w.__intro.shown === undefined) w.__intro.shown = performance.now();
      if (!on && w.__intro.shown !== undefined && w.__intro.gone === undefined) w.__intro.gone = performance.now();
    }).observe(document, { childList: true, subtree: true });
  };
  const span = (p: Page) => p.evaluate(() => (window as unknown as { __intro: { shown?: number; gone?: number } }).__intro);

  // 未引导的新用户：登录后播放，等它自然结束，停在引导页
  const ctx = await browser.newContext();
  try {
    const p = await ctx.newPage();
    await p.goto('/login');
    await p.getByLabel('用户名').fill(user.username);
    await p.getByLabel('密码', { exact: true }).fill(user.password);
    await p.getByRole('button', { name: '登录' }).click();
    await expect(intro(p)).toBeVisible();
    await expect(intro(p)).toHaveCount(0, { timeout: 5_000 });
    await expect(p.getByRole('heading', { name: '欢迎使用账单订阅' })).toBeVisible();
  } finally {
    await ctx.close();
  }

  // 系统「减少动态效果」
  const sys = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const p = await sys.newPage();
    await p.addInitScript(watch);
    expect((await p.request.post('/api/auth/login', { data: ADMIN })).ok()).toBe(true);
    await p.goto('/');
    await expect(p.getByRole('heading', { name: '总览' })).toBeVisible();
    await expect.poll(async () => (await span(p)).gone).toBeDefined();
    const s = await span(p);
    expect(s.gone! - s.shown!).toBeLessThanOrEqual(300);
  } finally {
    await sys.close();
  }

  // 应用内「减少动效」开关
  expect((await page.request.put('/api/me/settings', { data: { reduceMotion: true } })).ok()).toBe(true);
  const app = await page.context().newPage();
  try {
    await app.addInitScript(watch);
    await app.goto('/');
    await expect(app.getByRole('heading', { name: '总览' })).toBeVisible();
    await expect.poll(async () => (await span(app)).gone).toBeDefined();
    const s = await span(app);
    expect(s.gone! - s.shown!).toBeLessThanOrEqual(300);
  } finally {
    await app.close();
    expect((await page.request.put('/api/me/settings', { data: { reduceMotion: false } })).ok()).toBe(true);
  }
});

test('统计：还没有交易时显示空状态与「导入账单」，不显示空图表', async ({ page }) => {
  await login(page);
  await page.goto('/reports');
  await expect(page.getByRole('heading', { name: '统计', level: 1 })).toBeVisible();
  await expect(page.getByText('还没有可统计的交易').first()).toBeVisible();
  await expect(page.getByRole('link', { name: '导入账单' })).toBeVisible();
  await expect(page.getByRole('img', { name: /每月收入与支出柱状图/ })).toHaveCount(0);
  // 没有订阅也没有交易：只有空状态
  await expect(page.locator('[data-subscription-cost]')).toHaveCount(0);
});

test('统计：只有订阅、没有交易时，空状态旁照常显示订阅成本', async ({ browser, page }) => {
  await login(page);
  // 另开一个只有订阅的账号，不影响后面用例里管理员的数据
  const user = { username: 'subonly', password: 'subonly password 123' };
  expect((await page.request.post('/api/admin/users', { data: { ...user, role: 'user' } })).ok()).toBe(true);
  const ctx = await browser.newContext();
  try {
    const p = await ctx.newPage();
    expect((await p.request.post('/api/auth/login', { data: user })).ok()).toBe(true);
    expect((await p.request.post('/api/me/onboarded')).ok()).toBe(true);
    const today = shanghaiToday();
    // 关掉到期自动记一笔：今天扣费也不生成交易
    const acc = await (await p.request.post('/api/accounts', { data: { name: '储蓄卡', type: 'debit', currency: 'CNY' } })).json();
    expect((await p.request.post('/api/subscriptions', { data: { name: '只有订阅的会员', amount: 3000, currency: 'CNY', accountId: acc.data.id, startDate: today, cycle: { unit: 'month', every: 1 }, autoPost: false } })).ok()).toBe(true);

    await p.goto('/reports');
    await expect(p.getByText('还没有可统计的交易').first()).toBeVisible();
    await expect(p.getByRole('link', { name: '导入账单' })).toBeVisible();
    await expect(p.getByRole('img', { name: /每月收入与支出柱状图/ })).toHaveCount(0);
    const cost = p.locator('[data-subscription-cost]');
    await expect(cost.getByRole('heading', { name: '订阅成本' })).toBeVisible();
    await expect(cost.getByText('1 个计入的订阅，每月合计')).toBeVisible();
    await expect(cost.locator('[data-cost-row]').first()).toContainText('只有订阅的会员');
  } finally {
    await ctx.close();
  }
});

test('来源名称：引导、添加和编辑时，不可见名称只在字段旁报错，合法名称保留格式字符', async ({ page, request }) => {
  const user = { username: 'source_name', password: 'source password 123' };
  expect((await request.post('/api/auth/login', { data: ADMIN })).ok()).toBe(true);
  expect((await request.post('/api/admin/users', { data: user })).ok()).toBe(true);
  expect((await page.request.post('/api/auth/login', { data: user })).ok()).toBe(true);

  const writes: string[] = [];
  page.on('request', (r) => {
    if (['POST', 'PUT'].includes(r.method()) && /^\/api\/accounts(?:\/[^/]+)?$/.test(new URL(r.url()).pathname)) writes.push(r.method());
  });
  async function checkName(validName: string, method: 'POST' | 'PUT') {
    const name = page.getByLabel('名称');
    const form = page.locator('form').filter({ has: name });
    const save = form.getByRole('button', { name: '保存' });
    for (const value of ['\u200b', '\u200b\u200c\u200d\u2060', ' \u200b ', '\u00ad', '\u001f', '\ufff9\ufffa\ufffb', '\u070f']) {
      await name.fill(value);
      await save.click();
      await expect(form.getByRole('alert')).toHaveText('请填写名称');
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      // 立即计数，避免重试等到轻提示自动消失。
      expect({
        messages: await page.getByText('请填写名称', { exact: true }).count(),
        toasts: await page.locator('div.fixed[aria-live="polite"] > [role]').count(),
        writes,
      }).toEqual({ messages: 1, toasts: 0, writes: [] });
    }
    await name.fill(validName);
    await save.click();
    await expect(form).toHaveCount(0);
    expect(writes).toEqual([method]);
    writes.length = 0;
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: '开始设置' }).click();
  await checkName('引导来源', 'POST');
  await expect(page.getByRole('heading', { name: '第一笔记录' })).toBeVisible();
  expect((await page.request.post('/api/me/onboarded')).ok()).toBe(true);

  const family = '👨\u200d👩\u200d👧';
  const persian = 'می\u200cخواهم';
  await page.goto('/accounts');
  await expect(page.getByText('引导来源', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加来源' }).click();
  await checkName(family, 'POST');
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: family });
  await row.getByRole('button', { name: '编辑' }).click();
  await checkName(persian, 'PUT');
  await page.reload();
  await expect(page.getByText(persian, { exact: true })).toBeVisible();
});

test('记一笔：金额为 0 被拒绝并在字段旁提示；保存后出现在交易里', async ({ page }) => {
  await login(page);
  await page.goto('/accounts');
  await page.getByRole('button', { name: '添加来源' }).first().click();
  await page.getByLabel('名称').fill('支付宝余额');
  await pick(page.getByLabel('类型'), '支付平台');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已添加来源：支付宝余额')).toBeVisible();

  await page.getByRole('button', { name: '记一笔' }).click();
  const dialog = page.getByRole('dialog');
  // 记一笔只有支出、收入两种
  await expect(dialog.getByRole('radiogroup', { name: '记一笔' }).getByRole('radio')).toHaveText(['支出', '收入']);
  await dialog.getByLabel('金额').fill('0');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: '金额要大于 0' })).toBeVisible();
  await dialog.getByLabel('金额').fill('32');
  await dialog.getByLabel('商户').fill('美团外卖');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已记一笔支出：美团外卖 ¥32.00')).toBeVisible();
  await page.goto('/transactions');
  await expect(page.getByRole('button', { name: /美团外卖/ })).toBeVisible();
});

test('导入账单：预览 → 导入 → 对应付款方式 → 选分类确认（新建商户）→ 批量确认 → 撤销', async ({ page }) => {
  await login(page);
  const csv = iconv.encode([
    '------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------',
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    '2026-12-04 19:42:10,餐饮美食,盒马,x,晚饭,支出,86.40,余额,交易成功,2026120422001400901\t,T1\t,,',
    '2026-12-03 12:00:00,餐饮美食,瑞幸咖啡,x,拿铁,支出,13.90,余额,交易成功,2026120322001400902\t,T2\t,,',
    '2026-12-02 10:00:00,充值缴费,一卡通充值,/,一卡通,支出,50.00,余额,交易关闭,2026120222001400903\t,\t,,',
    '2026-12-01 09:00:00,投资理财,余额宝,/,余额宝-单次转入,不计收支,500.00,余额,交易成功,2026120122001400904\t,\t,,',
  ].join('\r\n'), 'gb18030');
  await page.goto('/import');
  // 解析失败：沿用原来的报错，不出现小票
  await page.locator('input[type=file]').setInputFiles({ name: '不是账单.csv', mimeType: 'text/csv', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert').filter({ hasText: '无法识别的账单文件' })).toBeVisible();
  await expect(page.locator('[data-receipt]')).toHaveCount(0);
  // 超过 8 条进草稿箱：小票只打前 8 条（账单原顺序），末行写明共几条；日期写死在 2026 年，只预览不导入
  const many = iconv.encode([
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    ...Array.from({ length: 10 }, (_, i) => `2026-11-${String(20 - i).padStart(2, '0')} 12:00:00,餐饮美食,商户${i + 1},x,午饭,支出,${i + 1}.00,余额,交易成功,20261120220014009${String(i).padStart(2, '0')}\t,\t,,`),
  ].join('\r\n'), 'gb18030');
  await page.locator('input[type=file]').setInputFiles({ name: '十条.csv', mimeType: 'text/csv', buffer: many });
  // 先等末行打出（打印结束），再数行数：打印途中恰好打到第 8 行时也会是 8 行
  await expect(page.locator('[data-receipt]').getByText('前 8 条 · 共 10 条进草稿箱')).toBeVisible();
  await expect(page.getByRole('list', { name: '将进草稿箱的交易' }).getByRole('listitem')).toHaveText(Array.from({ length: 8 }, (_, i) => `11/${20 - i}商户${i + 1}¥${i + 1}.00`));
  await page.getByRole('button', { name: '换一个文件' }).click();
  // 整份都被跳过的账单：小票只打一行空提示，统计照常出现
  const skippedOnly = iconv.encode([
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    '2026-12-02 10:00:00,充值缴费,一卡通充值,/,一卡通,支出,50.00,余额,交易关闭,2026120222001400913\t,\t,,',
    '2026-12-01 09:00:00,投资理财,余额宝,/,余额宝-单次转入,不计收支,500.00,余额,交易成功,2026120122001400914\t,\t,,',
  ].join('\r\n'), 'gb18030');
  const receipt = page.getByRole('list', { name: '将进草稿箱的交易' });
  await page.locator('input[type=file]').setInputFiles({ name: '全部跳过.csv', mimeType: 'text/csv', buffer: skippedOnly });
  await expect(page.getByText('识别为 支付宝 · 支付宝 App CSV')).toBeVisible();
  // 小票打印中（第一行要约 460ms 后才出来）就能点「换一个文件」，不用等动画
  await expect(receipt).toBeAttached();
  await page.getByRole('button', { name: '换一个文件' }).click({ timeout: 300 });
  await expect(page.getByText('把账单文件拖到这里，或点击选择')).toBeVisible({ timeout: 300 });
  await page.locator('input[type=file]').setInputFiles({ name: '全部跳过.csv', mimeType: 'text/csv', buffer: skippedOnly });
  await expect(receipt.getByRole('listitem')).toHaveText(['没有可进草稿箱的交易']);
  await expect(page.locator('dl').getByText('将进入草稿箱').locator('..')).toContainText('0');
  await expect(page.locator('dl').getByText('交易关闭，跳过').locator('..')).toContainText('1');
  await page.getByRole('button', { name: '换一个文件' }).click();
  // 减少动效：小票与数字一出来就是完整的（不等打印，数字不从 0 滚）
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('input[type=file]').setInputFiles({ name: '全部跳过.csv', mimeType: 'text/csv', buffer: skippedOnly });
  await expect(page.getByText('识别为 支付宝 · 支付宝 App CSV')).toBeVisible();
  await expect(receipt.getByRole('listitem')).toHaveText(['没有可进草稿箱的交易'], { timeout: 300 });
  await expect(page.locator('dl').getByText('交易关闭，跳过').locator('..').locator('dd [aria-hidden]')).toHaveText('1', { timeout: 300 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: '换一个文件' }).click();

  await page.locator('input[type=file]').setInputFiles({ name: '支付宝交易明细.csv', mimeType: 'text/csv', buffer: csv });
  await expect(page.getByText('识别为 支付宝 · 支付宝 App CSV')).toBeVisible();
  // 小票逐行打出将进草稿箱的两条，读屏按账单原顺序（视觉上最先打的在最下面），跳过的不出现
  await expect(receipt.getByRole('listitem')).toHaveText(['12/04盒马¥86.40', '12/03瑞幸咖啡¥13.90']);
  await expect(page.locator('[data-receipt]').getByText('共 2 条进草稿箱')).toBeVisible();
  await expect(page.locator('dl').getByText('将进入草稿箱').locator('..')).toContainText('2');
  await expect(page.locator('dl').getByText('交易关闭，跳过').locator('..')).toContainText('1');
  await expect(page.locator('dl').getByText('非消费流水，跳过').locator('..')).toContainText('1');
  await expect(page.getByText('建议只导支付宝和微信的账单；银行卡和信用卡只导没走这两个平台的部分，避免同一笔记两次。')).toBeVisible();
  // 步骤条：已完成的步骤除颜色外还有可读的「已完成」标记，当前步骤仍标为当前
  const steps = page.getByRole('list').filter({ hasText: '选择账单文件' }).getByRole('listitem');
  await expect(steps.nth(0)).toContainText('已完成');
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(steps.nth(1)).not.toContainText('已完成');
  await page.getByRole('button', { name: '导入 2 条到草稿箱' }).click();
  // 结果同时出现在提示条和导入卡片里
  await expect(page.getByText('已导入「支付宝交易明细.csv」：2 条进入草稿箱，跳过 1 笔交易关闭、1 笔非消费流水').first()).toBeVisible();
  await expect(steps.nth(0)).toContainText('已完成');
  await expect(steps.nth(1)).toContainText('已完成');
  await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
  await pick(page.getByRole('combobox').first(), '支付宝余额');
  await expect(page.getByText(/已记住：支付宝「余额」→ 支付宝余额/)).toBeVisible();

  await page.goto('/drafts');
  // 两条都是未知商户：先选分类才能确认
  await expect(page.getByText('未知商户：先选一个分类').first()).toBeVisible();
  await pick(page.getByRole('combobox', { name: '分类' }).first(), '买菜');
  await page.getByRole('button', { name: '确认入账' }).first().click();
  await expect(page.getByText(/已入账：盒马 −¥86.40，已新建商户「盒马」/)).toBeVisible();

  // 第二份账单里的盒马已是已知商户、付款方式已记住：可以批量确认；瑞幸仍要单独处理
  const csv2 = iconv.encode([
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    '2026-12-05 18:00:00,餐饮美食,盒马,x,水果,支出,42.00,余额,交易成功,2026120522001400904\t,T4\t,,',
  ].join('\r\n'), 'gb18030');
  await page.goto('/import');
  await page.locator('input[type=file]').setInputFiles({ name: '支付宝交易明细-2.csv', mimeType: 'text/csv', buffer: csv2 });
  await page.getByRole('button', { name: '导入 1 条到草稿箱' }).click();
  await expect(page.getByText(/已导入「支付宝交易明细-2.csv」：1 条进入草稿箱/).first()).toBeVisible();
  await page.goto('/drafts');
  await page.getByRole('button', { name: /批量确认 1 条没问题的/ }).click();
  await expect(page.getByText('批量确认 1 条；1 条有问题要单独处理，仍在草稿箱')).toBeVisible();

  await page.goto('/import');
  await page.getByRole('listitem').filter({ hasText: '支付宝交易明细.csv' }).getByRole('button', { name: '撤销' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '撤销' }).click();
  await expect(page.getByText(/已撤销「支付宝交易明细.csv」：删除 1 笔交易、丢弃 1 条草稿/)).toBeVisible();
});

test('订阅提醒清单：打开自动记账的到期自动记一笔；关掉后只提醒、过了扣费日显示「已到期」；跳过某期并撤销', async ({ page }) => {
  await login(page);
  const today = shanghaiToday();
  const shift = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
  await page.goto('/subscriptions');
  await page.getByRole('button', { name: '添加订阅' }).first().click();
  const dialog = page.getByRole('dialog');
  // 不展开任何区域就能看到「到期自动记一笔」（默认打开）与「提前几天提醒」（默认 3）
  const autoSwitch = dialog.getByRole('switch', { name: /到期自动记一笔/ });
  await expect(autoSwitch).toBeVisible();
  await expect(autoSwitch).toBeChecked();
  await expect(dialog.getByLabel('提前几天提醒')).toHaveValue('3');
  await expect(dialog.getByText('匹配关键词')).toHaveCount(0);
  await expect(dialog.getByText('核对参数')).toHaveCount(0);
  await dialog.getByLabel('名称').fill('iCloud+ 200GB');
  await dialog.locator('#sf-amount').fill('21');
  await dialog.getByLabel('首次扣费日').fill(shift(-10));
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已添加订阅：iCloud+ 200GB')).toBeVisible();

  // 关掉自动记账的订阅：到期只提醒不记账
  await page.getByRole('button', { name: '添加订阅' }).first().click();
  await dialog.getByLabel('名称').fill('Netflix');
  await dialog.locator('#sf-amount').fill('68');
  await dialog.getByLabel('首次扣费日').fill(shift(-3));
  await dialog.getByRole('switch', { name: /到期自动记一笔/ }).click();
  await expect(dialog.getByRole('switch', { name: /到期自动记一笔/ })).not.toBeChecked();
  await dialog.getByLabel('提前几天提醒').fill('5');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已添加订阅：Netflix')).toBeVisible();

  // iCloud：过去那期已自动记一笔
  await openSubDetail(page, /iCloud\+ 200GB/);
  const periods = page.locator('li').filter({ has: page.getByText('应扣 ¥21.00') });
  const pastRow = periods.filter({ hasText: md(shift(-10)) });
  await expect(pastRow.getByText('已记账', { exact: true })).toBeVisible();
  await expect(page.getByText('扣费日当天自动记一笔支出')).toBeVisible();
  await expect(page.getByText('扣费前 3 天')).toBeVisible();
  // 跳过下一期，再撤销（按钮的可访问名称带日期）
  const nextBtn = page.getByRole('button', { name: /^跳过 .+ 这一期$/ }).last();
  const nextDate = (await nextBtn.getAttribute('aria-label'))!.replace(/^跳过 | 这一期$/g, '');
  const skippedRow = periods.filter({ hasText: nextDate });
  // 印章：灰色圆章写着「已跳过」，读屏能读到这几个字
  const stamp = skippedRow.locator('[data-stamp]');
  // 跳过失败：不盖章，状态和按钮保持原样，提示错误
  await page.route('**/api/periods/*/skip', (route) => route.fulfill({ status: 409, json: { ok: false, message: '这一期刚被改过，请刷新后再试' } }));
  await nextBtn.click();
  await expect(page.getByText('这一期刚被改过，请刷新后再试')).toBeVisible();
  await expect(stamp).toHaveCount(0);
  await expect(page.getByRole('button', { name: `跳过 ${nextDate} 这一期` })).toBeVisible();
  await page.unroute('**/api/periods/*/skip');
  // 印章不参与排版：跳过前后这一行的高度不变（桌面与手机 390 都看）
  const rowHeight = async () => (await skippedRow.boundingBox())!.height;
  const phone = async <T,>(fn: () => Promise<T>) => {
    await page.setViewportSize({ width: 390, height: 844 });
    try { return await fn(); } finally { await page.setViewportSize({ width: 1440, height: 900 }); }
  };
  const heightBefore = await rowHeight();
  const phoneHeightBefore = await phone(rowHeight);
  await nextBtn.click();
  await expect(skippedRow.getByText('已跳过', { exact: true })).toBeVisible();
  await expect(stamp).toHaveText('已跳过');
  await expect(stamp).toBeVisible();
  await expect(skippedRow.getByRole('button', { name: `撤销跳过 ${nextDate} 这一期` })).toBeVisible();
  await expect.poll(rowHeight).toBe(heightBefore);
  await phone(() => expect.poll(rowHeight).toBe(phoneHeightBefore));
  await page.getByRole('button', { name: `撤销跳过 ${nextDate} 这一期` }).click();
  // 读屏经轻提示听到这一期恢复了
  await expect(page.getByText(`已撤销跳过 iCloud+ 200GB ${nextDate} 这一期`)).toBeVisible();
  await expect(page.getByRole('button', { name: `跳过 ${nextDate} 这一期` })).toBeVisible();
  await expect(stamp).toHaveCount(0);
  // 减少动效：直接换成印章，不翻面、不弹落（状态处没有在播的动画）
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: `跳过 ${nextDate} 这一期` }).click();
  await expect(stamp).toBeVisible();
  expect(await skippedRow.evaluate(scriptedAnimations)).toBe(0);
  await page.getByRole('button', { name: `撤销跳过 ${nextDate} 这一期` }).click();
  await expect(stamp).toHaveCount(0);
  expect(await skippedRow.evaluate(scriptedAnimations)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.getByText(/可能漏扣|宽限期|已对上|手动关联/)).toHaveCount(0);

  await page.goto('/transactions');
  await expect(page.getByText('iCloud+ 200GB').first()).toBeVisible();
  await expect(page.getByText('Netflix')).toHaveCount(0);

  // Netflix：过了扣费日显示中性的「已到期」，没有记账
  await page.goto('/subscriptions');
  await openSubDetail(page, /Netflix/);
  const netflixPast = page.locator('li').filter({ hasText: md(shift(-3)) }).filter({ has: page.getByText('应扣 ¥68.00') });
  await expect(netflixPast.getByText('已到期', { exact: true })).toBeVisible();
  await expect(page.getByText('只提醒，付了以后点「已支付」记一笔')).toBeVisible();
  // 已到期的期可以标记已支付：「已支付」与「跳过」同在一行不溢出（桌面与手机 390）；点了变为已记账，同一位置换成「撤销」，行高不变
  const pastMd = md(shift(-3));
  const markPaid = netflixPast.getByRole('button', { name: `标记 Netflix ${pastMd} 这一期已支付` });
  const fitsRow = async () => {
    const row = (await netflixPast.boundingBox())!;
    for (const b of [markPaid, netflixPast.getByRole('button', { name: `跳过 ${pastMd} 这一期` })]) {
      const box = (await b.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
      expect(box.y + box.height).toBeLessThanOrEqual(row.y + row.height + 0.5);
      // 不压住金额和状态标签
      for (const other of [netflixPast.getByText('应扣 ¥68.00'), netflixPast.getByText('已到期', { exact: true })]) {
        const o = (await other.boundingBox())!;
        const overlap = box.x < o.x + o.width && o.x < box.x + box.width && box.y < o.y + o.height && o.y < box.y + box.height;
        expect(overlap).toBe(false);
      }
    }
  };
  await expect(markPaid).toBeVisible();
  await fitsRow();
  await page.setViewportSize({ width: 390, height: 844 });
  await fitsRow();
  // 行入场动画带缩放，量排版高度（offsetHeight）而不是外框
  const layoutHeight = () => netflixPast.evaluate((el) => (el as HTMLElement).offsetHeight);
  const pastHeight = await layoutHeight();
  await markPaid.click();
  await expect(page.getByText(`已标记 Netflix ${pastMd} 这一期已支付`)).toBeVisible();
  await expect(netflixPast.getByText('已记账', { exact: true })).toBeVisible();
  const undoPaid = netflixPast.getByRole('button', { name: `撤销 Netflix ${pastMd} 这一期的已支付` });
  await expect(undoPaid).toBeVisible();
  await expect(undoPaid).toBeFocused();
  expect(await layoutHeight()).toBe(pastHeight);
  await page.setViewportSize({ width: 1440, height: 900 });
  await undoPaid.click();
  await expect(netflixPast.getByText('已到期', { exact: true })).toBeVisible();
  await expect(markPaid).toBeVisible();
  // 扣费日在提醒范围外的期（下个月）不显示「已支付」
  const netflixNext = page.locator('li').filter({ has: page.getByText('应扣 ¥68.00') }).filter({ hasNotText: pastMd });
  await expect(netflixNext.first()).toBeVisible();
  await expect(netflixNext.getByRole('button', { name: /已支付$/ })).toHaveCount(0);
  await expect(page.getByText('扣费前 5 天')).toBeVisible();
  await expect(page.getByText(/可能漏扣|宽限期/)).toHaveCount(0);
  // 后面统计订阅成本的用例只算它自己加的订阅：Netflix 直接退订
  const netflixId = page.url().split('/').pop()!;
  const netflix = await (await page.request.get(`/api/subscriptions/${netflixId}`)).json();
  expect((await page.request.post(`/api/subscriptions/${netflixId}/status`, { data: { status: 'cancelled', version: netflix.version } })).ok()).toBe(true);

  await page.goto('/subscriptions');
  await openSubDetail(page, /iCloud\+ 200GB/);
  // 退订后只弹一条提示，且带「恢复扣费」
  await page.getByRole('button', { name: '退订' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '退订' }).click();
  const toasts = page.getByRole('status').filter({ hasText: 'iCloud+ 200GB：已标记退订' });
  await expect(toasts.getByRole('button', { name: '恢复扣费' })).toBeVisible();
  // 不用会重试的 toHaveCount：普通提示 4 秒后自动消失，重试等下去也会变成 1 条
  expect(await toasts.count()).toBe(1);
});

test('订阅列表与总览：已到期未付的期排最前，行内点「已支付」直接记账、不打开预览（桌面 1440 与手机 390）', async ({ page, browser }) => {
  await login(page);
  // 另开一个账号，只放这几个订阅，顺序不受前面用例的数据影响
  const user = { username: 'paidinline', password: 'paidinline password 123' };
  expect((await page.request.post('/api/admin/users', { data: { ...user, role: 'user' } })).ok()).toBe(true);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const p = await ctx.newPage();
    expect((await p.request.post('/api/auth/login', { data: user })).ok()).toBe(true);
    expect((await p.request.post('/api/me/onboarded')).ok()).toBe(true);
    const today = shanghaiToday();
    const shift = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
    const acc = await (await p.request.post('/api/accounts', { data: { name: '储蓄卡', type: 'debit', currency: 'CNY' } })).json();
    // 先建下个月扣费的，再建三个已到期的（关掉自动记账）：列表与总览都应按扣费日排，而不是按创建顺序
    for (const [name, start] of [['下月才扣的会员', shift(20)], ['过期会员丙', shift(-1)], ['过期会员乙', shift(-2)], ['过期会员甲', shift(-3)]] as const) {
      expect((await p.request.post('/api/subscriptions', { data: { name, amount: 1800, currency: 'CNY', accountId: acc.data.id, startDate: start, cycle: { unit: 'month', every: 1 }, autoPost: false } })).ok()).toBe(true);
    }
    const markPaid = (name: string, days: number) => p.getByRole('button', { name: `标记 ${name} ${md(shift(days))} 这一期已支付` });
    const noOverlap = async (row: Locator, btn: Locator, others: Locator[]) => {
      const r = (await row.boundingBox())!;
      const b = (await btn.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(r.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(r.x + r.width + 0.5);
      expect(b.y + b.height).toBeLessThanOrEqual(r.y + r.height + 0.5);
      for (const other of others) {
        const o = (await other.boundingBox())!;
        expect(b.x < o.x + o.width && o.x < b.x + b.width && b.y < o.y + o.height && o.y < b.y + b.height).toBe(false);
      }
    };

    // 总览：钱包最上面一张是最早的已到期期，带「已到期」与「已支付」，只有这一张带按钮
    await p.goto('/');
    const wallet = p.locator('[data-wallet]');
    const top = wallet.locator(':scope > div').first();
    await expect(top.getByRole('button').first()).toHaveAccessibleName(new RegExp(`^过期会员甲，${md(shift(-3))}`));
    await expect(top.getByText('已到期', { exact: true })).toBeVisible();
    await expect(markPaid('过期会员甲', -3)).toBeVisible();
    await expect(wallet.getByRole('button', { name: /已支付$/ })).toHaveCount(1);
    await markPaid('过期会员甲', -3).click();
    await expect(p.getByText(`已标记 过期会员甲 ${md(shift(-3))} 这一期已支付`)).toBeVisible();
    await expect(p).toHaveURL(/\/$/);
    await expect(top.getByRole('button').first()).toHaveAccessibleName(new RegExp(`^过期会员乙，${md(shift(-2))}`));
    // 手机 390：最上面一张的「已支付」完整在卡片内，不压住名称和金额
    await p.setViewportSize({ width: 390, height: 844 });
    await expect(markPaid('过期会员乙', -2)).toBeVisible();
    await noOverlap(top, markPaid('过期会员乙', -2), [top.getByText('过期会员乙'), top.getByText('¥18.00')]);
    await p.setViewportSize({ width: 1440, height: 900 });

    // 订阅列表：已到期未付的排在组首（到期越早越前），下月才扣的在后；点「已支付」留在列表、该行更新为「撤销」
    await p.goto('/subscriptions');
    const rows = p.locator('main li');
    await expect(rows.first()).toContainText('过期会员乙');
    await expect(rows.nth(1)).toContainText('过期会员丙');
    await expect(rows.nth(2)).toContainText('下月才扣的会员');
    await expect(rows.nth(3)).toContainText('过期会员甲'); // 已标记，下次扣费是下个月那期
    await expect(rows.first().getByText('已到期', { exact: true })).toBeVisible();
    await markPaid('过期会员乙', -2).click();
    await expect(p.getByText(`已标记 过期会员乙 ${md(shift(-2))} 这一期已支付`)).toBeVisible();
    await expect(p).toHaveURL(/\/subscriptions$/);
    await expect(markPaid('过期会员乙', -2)).toHaveCount(0);
    await expect(rows.first()).toContainText('过期会员丙');
    // 同一位置换成「撤销」这一期，焦点留在这个按钮上（行按新的扣费日换了位置也不丢）
    await expect(p.getByRole('button', { name: `撤销 过期会员乙 ${md(shift(-2))} 这一期的已支付` })).toBeFocused();
    // 点行的其余位置（铺满整行的链接接住点击）打开预览抽屉，经「查看完整详情」进详情页；返回后抽屉仍开着，Esc 关掉
    await rows.first().click({ position: { x: 600, y: 20 } });
    await expect(p).toHaveURL(/\/subscriptions\?sub=/);
    await p.getByRole('dialog').getByRole('link', { name: '查看完整详情' }).click();
    await expect(p).toHaveURL(/\/subscriptions\/[^/?]+$/);
    await p.goBack();
    await expect(p.getByRole('dialog')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toHaveCount(0);
    await expect(p).toHaveURL(/\/subscriptions$/);

    // 手机 390：「已支付」完整可见、在本行内，不压住名称、金额和标签
    await p.setViewportSize({ width: 390, height: 844 });
    const first = rows.first();
    await expect(first).toContainText('过期会员丙');
    await noOverlap(first, markPaid('过期会员丙', -1), [first.getByText('过期会员丙', { exact: true }), first.getByText(/ · ¥18\.00/), first.getByText('已到期', { exact: true })]);
    await markPaid('过期会员丙', -1).click();
    await expect(p.getByText(`已标记 过期会员丙 ${md(shift(-1))} 这一期已支付`)).toBeVisible();
    await expect(p).toHaveURL(/\/subscriptions$/);
    await expect(p.getByRole('button', { name: /^标记 .*已支付$/ })).toHaveCount(0);
    await expect(p.getByRole('button', { name: `撤销 过期会员丙 ${md(shift(-1))} 这一期的已支付` })).toBeFocused();
  } finally {
    await ctx.close();
  }
});

test('订阅页改版：搜索与智能视角联动总览、更多筛选与可删标签、四种视图切换与记忆、各视图打开预览抽屉并进详情、抽屉内已支付与撤销、表单三种图标来源在列表渲染（桌面 1440 与手机 390）', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await login(page);
  // 另开一个账号，只放这几个订阅，金额与条数不受前面用例影响
  const user = { username: 'subviews', password: 'subviews password 123' };
  expect((await page.request.post('/api/admin/users', { data: { ...user, role: 'user' } })).ok()).toBe(true);
  const today = shanghaiToday();
  const shift = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const iconUrl = 'https://icon.example.test/subviews.png';
  for (const [i, viewport] of [{ width: 1440, height: 900 }, { width: 390, height: 844 }].entries()) {
    const mobile = viewport.width < 768;
    const ctx = await browser.newContext({ viewport });
    try {
      const p = await ctx.newPage();
      expect((await p.request.post('/api/auth/login', { data: user })).ok()).toBe(true);
      expect((await p.request.post('/api/me/onboarded')).ok()).toBe(true);
      await p.route(iconUrl, (route) => route.fulfill({ contentType: 'image/png', body: receiptPng(64, 64) }));
      if (i === 0) {
        const acc = async (name: string, type: string, last4?: string) => (await (await p.request.post('/api/accounts', { data: { name, type, currency: 'CNY', ...(last4 ? { last4 } : {}) } })).json()).data.id as string;
        const card = await acc('招行信用卡', 'credit', '0123');
        const bank = await acc('工行储蓄卡', 'debit');
        // 房租下一期在半个月后；Spotify 3 天后扣（7 天内扣费只有它）；健身房月卡 2 天前到期未付（可标记已支付）；车险年付
        for (const [name, amount, accountId, startDate, unit] of [['房租', 450000, bank, shift(-15), 'month'], ['Spotify 家庭', 1500, card, shift(3), 'month'], ['健身房月卡', 39900, bank, shift(-2), 'month'], ['车险', 380000, card, shift(-200), 'year']] as const) {
          expect((await p.request.post('/api/subscriptions', { data: { name, amount, currency: 'CNY', accountId, startDate, cycle: { unit, every: 1 }, autoPost: false } })).ok()).toBe(true);
        }
      }
      await p.goto('/subscriptions');
      const main = p.locator('main');
      const overview = p.locator('[aria-label="本月固定支出"]');
      const names = () => main.locator('[data-sub-link]').allTextContents();
      await expect(overview).toContainText('全部订阅');
      if (mobile) await expectOverviewHintsWhole(overview);
      // 第二轮多了第一轮在表单里新建的 3 条
      const total = i === 0 ? 4 : 7;

      // 搜索：列表只剩房租，总览改为筛选结果、月均 ¥4,500.00 并写出占全部月均；网址带 q
      await p.getByRole('searchbox', { name: '搜索订阅' }).fill('房租');
      await expect(p).toHaveURL(/[?&]q=/);
      await expect.poll(names).toEqual(['房租']);
      await expect(overview).toContainText('筛选结果');
      await expect(overview).toContainText('¥4,500.00');
      await expect(overview).toContainText('占全部月均');
      if (mobile) await expectOverviewHintsWhole(overview);
      await p.getByRole('button', { name: '清空搜索' }).click();
      await expect(overview).toContainText('全部订阅');

      // 智能视角「7 天内扣费」：只剩 Spotify，总览月均 ¥15.00
      await p.getByRole('radiogroup', { name: '智能视角' }).getByRole('radio', { name: '7 天内扣费' }).click();
      await expect(p).toHaveURL(/smart=due7d/);
      await expect.poll(names).toEqual(['Spotify 家庭']);
      await expect(overview).toContainText('¥15.00');
      await p.getByRole('radiogroup', { name: '智能视角' }).getByRole('radio', { name: '全部' }).click();
      await expect.poll(async () => (await names()).length).toBe(total);

      // 更多筛选：选「年付」后只剩车险，按钮带数量；已选标签点 × 只去掉这一条
      await p.getByRole('button', { name: '更多筛选' }).click();
      await p.getByRole('group', { name: '周期' }).getByRole('button', { name: '年付' }).click();
      if (mobile) await p.getByRole('dialog').getByRole('button', { name: '完成' }).click();
      else await p.keyboard.press('Escape');
      await expect(p).toHaveURL(/cycle=year/);
      await expect(p.getByRole('button', { name: '更多筛选，已选 1 个条件' })).toBeVisible();
      await expect.poll(names).toEqual(['车险']);
      await p.getByRole('button', { name: '去掉条件：年付' }).click();
      await expect(p).not.toHaveURL(/cycle=/);
      await expect.poll(async () => (await names()).length).toBe(total);

      // 四种视图：切到成本墙写进网址，刷新保持；不带 view 进来时用本机记住的视图
      const views = p.getByRole('radiogroup', { name: '视图' });
      await views.getByRole('radio', { name: '成本墙' }).click();
      await expect(p).toHaveURL(/view=bento/);
      await p.reload();
      await expect(views.getByRole('radio', { name: '成本墙' })).toBeChecked();
      await p.goto('/subscriptions');
      await expect(views.getByRole('radio', { name: '成本墙' })).toBeChecked();

      // 每种视图点订阅都打开同一个预览抽屉（网址带 sub），「查看完整详情」进详情页；返回后 Esc 关闭，焦点回到被点的链接
      const drawer = p.getByRole('dialog');
      for (const [view, name] of [['成本墙', '房租'], ['续费日历', 'Spotify 家庭'], ['付款来源', '车险'], ['精炼列表', '健身房月卡']] as const) {
        await views.getByRole('radio', { name: view }).click();
        if (view === '续费日历') {
          // Spotify 3 天后扣费：选它所在那天（可能跨到下个月）
          if (shift(3).slice(0, 7) !== today.slice(0, 7)) await p.getByRole('button', { name: '下个月' }).click();
          await main.locator(`button[aria-label^="${Number(shift(3).slice(5, 7))}月${Number(shift(3).slice(8, 10))}日"]`).click();
        }
        const link = main.getByRole('link', { name, exact: true });
        await link.click();
        await expect(drawer.getByRole('heading', { name, exact: true })).toBeVisible();
        await expect(p).toHaveURL(/[?&]sub=/);
        await expect(drawer).toHaveClass(/glass-pop/);
        await expect(drawer.getByText('近期期次', { exact: true })).toBeVisible();
        // 等滑入落定：手机贴底，桌面靠右（宽 420px、离右边 12px）
        if (mobile) await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.y + b.height); }).toBe(viewport.height);
        else await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.x + b.width); }).toBe(viewport.width - 12);
        await p.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
        await expect(p).not.toHaveURL(/sub=/);
        await expect(link).toBeFocused();
        // 再打开，进完整详情页；返回后抽屉仍对应同一订阅（网址里的 sub）
        await link.click();
        await drawer.getByRole('link', { name: '查看完整详情' }).click();
        await expect(p).toHaveURL(/\/subscriptions\/[^/?]+$/);
        await expect(p.getByRole('heading', { name, level: 1 })).toBeVisible();
        await p.goBack();
        await expect(drawer.getByRole('heading', { name, exact: true })).toBeVisible();
        await p.keyboard.press('Escape');
        await expect(drawer).toHaveCount(0);
      }

      // 刷新后抽屉仍对应同一订阅；点抽屉外的遮罩关闭，焦点回到被点的链接
      const gym = main.getByRole('link', { name: '健身房月卡', exact: true });
      await gym.click();
      await expect(drawer.getByRole('heading', { name: '健身房月卡', exact: true })).toBeVisible();
      await p.reload();
      await expect(drawer.getByRole('heading', { name: '健身房月卡', exact: true })).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await gym.click();
      await expect(drawer.getByRole('heading', { name: '健身房月卡', exact: true })).toBeVisible();
      if (mobile) await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.y + b.height); }).toBe(viewport.height);
      else await expect.poll(async () => { const b = (await drawer.boundingBox())!; return Math.round(b.x + b.width); }).toBe(viewport.width - 12);
      await p.mouse.click(20, mobile ? 40 : 450);
      await expect(drawer).toHaveCount(0);
      await expect(gym).toBeFocused();

      // 抽屉内标记已支付：同一位置换成「撤销」、焦点在上面，期次与列表同步；撤销后回到「已支付」
      await main.getByRole('link', { name: '健身房月卡', exact: true }).click();
      const mark = drawer.getByRole('button', { name: /^标记 健身房月卡 .+ 这一期已支付$/ });
      await mark.click();
      const undo = drawer.getByRole('button', { name: /^撤销 健身房月卡 .+ 这一期的已支付$/ });
      await expect(undo).toBeFocused();
      await expect(drawer.getByText('已记账', { exact: true })).toBeVisible();
      await expect(main.locator('button[aria-label^="标记 健身房月卡"]')).toHaveCount(0);
      await undo.click();
      await expect(mark).toBeVisible();
      await expect(main.locator('button[aria-label^="标记 健身房月卡"]')).toHaveCount(1);
      await drawer.getByRole('button', { name: '关闭' }).click();
      await expect(drawer).toHaveCount(0);

      if (i === 0) {
        // 表单三种图标来源：预设、上传图片、图片链接，保存后在列表里渲染
        const add = async (name: string, choose: (picker: Locator) => Promise<void>) => {
          await p.getByRole('button', { name: '添加订阅' }).first().click();
          const form = p.getByRole('dialog', { name: '添加订阅' });
          await form.getByLabel('名称').fill(name);
          await form.getByLabel('金额').fill('10');
          // 首次扣费在 40 天后：不进「7 天内扣费」，第二轮的视角断言不受影响
          await form.getByLabel('首次扣费日').fill(shift(40));
          await choose(form.locator('[data-sub-icon-picker]'));
          await form.getByRole('button', { name: '保存' }).click();
          await expect(form).toHaveCount(0);
        };
        await add('预设图标会员', async (picker) => {
          await picker.getByRole('radio', { name: 'Netflix' }).click();
          await expect(picker.getByRole('radio', { name: 'Netflix' })).toBeChecked();
        });
        await add('上传图标会员', async (picker) => {
          await picker.getByRole('radio', { name: '上传图片' }).click();
          await picker.locator('[data-icon-file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: receiptPng(96, 96) });
          await expect(picker.getByText('已上传的图片')).toBeVisible();
        });
        await add('链接图标会员', async (picker) => {
          await picker.getByRole('radio', { name: '图片链接' }).click();
          await picker.getByLabel('图片链接').fill(iconUrl);
        });
      }
      // 列表里：预设是矢量图标，上传与链接是图片（上传走本站接口，链接是填写的地址）
      await views.getByRole('radio', { name: '精炼列表' }).click();
      const row = (name: string) => main.getByRole('listitem').filter({ has: p.locator(`[data-sub-link]:text-is("${name}")`) });
      await expect(row('预设图标会员').locator('img')).toHaveCount(0);
      await expect(row('预设图标会员').locator('span[aria-hidden] > svg').first()).toBeVisible();
      await expect(row('上传图标会员').locator('img')).toHaveAttribute('src', /\/api\/subscription-icons\//);
      await expect(row('链接图标会员').locator('img')).toHaveAttribute('src', iconUrl);
      for (const name of ['上传图标会员', '链接图标会员']) {
        await expect.poll(() => row(name).locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
      }
      if (mobile) expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally {
      await ctx.close();
    }
  }
});
test('草稿箱：导入的支出与订阅自动记的那笔疑似重复，显示「用导入的这条替换」「两条都保留」「丢弃这条」；替换后草稿离开、那一期仍是已记账（桌面 1440 与手机 390）', async ({ page, browser }) => {
  await login(page);
  // 另开一个账号：草稿箱里只有这一条
  const user = { username: 'replacedup', password: 'replacedup password 123' };
  expect((await page.request.post('/api/admin/users', { data: { ...user, role: 'user' } })).ok()).toBe(true);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const p = await ctx.newPage();
    expect((await p.request.post('/api/auth/login', { data: user })).ok()).toBe(true);
    expect((await p.request.post('/api/me/onboarded')).ok()).toBe(true);
    const today = shanghaiToday();
    const md = (iso: string) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
    const acc = await (await p.request.post('/api/accounts', { data: { name: '招行信用卡', type: 'credit', currency: 'CNY' } })).json();
    const sub = await (await p.request.post('/api/subscriptions', { data: { name: 'iCloud', amount: 2100, currency: 'CNY', accountId: acc.data.id, startDate: today, cycle: { unit: 'month', every: 1 } } })).json();
    expect((await p.request.post('/api/pay-methods', { data: { platform: 'alipay', raw: '花呗', accountId: acc.data.id } })).ok()).toBe(true);
    const csv = iconv.encode([
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
      `${today} 09:00:00,数码电器,Apple,x,iCloud 存储,支出,21.00,花呗,交易成功,2026120922001400988\t,T88\t,,`,
    ].join('\r\n'), 'gb18030');
    expect((await p.request.post('/api/imports', { multipart: { file: { name: '支付宝交易明细-订阅.csv', mimeType: 'text/csv', buffer: csv } } })).ok()).toBe(true);

    await p.goto('/drafts');
    const card = p.locator('main').locator('div.grid').filter({ hasText: '疑似重复：先选' }).first();
    await expect(card.getByText(/订阅自动记账/)).toBeVisible();
    const replace = card.getByRole('button', { name: '用导入的这条替换' });
    const options = [replace, card.getByRole('button', { name: '两条都保留' }), card.getByRole('button', { name: '丢弃这条' })];
    const inside = async () => {
      const c = (await card.boundingBox())!;
      for (const b of options) {
        await expect(b).toBeVisible();
        const r = (await b.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(c.x - 0.5);
        expect(r.x + r.width).toBeLessThanOrEqual(c.x + c.width + 0.5);
        // 按钮文字一行放下，不折行
        expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
    };
    await inside();
    await p.setViewportSize({ width: 390, height: 844 });
    await inside();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // 未知商户先选分类，再替换：行内选的分类一并带上
    await pick(card.getByRole('combobox', { name: '分类' }), '数码');
    await replace.click();
    await expect(p.getByText('已用导入的这条替换订阅记的那笔，已入账：Apple −¥21.00，已新建商户「Apple」')).toBeVisible();
    await expect(p.getByText('疑似重复：先选')).toHaveCount(0);
    const txs = (await (await p.request.get('/api/transactions')).json()).items as { source: string }[];
    expect(txs.map((x) => x.source)).toEqual(['alipay']);

    await p.goto(`/subscriptions/${sub.data.id}`);
    const row = p.locator('li').filter({ has: p.getByText('应扣 ¥21.00') }).filter({ hasText: md(today) });
    await expect(row.getByText('已记账', { exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test('桌面顶部胶囊：向下滚动后收缩，页面名出现在品牌旁；向上滚回恢复', async ({ page }) => {
  await login(page);
  await page.goto('/transactions');
  await page.evaluate(() => document.body.style.setProperty('min-height', '3000px'));
  const nav = page.locator('header nav').first();
  const pageName = page.locator('header a[aria-label="账单订阅"] span').last();
  // 顶栏背后的渐隐遮罩：滚动后出现，把顶栏下方的内容淡化；回到顶部消失
  const scrim = page.locator('[data-scrim="top"]');
  await expect(pageName).toHaveText('交易');
  await expect(pageName).toHaveClass(/opacity-0/);
  await expect(scrim).toHaveCSS('opacity', '0');
  await page.mouse.wheel(0, 400);
  await expect(nav).toHaveClass(/glass/);
  await expect(pageName).toHaveClass(/opacity-100/);
  await expect(scrim).toHaveCSS('opacity', '1');
  await page.mouse.wheel(0, -2000);
  await expect(nav).not.toHaveClass(/glass/);
  await expect(pageName).toHaveClass(/opacity-0/);
  await expect(scrim).toHaveCSS('opacity', '0');
});

test('手机：底部标签栏中间的「＋」打开记一笔；标签栏下方有底衬，页面最底的内容能完整滚出标签栏', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const tabbar = page.locator('nav[aria-label="主导航"]').last();
  await expect(tabbar).toBeVisible();
  // 底衬从屏幕底边一直垫到标签栏上方，标签栏与底边之间的空隙不再透出正文
  const scrim = page.locator('[data-scrim="bottom"]');
  await expect(scrim).toBeVisible();
  const bar = (await tabbar.boundingBox())!;
  const under = (await scrim.boundingBox())!;
  expect(under.y + under.height).toBeGreaterThanOrEqual(844);
  expect(under.y).toBeLessThan(bar.y);
  await page.goto('/import');
  await expect(page.getByRole('heading', { name: '怎么导出账单' })).toBeVisible();
  // 「导入记录」异步加载后页面会变长：每次检查前都重新滚到底
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const content = (await page.locator('main > div').boundingBox())!;
    const barNow = (await tabbar.boundingBox())!;
    return content.y + content.height <= barNow.y;
  }).toBe(true);
  await tabbar.getByRole('button', { name: '记一笔' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: '记一笔' })).toBeVisible();
});

test('统计：从顶部胶囊进入，「统计」高亮；点某月展开明细，切到表格；点分类打开交易页并带上该月与分类筛选', async ({ page }) => {
  await login(page);
  // 总览「本月」卡片的入口
  await page.getByRole('link', { name: '查看统计' }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await page.goto('/');
  const nav = page.locator('header nav').first();
  await expect(nav.getByRole('link')).toHaveCount(5);
  await nav.getByRole('link', { name: '统计' }).click();
  await expect(nav.getByRole('link', { name: '统计' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('img', { name: /每月收入与支出柱状图/ })).toBeVisible();
  await expect(page.getByText('支出', { exact: true }).first()).toBeVisible();
  // 未选中月份的柱子降透明度，横坐标文字不跟着变淡（否则浅色只有约 2.1:1）
  // 页面切换有淡入，轮询到稳定
  const tick = page.getByRole('img', { name: /每月收入与支出柱状图/ }).locator('text').filter({ hasText: /^1月$/ });
  await expect.poll(() => tick.evaluate((el) => {
    let o = 1;
    for (let n: Element | null = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return o;
  })).toBe(1);

  // 盒马（买菜，属餐饮）记在 2026-12-05（导入的账单写死了日期）：先切到 2026 自然年，不依赖「近 12 个月」覆盖到它；再选中 12 月，明细里出现「餐饮」
  await page.getByRole('radiogroup', { name: '时间范围' }).getByRole('radio', { name: '2026 年' }).click();
  await expect(page).toHaveURL(/range=2026/);
  await page.getByRole('button', { name: /^2026 年 12 月：/ }).click();
  const detail = page.locator('[data-month-detail]');
  await expect(detail.getByRole('heading', { name: /2026 年 12 月/ })).toBeVisible();
  await expect(detail).not.toContainText('余额调整');

  await page.getByRole('radio', { name: '表格' }).click();
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveText(['月份', '支出', '其中订阅', '退款冲减', '收入', '结余']);
  await expect(table.getByRole('row')).toHaveCount(13);
  await expect(page).toHaveURL(/view=table/);

  await detail.getByRole('link', { name: /餐饮/ }).click();
  await expect(page).toHaveURL(/\/transactions\?.*from=2026-12-01.*to=2026-12-31.*categoryId=/);
  await expect(page.getByRole('button', { name: /盒马/ })).toBeVisible();
});

test('手机：底部标签栏仍是 4 项加「＋」；头像菜单里有「统计」，进入后无横向滚动，横坐标是数字', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const tabbar = page.locator('nav[aria-label="主导航"]').last();
  await expect(tabbar.getByRole('link')).toHaveCount(4);
  await expect(tabbar.getByRole('link', { name: '统计' })).toHaveCount(0);
  await page.getByRole('button', { name: '账号菜单' }).last().click();
  await page.getByRole('menuitem', { name: '统计' }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page.getByRole('img', { name: /每月收入与支出柱状图/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /每月收入与支出柱状图/ }).getByText('12', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // 月度明细的最后一项能滚出标签栏
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const detail = (await page.locator('[data-month-detail]').boundingBox())!;
    const bar = (await tabbar.boundingBox())!;
    return detail.y + detail.height <= bar.y;
  }).toBe(true);
});

test('统计：分类占比选时段、切收支、展开大类，用键盘进整个大类、点子类打开交易页，都带上时段与分类筛选', async ({ page }) => {
  await login(page);
  // 按今天（服务端与浏览器都按上海时区）造数据，不写死年月
  const today = shanghaiToday();
  const [y, m] = today.split('-').map(Number);
  const ym = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}`;
  const thisMonth = ym(y, m);
  const lastMonth = m === 1 ? ym(y - 1, 12) : ym(y, m - 1);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const accounts = (await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[];
  const cash = accounts.find((a) => a.currency === 'CNY')!;
  const cats = (await (await page.request.get('/api/categories')).json()).items as { id: string; name: string }[];
  const cat = (name: string) => cats.find((c) => c.name === name)!.id;
  const add = async (kind: string, amount: number, date: string, merchantName: string, categoryId: string) =>
    expect((await page.request.post('/api/transactions', { data: { kind, amount, accountId: cash.id, date, merchantName, categoryId } })).ok()).toBe(true);
  await add('expense', 5000, today, '占比咖啡', cat('咖啡茶饮'));
  await add('expense', 3000, `${lastMonth}-01`, '占比正餐', cat('正餐'));
  await add('income', 10000, today, '占比工资', cat('工资'));

  await page.goto('/reports');
  const share = page.locator('[data-category-share]');
  await expect(share.getByRole('heading', { name: '分类占比' })).toBeVisible();
  await expect(share.getByText('退款已冲减到原支出所在的分类。')).toBeVisible();

  // 上月：展开「餐饮」看到正餐
  await share.getByRole('radio', { name: '上月' }).click();
  await expect(page).toHaveURL(/period=last/);
  await share.getByRole('button', { name: /^餐饮/ }).click();
  await expect(share.getByRole('link', { name: /正餐/ })).toBeVisible();

  // 收入
  await share.getByRole('radio', { name: '收入' }).click();
  await share.getByRole('radio', { name: '本月' }).click();
  await expect(page).toHaveURL(/kind=income/);
  await share.getByRole('button', { name: /^收入/ }).click();
  await expect(share.getByRole('link', { name: /工资/ })).toBeVisible();
  await expect(share.getByText('只算收入，不含退款。')).toBeVisible();

  // 自选：开始晚于结束时提示，不请求
  await share.getByRole('radio', { name: '自选' }).click();
  await share.getByLabel('开始日期').fill(`${thisMonth}-${String(lastDay).padStart(2, '0')}`);
  await share.getByLabel('结束日期').fill(`${thisMonth}-01`);
  if (lastDay > 1) await expect(share.getByText('开始日期不能晚于结束日期')).toBeVisible();

  // 本月支出：展开「餐饮」，点「咖啡茶饮」跳到交易页，带上本月起止与分类
  await share.getByRole('radio', { name: '本月' }).click();
  await share.getByRole('radio', { name: '支出' }).click();
  await share.getByRole('button', { name: /^餐饮/ }).click();
  // 整个大类的入口在展开后的末尾，用键盘进入
  await share.getByRole('link', { name: '查看「餐饮」全部交易' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/transactions\\?.*from=${thisMonth}-01.*to=${thisMonth}-${lastDay}.*categoryId=${cat('餐饮')}`));
  await expect(page.getByRole('button', { name: /占比咖啡/ })).toBeVisible();
  await page.goBack();
  await share.getByRole('button', { name: /^餐饮/ }).click();
  await share.getByRole('link', { name: /咖啡茶饮/ }).click();
  await expect(page).toHaveURL(new RegExp(`/transactions\\?.*from=${thisMonth}-01.*to=${thisMonth}-${lastDay}.*categoryId=${cat('咖啡茶饮')}`));
  await expect(page.getByRole('button', { name: /占比咖啡/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /占比正餐/ })).toHaveCount(0);
});

test('统计：订阅成本按月均 / 年均排序，勾选排除后合计重算，点订阅进入详情', async ({ page }) => {
  await login(page);
  // 首次扣费日按今天往前推，不写死年月
  const today = shanghaiToday();
  const accounts = (await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[];
  const cash = accounts.find((a) => a.currency === 'CNY')!;
  const addSub = async (name: string, amount: number, unit: string) =>
    expect((await page.request.post('/api/subscriptions', { data: { name, amount, currency: 'CNY', accountId: cash.id, startDate: today, cycle: { unit, every: 1 } } })).ok()).toBe(true);
  await addSub('成本房租', 350000, 'month');
  await addSub('成本年付会员', 14900, 'year');

  await page.goto('/reports');
  const cost = page.locator('[data-subscription-cost]');
  await expect(cost.getByRole('heading', { name: '订阅成本' })).toBeVisible();
  // 前面的用例里退订的 iCloud 不计入
  // 金额只在合计区断言：行里也显示同样格式的金额，在整张卡片里找会误中某一行
  const total = cost.locator('[data-cost-total]');
  await expect(total).toHaveText('2 个计入的订阅，每月合计¥3,512.42');
  await expect(cost.locator('[data-cost-row]').first()).toContainText('成本房租');
  await expect(cost.locator('[data-cost-row]').first()).toContainText('年 ¥42,000.00');

  await cost.getByRole('radio', { name: '年均' }).click();
  await expect(page).toHaveURL(/cost=yearly/);
  await expect(total).toHaveText('2 个计入的订阅，每年合计¥42,149.00');
  await expect(cost.locator('[data-cost-row]').first()).toContainText('月 ¥3,500.00');

  // 临时排除房租：合计只剩年付会员；全部计入后恢复
  await cost.getByRole('checkbox', { name: '计入合计：成本房租' }).uncheck();
  await expect(total).toHaveText('1 个计入的订阅，每年合计¥149.00');
  await expect(cost.getByText('已排除 1 个')).toBeVisible();
  await cost.getByRole('button', { name: '全部计入' }).click();
  await expect(total).toHaveText('2 个计入的订阅，每年合计¥42,149.00');
  await expect(cost.getByRole('checkbox', { name: '计入合计：成本房租' })).toBeChecked();

  await cost.getByRole('link', { name: /成本年付会员/ }).click();
  await expect(page).toHaveURL(/\/subscriptions\/[\w-]+$/);
  await expect(page.getByRole('heading', { name: '成本年付会员' })).toBeVisible();
});

test('统计：按来源筛选，勾两个来源后分类占比只含它们、写进地址，点分类打开的交易页带上来源；所选来源没有交易时显示空状态，订阅成本照常显示', async ({ page }) => {
  await login(page);
  const acc = async (name: string, type: string) => (await (await page.request.post('/api/accounts', { data: { name, type, currency: 'CNY' } })).json()).data.id as string;
  const [a, b, c, none] = [await acc('统计来源甲', 'credit'), await acc('统计来源乙', 'platform'), await acc('统计来源丙', 'cash'), await acc('统计来源丁', 'debit')];
  const cats = (await (await page.request.get('/api/categories')).json()).items as { id: string; name: string }[];
  const cat = (name: string) => cats.find((x) => x.name === name)!.id;
  const today = shanghaiToday();
  for (const [accountId, amount, merchantName, categoryId] of [[a, 1234, '来源甲店', cat('咖啡茶饮')], [b, 2000, '来源乙店', cat('正餐')], [c, 999, '来源丙店', cat('正餐')]] as const)
    expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount, accountId, merchantName, date: today, categoryId } })).ok()).toBe(true);

  await page.goto('/reports');
  const share = page.locator('[data-category-share]');
  await expect(share.getByRole('heading', { name: '分类占比' })).toBeVisible();
  await page.getByRole('button', { name: '来源：全部来源' }).click();
  const list = page.getByRole('group', { name: '来源' });
  await list.getByRole('checkbox', { name: /统计来源甲/ }).click();
  await list.getByRole('checkbox', { name: /统计来源乙/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '来源：已选 2 个' })).toBeVisible();
  expect(new URL(page.url()).searchParams.getAll('accountId').sort()).toEqual([a, b].sort());
  // 今年的支出只剩这两个来源的 ¥12.34 + ¥20.00
  await expect(share.getByText(/^合计/)).toContainText('¥32.34');

  // 刷新后来源选择仍在
  await page.reload();
  await expect(page.getByRole('button', { name: '来源：已选 2 个' })).toBeVisible();
  await share.getByRole('button', { name: /^餐饮/ }).click();
  await share.getByRole('link', { name: '查看「餐饮」全部交易' }).click();
  await expect(page).toHaveURL(/\/transactions\?/);
  expect(new URL(page.url()).searchParams.getAll('accountId').sort()).toEqual([a, b].sort());
  await expect(page.getByRole('button', { name: '去掉条件：来源：2 个' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^来源甲店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^来源乙店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^来源丙店/ })).toHaveCount(0);

  // 只选一个没有交易的来源：月度收支换成空状态，分类占比显示它自己的空状态，订阅成本照常；「清空来源」回到全部
  await page.goto(`/reports?accountId=${none}`);
  await expect(page.getByText('所选来源在这段时间没有交易')).toBeVisible();
  await expect(page.getByRole('button', { name: '来源：统计来源丁' })).toBeVisible();
  // 空状态时页头的时间范围照常在
  await expect(page.getByRole('radiogroup', { name: '时间范围' })).toBeVisible();
  await expect(page.locator('[data-subscription-cost]').getByRole('heading', { name: '订阅成本' })).toBeVisible();
  await expect(share.getByText('这段时间没有支出')).toBeVisible();
  await page.getByRole('button', { name: '清空来源' }).click();
  await expect(page.getByRole('button', { name: '来源：全部来源' })).toBeVisible();
  await expect(share.getByRole('heading', { name: '分类占比' })).toBeVisible();
  expect(new URL(page.url()).searchParams.getAll('accountId')).toEqual([]);
});

test('统计：所选来源只在今年有交易，月度范围切到去年时只有月度收支显示空状态，分类占比照常显示今年的数据', async ({ page }) => {
  await login(page);
  const acc = async (name: string) => (await (await page.request.post('/api/accounts', { data: { name, type: 'debit', currency: 'CNY' } })).json()).data.id as string;
  const [thisOnly, other] = [await acc('只今年来源'), await acc('去年来源')];
  const today = shanghaiToday();
  const lastYear = Number(today.slice(0, 4)) - 1;
  // 另一个来源在去年有一笔，账本的可选年份里才有去年
  for (const [accountId, amount, merchantName, date] of [[thisOnly, 4321, '只今年店', today], [other, 500, '去年店', `${lastYear}-06-15`]] as const)
    expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount, accountId, merchantName, date } })).ok()).toBe(true);

  await page.goto(`/reports?accountId=${thisOnly}`);
  const share = page.locator('[data-category-share]');
  await expect(share.getByText(/^合计/)).toContainText('¥43.21');
  await page.getByRole('radiogroup', { name: '时间范围' }).getByRole('radio', { name: `${lastYear} 年` }).click();
  await expect(page).toHaveURL(new RegExp(`range=${lastYear}`));
  await expect(page.getByText('所选来源在这段时间没有交易')).toBeVisible();
  // 页头的来源筛选与时间范围都还在
  await expect(page.getByRole('button', { name: '来源：只今年来源' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '时间范围' })).toBeVisible();
  // 分类占比按自己的时间段（默认今年）取数，仍显示今年的数据
  await expect(share.getByRole('heading', { name: '分类占比' })).toBeVisible();
  await expect(share.getByRole('radiogroup', { name: '时间段' })).toBeVisible();
  await expect(share.getByText(/^合计/)).toContainText('¥43.21');
  await expect(page.locator('[data-subscription-cost]').getByRole('heading', { name: '订阅成本' })).toBeVisible();
});

test('统计：图表出现时柱子从零线长出；切换月份时排行条形从旧长度过渡、金额滚动，最后按新数据换位且互不重叠；减少动效时直接是最终状态', async ({ page }) => {
  await login(page);
  // 数据写死在 2024 年，与其他用例按今天造的数据隔开；进页面时就切到 2024 自然年
  const accounts = (await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[];
  const cash = accounts.find((a) => a.currency === 'CNY')!;
  const cats = (await (await page.request.get('/api/categories')).json()).items as { id: string; name: string }[];
  const cat = (name: string) => cats.find((c) => c.name === name)!.id;
  const add = async (kind: string, amount: number, date: string, merchantName: string, category: string) =>
    expect((await page.request.post('/api/transactions', { data: { kind, amount, accountId: cash.id, date, merchantName, categoryId: cat(category) } })).ok()).toBe(true);
  // 11 月：餐饮 ¥300 > 交通 ¥100；12 月：交通 ¥500 > 餐饮 ¥200 > 购物 ¥50（手动记账不能记退款，负值柱的方向由单元测试 growFrom 与零线上的 transform-origin 保证）
  await add('expense', 30000, '2024-11-10', '换位正餐', '正餐');
  await add('expense', 10000, '2024-11-11', '换位打车', '打车');
  await add('expense', 50000, '2024-12-10', '换位打车二', '打车');
  await add('expense', 20000, '2024-12-11', '换位正餐二', '正餐');
  await add('expense', 5000, '2024-12-12', '换位网购', '网购');

  const rows = page.locator('[data-month-detail] [data-rank-row]');
  const identity = (t: string) => t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)';
  // 在页面里点下去，等到新状态渲染出来再过两帧，读出动效进行中的样子
  const midFlight = (click: string, ready: string) => page.evaluate(async ([click, ready]) => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    (document.querySelector(click) as HTMLElement).click();
    for (let i = 0; i < 60 && !document.querySelector(ready); i++) await frame();
    await frame();
    await frame();
    const box = (sel: string) => { const b = document.querySelector(sel)!.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
    const bars = [...document.querySelectorAll('[data-month-detail] [data-rank-bar]')].map((el) => getComputedStyle(el).transform);
    const lis = [...document.querySelectorAll('[data-month-detail] [data-rank-row]')].map((el) => getComputedStyle(el.parentElement!).transform);
    // 只读屏幕上滚动的那份金额（读屏专用的最终值另放在 sr-only 里）
    const amounts = [...document.querySelectorAll('[data-month-detail] [data-rank-row] span[aria-hidden="true"]')].map((el) => el.textContent);
    const pos = document.querySelector('[data-bar="2024-11-expense"]') ? box('[data-bar="2024-11-expense"]') : null;
    return { bars, lis, amounts, pos };
  }, [click, ready] as const);

  // 先在表格视图，再切回图表：柱子出现时从零线长出
  await page.goto('/reports?range=2024&month=2024-11&view=table');
  await expect(rows).toHaveText([/^餐饮.*¥300\.00$/, /^交通.*¥100\.00$/]);
  const grow = await midFlight('[role="radiogroup"][aria-label="显示方式"] [role="radio"]:first-child', '[data-bar="2024-11-expense"]');
  expect(grow.pos).not.toBeNull();
  const settle = () => page.evaluate(() => {
    const r = document.querySelector('[data-bar="2024-11-expense"]')!.getBoundingClientRect();
    return { bottom: r.bottom, height: r.height };
  });
  await expect.poll(async () => (await settle()).height).toBeGreaterThan(grow.pos!.height + 1);
  // 长出途中底边一直贴着零线
  expect(Math.abs(grow.pos!.bottom - (await settle()).bottom)).toBeLessThanOrEqual(1);

  // 切到 12 月：条形与金额从旧值过渡，行换位（月度明细和月度柱是两份数据，先等柱子出来再在页面里点）
  await expect(page.locator('button[aria-label^="2024 年 12 月："]')).toBeVisible();
  const mid = await midFlight('button[aria-label^="2024 年 12 月："]', '[data-month-detail] [data-rank-row="' + cat('购物') + '"]');
  expect(mid.bars.some((t) => !identity(t))).toBe(true);
  expect(mid.lis.some((t) => !identity(t))).toBe(true);
  expect(mid.amounts).not.toEqual(['¥500.00', '¥200.00', '¥50.00']);
  await expect(rows).toHaveText([/^交通.*¥500\.00$/, /^餐饮.*¥200\.00$/, /^购物.*¥50\.00$/]);
  // 动效结束：条长按新数据等比（交通占满，餐饮 40%，购物 10%），各行自上而下排列、互不重叠
  await expect.poll(() => page.evaluate(() => {
    const rs = [...document.querySelectorAll('[data-month-detail] [data-rank-row]')];
    const ws = rs.map((r) => r.querySelector('[data-rank-bar]')!.getBoundingClientRect().width);
    const boxes = rs.map((r) => r.getBoundingClientRect());
    const ordered = boxes.every((b, i) => i === 0 || b.top >= boxes[i - 1].bottom - 0.5);
    return { ratios: ws.map((w) => Math.round((w / ws[0]) * 100)), ordered };
  })).toEqual({ ratios: [100, 40, 10], ordered: true });

  // 切换来源：新数据回来前保留旧图表（不换骨架、不重新挂载），条形从旧长度过渡，不从 0 重新长出
  const other = (await (await page.request.post('/api/accounts', { data: { name: '换位来源乙', type: 'debit', currency: 'CNY' } })).json()).data.id as string;
  for (const [amount, category] of [[8000, '正餐'], [2000, '打车']] as const)
    expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount, accountId: other, date: '2024-12-20', merchantName: '换位乙店', categoryId: cat(category) } })).ok()).toBe(true);
  await page.goto('/reports?range=2024&month=2024-12');
  await expect(rows).toHaveText([/^交通.*¥520\.00$/, /^餐饮.*¥280\.00$/, /^购物.*¥50\.00$/]);
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  // 逐帧记下目标元素是不是同一个节点、横向 / 纵向缩放是多少（不存在时记 null）
  const record = (sel: string) => page.evaluate((sel) => {
    const w = window as unknown as { rec: ({ same: boolean; sx: number; sy: number } | null)[] };
    w.rec = [];
    const first = document.querySelector(sel);
    const tick = () => {
      const el = document.querySelector(sel);
      const t = el && getComputedStyle(el).transform;
      const m = t && t !== 'none' ? new DOMMatrix(t) : new DOMMatrix();
      w.rec.push(el ? { same: el === first, sx: m.a, sy: m.d } : null);
      if (w.rec.length < 120) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, sel);
  const recorded = async () => {
    await expect.poll(() => page.evaluate(() => (window as unknown as { rec: unknown[] }).rec.length)).toBe(120);
    return page.evaluate(() => (window as unknown as { rec: ({ same: boolean; sx: number; sy: number } | null)[] }).rec);
  };
  await page.getByRole('button', { name: '来源：全部来源' }).click();
  const sourceList = page.getByRole('group', { name: '来源' });
  const taxiBar = `[data-month-detail] [data-rank-bar="${cat('交通')}"]`;
  await record(taxiBar);
  await sourceList.getByRole('checkbox', { name: /换位来源乙/ }).click();
  await expect(rows).toHaveText([/^餐饮.*¥80\.00$/, /^交通.*¥20\.00$/]);
  const taxi = await recorded();
  // 交通从占满变成 25%：始终是同一个节点，从约 4 倍缩回 1，中途不出现接近 0 的帧
  expect(taxi.every((f) => f?.same)).toBe(true);
  expect(Math.max(...taxi.map((f) => f!.sx))).toBeGreaterThan(1.5);
  expect(Math.min(...taxi.map((f) => f!.sx))).toBeGreaterThan(0.9);
  // 11 月在乙来源下没有支出，柱子消失；去掉来源后重新出现，要从 0 长出
  await expect(page.locator('[data-bar="2024-11-expense"]')).toHaveCount(0);
  await record('[data-bar="2024-11-expense"]');
  await sourceList.getByRole('checkbox', { name: /换位来源乙/ }).click();
  await expect(page.locator('[data-bar="2024-11-expense"]')).toHaveCount(1);
  const nov = (await recorded()).filter((f) => f != null);
  expect(Math.min(...nov.map((f) => f.sy))).toBeLessThan(0.5);
  await page.keyboard.press('Escape');

  // 减少动效：切换后立刻就是最终状态
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/reports?range=2024&month=2024-11');
  await expect(rows).toHaveText([/^餐饮.*¥300\.00$/, /^交通.*¥100\.00$/]);
  // 月度明细和月度柱是两份数据，先等柱子出来再在页面里点
  await expect(page.locator('button[aria-label^="2024 年 12 月："]')).toBeVisible();
  const still = await midFlight('button[aria-label^="2024 年 12 月："]', '[data-month-detail] [data-rank-row="' + cat('购物') + '"]');
  expect(still.bars.every(identity)).toBe(true);
  expect(still.lis.every(identity)).toBe(true);
  expect(still.amounts).toEqual(['¥520.00', '¥280.00', '¥50.00']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

test('分类与商户：头像菜单进入，标签写进地址刷新不丢；新建、改名、调整顺序（记一笔下拉跟着变）、迁移并删除在用分类、直接删除没用的分类', async ({ page }) => {
  await login(page);
  await page.goto('/settings?section=catalog');
  await expect(page.getByRole('link', { name: '打开' })).toHaveAttribute('href', '/catalog?tab=categories');
  await page.getByRole('button', { name: '账号菜单' }).first().click();
  await page.getByRole('menuitem', { name: '分类与商户' }).click();
  await expect(page).toHaveURL(/\/catalog$/);
  await expect(page.getByRole('heading', { name: '分类与商户', level: 1 })).toBeVisible();
  const tabs = page.getByRole('radiogroup', { name: '管理内容' });
  await tabs.getByRole('radio', { name: '商户' }).click();
  await expect(page).toHaveURL(/tab=merchants/);
  await page.reload();
  await expect(tabs.getByRole('radio', { name: '商户' })).toHaveAttribute('aria-checked', 'true');
  await tabs.getByRole('radio', { name: '分类' }).click();
  await expect(page).toHaveURL(/tab=categories/);

  const tree = page.locator('[data-category-tree]');
  const topOrder = () => tree.locator(':scope > li[data-category]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.category));
  const row = (name: string) => page.locator(`[data-category="${name}"]`).locator('[data-cat-row]').first();
  const menuOf = async (name: string, item: string) => {
    await page.getByRole('button', { name: `「${name}」的更多操作` }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  // 新建大类与子分类
  await page.getByRole('button', { name: '新建大类' }).click();
  await page.getByLabel('分类名称').fill('宠物');
  await page.getByRole('button', { name: '保存' }).click();
  await expect.poll(topOrder).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '保险', '宠物']);
  await row('宠物').getByRole('button', { name: '子分类' }).click();
  await page.getByLabel('分类名称').fill('猫粮');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('[data-category="猫粮"]')).toBeVisible();
  // 改名
  await menuOf('猫粮', '改名');
  await page.getByLabel('分类名称').fill('猫粮罐头');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('[data-category="猫粮罐头"]')).toContainText('0 笔');
  // 调整顺序：上移后刷新仍在，记一笔的分类下拉按新顺序
  await menuOf('宠物', '上移');
  await expect.poll(topOrder).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '宠物', '保险']);
  await page.reload();
  await expect.poll(topOrder).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '宠物', '保险']);
  await page.getByRole('button', { name: '记一笔' }).first().click();
  await page.getByRole('dialog').getByLabel('分类').click();
  await expect.poll(async () => (await page.getByRole('listbox').locator('[data-slot=select-group-label]').allTextContents()).slice(0, 7)).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '宠物', '保险']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // 在用的分类：要求选目标，迁移后删除
  const cats = (await (await page.request.get('/api/categories')).json()).items as { id: string; name: string }[];
  const acc = ((await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[]).find((a) => a.currency === 'CNY')!;
  const food = cats.find((c) => c.name === '猫粮罐头')!.id;
  const pet = cats.find((c) => c.name === '宠物')!.id;
  const tx = (await (await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 4500, accountId: acc.id, merchantName: '宠物店', categoryId: food } })).json()).data;
  await page.reload();
  await expect(page.locator('[data-category="猫粮罐头"]')).toContainText('1 笔');
  await menuOf('猫粮罐头', '删除…');
  const dialog = page.locator('[data-migrate-dialog]');
  await expect(dialog.getByText('这个分类还在使用：1 笔交易、0 个订阅、0 条规则')).toBeVisible();
  const confirm = dialog.getByRole('button', { name: '迁移并删除' });
  await expect(confirm).toBeDisabled();
  await pick(dialog.getByLabel('迁到'), '宠物');
  await confirm.click();
  await expect(page.getByText('已删除「猫粮罐头」，它的交易、订阅和规则已迁到「宠物」')).toBeVisible();
  await expect(page.locator('[data-category="猫粮罐头"]')).toHaveCount(0);
  expect((await (await page.request.get(`/api/transactions/${tx.id}`)).json()).categoryId).toBe(pet);
  await expect(page.locator('[data-category="宠物"]')).toContainText(/0 个子分类 ·\s*1 笔/);

  // 没人用的分类：二次确认后直接删除
  await page.getByRole('button', { name: '新建大类' }).click();
  await page.getByLabel('分类名称').fill('临时');
  await page.getByRole('button', { name: '保存' }).click();
  await menuOf('临时', '删除…');
  await expect(page.getByRole('alertdialog')).toContainText('以它为默认分类的商户会清空默认分类，待确认草稿里选的这个分类会置空');
  await page.getByRole('alertdialog').getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('已删除「临时」')).toBeVisible();
  await expect.poll(topOrder).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '宠物', '保险']);

  // 收入大类调整顺序后，交易页的分类筛选仍是支出在前、收入在后
  await page.getByRole('radiogroup', { name: '收支' }).getByRole('radio', { name: '收入分类' }).click();
  await expect(page).toHaveURL(/kind=income/);
  await page.getByRole('button', { name: '新建大类' }).click();
  await page.getByLabel('分类名称').fill('投资收益');
  await page.getByRole('button', { name: '保存' }).click();
  await expect.poll(topOrder).toEqual(['收入', '投资收益']);
  await menuOf('投资收益', '上移');
  await expect.poll(topOrder).toEqual(['投资收益', '收入']);
  await page.goto('/transactions');
  await page.getByRole('button', { name: '筛选' }).click();
  await page.locator('#f-cat').click();
  await expect.poll(() => page.getByRole('listbox').locator('[data-slot=select-group-label]').allTextContents()).toEqual(['餐饮', '交通', '购物', '居住', '数字订阅', '宠物', '保险', '投资收益', '收入']);
  await page.keyboard.press('Escape');
});

test('分类与商户：商户标签搜索与空状态、增删别名（之后记账按别名认出）、改名（重名提示合并）、有交易不能删、删除没有交易的商户', async ({ page }) => {
  await login(page);
  const today = (await (await page.request.get('/api/me')).json()).today as string;
  const acc = ((await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[]).find((a) => a.currency === 'CNY')!;
  const spend = async (merchantName: string) => (await (await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 1800, accountId: acc.id, date: today, merchantName } })).json()).data as { id: string; version: number; merchantName: string };
  await spend('猫咖小馆');
  // 记一笔会自动建商户；删掉交易后留下一个没有交易的商户
  const temp = await spend('临时小摊');
  expect((await page.request.delete(`/api/transactions/${temp.id}?version=${temp.version}`)).ok()).toBe(true);

  await page.goto('/catalog?tab=merchants');
  const search = page.getByRole('searchbox', { name: '搜商户名或别名' });
  const row = (name: string) => page.locator(`[data-merchant="${name}"]`);
  const menuOf = async (name: string, item: string) => {
    await page.getByRole('button', { name: `「${name}」的更多操作` }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  // 搜索无结果：空状态，清除后列表回来
  await search.fill('没有这个商户');
  await expect(page.getByText('没有找到「没有这个商户」')).toBeVisible();
  await page.getByRole('button', { name: '清除搜索' }).click();
  await expect(search).toHaveValue('');
  await expect(row('猫咖小馆')).toBeVisible();
  await search.fill('猫咖');
  await expect(page.locator('[data-merchant]')).toHaveCount(1);
  await expect(row('猫咖小馆')).toContainText('1 笔 · 最近');

  // 加别名：按别名能搜到，之后记账写别名也认到这个商户
  await row('猫咖小馆').getByRole('button', { name: '别名', exact: true }).click();
  await row('猫咖小馆').getByRole('textbox', { name: '别名' }).fill('Cat Cafe');
  await row('猫咖小馆').getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已给「猫咖小馆」加上别名「Cat Cafe」')).toBeVisible();
  await search.fill('cat cafe');
  await expect(row('猫咖小馆')).toContainText('Cat Cafe');
  expect((await spend('CAT CAFE 分店')).merchantName).toBe('猫咖小馆');
  // 搜索词写在地址里，刷新后仍在
  await page.reload();
  await expect(search).toHaveValue('cat cafe');
  await expect(row('猫咖小馆')).toContainText('2 笔');
  // 删别名
  await row('猫咖小馆').getByRole('button', { name: '删除别名「Cat Cafe」' }).click();
  await expect(page.getByText('已删除「猫咖小馆」的别名「Cat Cafe」')).toBeVisible();
  await expect(page.getByText('没有找到「cat cafe」')).toBeVisible();

  // 改名：交易的商户名同步；改成已有商户名被拒绝并提示合并
  await search.fill('');
  await menuOf('猫咖小馆', '改名');
  await page.getByRole('textbox', { name: '商户名称' }).fill('宠物店');
  await page.getByRole('button', { name: '保存' }).click();
  // 拒绝原因显示在输入框下方
  await expect(row('猫咖小馆').getByRole('alert')).toHaveText('已经有叫「宠物店」的商户；如果是同一个商户，请勾选两者用合并');
  await expect(page.getByRole('textbox', { name: '商户名称' })).toHaveAttribute('aria-invalid', 'true');
  // 带字段的拒绝只显示在字段旁，不另弹轻提示
  expect(await page.locator('div.fixed[aria-live="polite"]').getByText('已经有叫「宠物店」的商户；如果是同一个商户，请勾选两者用合并').count()).toBe(0);
  await page.getByRole('textbox', { name: '商户名称' }).fill('猫咖');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(row('猫咖')).toBeVisible();
  const names = ((await (await page.request.get('/api/transactions')).json()).items as { merchantName: string }[]).map((x) => x.merchantName);
  expect(names.filter((n) => n === '猫咖')).toHaveLength(2);
  expect(names).not.toContain('猫咖小馆');

  // 有交易的不能删，提示先合并
  await menuOf('猫咖', '删除…');
  await expect(page.getByText('「猫咖」还有 2 笔交易，不能删除；如果和别的商户是同一个，请勾选后合并')).toBeVisible();
  await expect(row('猫咖')).toBeVisible();
  // 没有交易的：二次确认后删除
  await search.fill('临时小摊');
  await expect(row('临时小摊')).toContainText('还没有交易');
  await menuOf('临时小摊', '删除…');
  await expect(page.getByRole('alertdialog')).toContainText('删除后它的别名和「商户 → 分类」规则一起删除');
  await page.getByRole('alertdialog').getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('已删除商户「临时小摊」及它的别名和规则')).toBeVisible();
  await expect(page.getByText('没有找到「临时小摊」')).toBeVisible();
});

test('分类与商户：勾选两个商户合并（选保留、看预览），旧名字以后认到保留商户；在「最近合并」里撤销后恢复原样', async ({ page }) => {
  await login(page);
  const today = (await (await page.request.get('/api/me')).json()).today as string;
  const acc = ((await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[]).find((a) => a.currency === 'CNY')!;
  const spend = async (merchantName: string) => (await (await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 1500, accountId: acc.id, date: today, merchantName } })).json()).data as { merchantName: string };
  await spend('饿了么');
  await spend('拉扎斯');
  await spend('拉扎斯');

  await page.goto('/catalog?tab=merchants');
  const row = (name: string) => page.locator(`[data-merchant="${name}"]`);
  const mergeBtn = page.getByRole('button', { name: /^合并/ });
  await expect(mergeBtn).toBeDisabled();
  await page.getByRole('checkbox', { name: '选择「拉扎斯」' }).check();
  await page.getByRole('checkbox', { name: '选择「饿了么」' }).check();
  await expect(page.getByRole('button', { name: '合并 2 个商户' })).toBeEnabled();
  await page.getByRole('button', { name: '合并 2 个商户' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '合并 2 个商户' })).toBeVisible();
  // 默认保留先勾选的；改选「饿了么」后预览跟着变
  await expect(dialog.getByRole('radio', { name: /拉扎斯/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /饿了么/ }).check();
  await expect(dialog).toContainText('2 笔交易改为「饿了么」');
  await expect(dialog).toContainText('别名并入：拉扎斯');
  await dialog.getByRole('button', { name: '合并', exact: true }).click();
  await expect(page.getByText('已合并到「饿了么」，2 笔交易已迁过去；可以在「最近合并」里撤销')).toBeVisible();
  await expect(row('拉扎斯')).toHaveCount(0);
  await expect(row('饿了么')).toContainText('3 笔');
  await expect(row('饿了么')).toContainText('拉扎斯');
  const history = page.locator('[data-merge-history]');
  await expect(history).toContainText('「拉扎斯」并入「饿了么」');
  await expect(history).toContainText('迁移 2 笔交易、1 个别名');
  // 以后记账、导入写旧名字认到保留商户
  expect((await spend('拉扎斯网络')).merchantName).toBe('饿了么');

  await history.getByRole('button', { name: '撤销合并' }).click();
  await expect(page.getByText('已撤销合并，「拉扎斯」已恢复，2 笔交易回到原商户')).toBeVisible();
  await expect(row('拉扎斯')).toContainText('2 笔');
  // 合并后新增的那笔留在保留商户
  await expect(row('饿了么')).toContainText('2 笔');
  await expect(history).toContainText('已撤销');
  await expect(history.getByRole('button', { name: '撤销合并' })).toHaveCount(0);
});

test('分类与商户：从商户拆出别名（看将迁走的笔数与手动交易说明、重名在字段旁提示），只迁导入交易，不写合并记录', async ({ page }) => {
  await login(page);
  const today = (await (await page.request.get('/api/me')).json()).today as string;
  const acc = ((await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[]).find((a) => a.currency === 'CNY')!;
  const spend = async (merchantName: string) => (await (await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 2300, accountId: acc.id, date: today, merchantName } })).json()).data as { merchantName: string };
  await spend('叮咚买菜');
  const ding = ((await (await page.request.get('/api/merchants')).json()).items as { id: string; name: string }[]).find((m) => m.name === '叮咚买菜')!;
  expect((await page.request.post(`/api/merchants/${ding.id}/aliases`, { data: { alias: 'Dingdong' } })).ok()).toBe(true);
  // 手动记的一笔写了别名：认到叮咚买菜，但拆分时不迁
  expect((await spend('DINGDONG 小程序')).merchantName).toBe('叮咚买菜');
  // 导入一笔账单原文含别名的交易并确认（付款方式「余额」在导入用例里已对应到支付宝余额）
  const csv = iconv.encode([
    '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
    `${today} 09:30:00,餐饮美食,上海Dingdong生鲜,x,蔬菜,支出,37.60,余额,交易成功,2026120622001400977\t,T77\t,,`,
  ].join('\r\n'), 'gb18030');
  expect((await page.request.post('/api/imports', { multipart: { file: { name: '支付宝交易明细-拆分.csv', mimeType: 'text/csv', buffer: csv } } })).ok()).toBe(true);
  expect((await (await page.request.post('/api/drafts/confirm-all')).json()).message).toContain('批量确认 1 条');
  const mergesBefore = ((await (await page.request.get('/api/merchant-merges')).json()).items as unknown[]).length;

  await page.goto('/catalog?tab=merchants');
  const row = (name: string) => page.locator(`[data-merchant="${name}"]`);
  await expect(row('叮咚买菜')).toContainText('3 笔');
  await page.getByRole('button', { name: '「叮咚买菜」的更多操作' }).click();
  await page.getByRole('menuitem', { name: '拆出别名…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '从「叮咚买菜」拆出别名' })).toBeVisible();
  await expect(dialog.getByLabel('拆出的别名')).toHaveText('Dingdong');
  // 新商户名默认跟着别名
  await expect(dialog.getByLabel('新商户名称')).toHaveValue('Dingdong');
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  await expect(dialog).toContainText('同时迁走账单原文匹配这个别名的 1 笔交易');
  await expect(dialog).toContainText('手动记的交易没有账单原文，不会被迁走');

  // 与已有商户重名：拒绝原因只显示在名称输入框下方（不另弹轻提示），输入框用橙色（--warn）标无效；桌面上弹窗顶边不动
  await dialog.getByLabel('新商户名称').fill('饿了么');
  // 弹窗有弹性进入动画：等顶边连续两次读到同一个值再记下
  const settledTop = async () => {
    let prev = Number.NaN;
    await expect.poll(async () => { const y = (await page.locator('[data-split-dialog]').boundingBox())!.y; const same = y === prev; prev = y; return same; }, { intervals: [150] }).toBe(true);
    return prev;
  };
  const top = await settledTop();
  await dialog.getByRole('button', { name: '拆出' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('已经有叫「饿了么」的商户，请换一个名字');
  await expect(dialog.getByLabel('新商户名称')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByLabel('新商户名称')).toHaveCSS('border-top-color', 'rgb(255, 159, 10)');
  // 轻提示与字段报错同一刻出现，这里立刻数一次，不等它自己消失
  expect(await page.locator('div.fixed[aria-live="polite"]').getByText('已经有叫「饿了么」的商户，请换一个名字').count()).toBe(0);
  expect(await settledTop()).toBe(top);
  // 有报错时「拆出」禁用（与移动、迁移弹窗没选好时一致）；改了名字报错清掉后恢复
  await expect(dialog.getByRole('button', { name: '拆出' })).toBeDisabled();

  await dialog.getByLabel('新商户名称').fill('叮咚生鲜');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '拆出' })).toBeEnabled();
  await dialog.getByRole('button', { name: '拆出' }).click();
  await expect(page.getByText('已从「叮咚买菜」拆出「Dingdong」，新商户「叮咚生鲜」，1 笔交易已迁过去')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(row('叮咚生鲜')).toContainText('1 笔');
  await expect(row('叮咚生鲜')).toContainText('Dingdong');
  await expect(row('叮咚买菜')).toContainText('2 笔');
  await expect(row('叮咚买菜')).not.toContainText('Dingdong');
  // 拆分不写合并记录
  expect(((await (await page.request.get('/api/merchant-merges')).json()).items as unknown[]).length).toBe(mergesBefore);
  // 拆出来以后，别名认到新商户
  expect((await spend('Dingdong 门店')).merchantName).toBe('叮咚生鲜');
});

test('分类与商户：拆出别名勾选迁移时，要迁走的笔数没算出来（加载中或失败）「拆出」不可用，失败显示原因与重试；不勾选迁移不受影响', async ({ page }) => {
  await login(page);
  const today = (await (await page.request.get('/api/me')).json()).today as string;
  const acc = ((await (await page.request.get('/api/accounts')).json()).items as { id: string; currency: string }[]).find((a) => a.currency === 'CNY')!;
  expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 1200, accountId: acc.id, date: today, merchantName: '朴朴超市' } })).ok()).toBe(true);
  const pupu = ((await (await page.request.get('/api/merchants')).json()).items as { id: string; name: string }[]).find((m) => m.name === '朴朴超市')!;
  expect(pupu?.name).toBe('朴朴超市');
  expect((await page.request.post(`/api/merchants/${pupu.id}/aliases`, { data: { alias: 'Pupu' } })).ok()).toBe(true);

  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let fail = true;
  await page.route('**/api/merchants/*/split/preview', async (route) => {
    await held;
    if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: '笔数暂时算不出来' } }) });
    return route.continue();
  });
  await page.goto('/catalog?tab=merchants');
  await page.getByRole('button', { name: '「朴朴超市」的更多操作' }).click();
  await page.getByRole('menuitem', { name: '拆出别名…' }).click();
  const dialog = page.getByRole('dialog');
  const move = dialog.getByRole('checkbox');
  const submit = dialog.getByRole('button', { name: '拆出', exact: true });
  await expect(move).toBeChecked();

  // 加载中：写明正在计算，勾选迁移时不可用，取消勾选后可用
  await expect(dialog).toContainText('同时迁走账单原文匹配这个别名的交易（正在计算要迁走的笔数…）');
  await expect(submit).toBeDisabled();
  await move.uncheck();
  await expect(submit).toBeEnabled();
  await move.check();
  await expect(submit).toBeDisabled();

  // 失败：勾选迁移时显示原因与重试且不可用；勾选框旁不再显示「…」
  release();
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('笔数暂时算不出来');
  await expect(alert).toContainText('没能算出要迁走的笔数');
  await expect(dialog.getByRole('checkbox', { name: '同时迁走账单原文匹配这个别名的交易' })).toBeVisible();
  await expect(dialog).not.toContainText('…');
  await expect(submit).toBeDisabled();
  // 不勾选迁移：完全不受预览影响，不显示失败提示，可以拆出
  await move.uncheck();
  await expect(alert).toHaveCount(0);
  await expect(submit).toBeEnabled();
  await move.check();
  await expect(alert).toBeVisible();
  await expect(submit).toBeDisabled();

  // 重试成功：显示笔数（手动记的不迁，0 笔），可以拆出
  fail = false;
  await dialog.getByRole('button', { name: '重试计算要迁走的笔数' }).click();
  await expect(alert).toHaveCount(0);
  await expect(dialog).toContainText('同时迁走账单原文匹配这个别名的 0 笔交易');
  await expect(submit).toBeEnabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toHaveCount(0);
});

test('分类与商户：规则标签空状态、新建规则（已有规则时在商户旁提示）、按来源筛选、改分类后来源变手动且不被之后的确认改掉、删除不改已入账交易', async ({ page }) => {
  await login(page);
  const today = (await (await page.request.get('/api/me')).json()).today as string;
  const tag = (src: string) => `${src} · ${today.slice(5, 7)}/${today.slice(8, 10)}`;
  const cats = (await (await page.request.get('/api/categories')).json()).items as { id: string; name: string }[];
  const catId = (name: string) => cats.find((c) => c.name === name)!.id;
  const rulesNow = async () => (await (await page.request.get('/api/rules')).json()).items as { id: string; merchantName: string; categoryId: string; source: string }[];
  // 前面的用例可能学到过规则：先清空，看空状态
  for (const r of await rulesNow()) expect((await page.request.delete(`/api/rules/${r.id}`)).ok()).toBe(true);
  // 导入一行账单（付款方式「余额」已对应到支付宝余额），确认时选分类；返回生成的交易
  let seqNo = 0;
  const importAndConfirm = async (counterparty: string, categoryName: string) => {
    seqNo += 1;
    const csv = iconv.encode([
      '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,',
      `${today} 10:0${seqNo}:00,餐饮美食,${counterparty},x,外卖,支出,18.80,余额,交易成功,20261206220014009${seqNo}9\t,R${seqNo}9\t,,`,
    ].join('\r\n'), 'gb18030');
    const ids = async () => ((await (await page.request.get('/api/drafts?filter=all')).json()).items as { id: string }[]).map((x) => x.id);
    const before = new Set(await ids());
    expect((await page.request.post('/api/imports', { multipart: { file: { name: `支付宝交易明细-规则${seqNo}.csv`, mimeType: 'text/csv', buffer: csv } } })).ok()).toBe(true);
    const fresh = (await ids()).filter((x) => !before.has(x));
    expect(fresh).toHaveLength(1);
    const d = { id: fresh[0] };
    const r = await (await page.request.post(`/api/drafts/${d.id}/confirm`, { data: { edits: { categoryId: catId(categoryName) } } })).json();
    return r as { ok: boolean; message: string; data?: { id: string } };
  };

  await page.goto('/catalog?tab=rules');
  const card = page.locator('[data-rules]');
  await expect(card.getByText('还没有规则')).toBeVisible();

  // 新建：选商户与分类，来源为手动、日期为今天
  await card.getByRole('button', { name: '新建规则' }).click();
  let dialog = page.getByRole('dialog');
  await pick(dialog.getByLabel('商户'), '饿了么');
  await pick(dialog.getByLabel('分类'), '外卖');
  await dialog.getByRole('button', { name: '新建' }).click();
  await expect(page.getByText('已新建规则：「饿了么」以后归为「餐饮 / 外卖」')).toBeVisible();
  const row = (name: string) => page.locator(`[data-rule="${name}"]`);
  await expect(row('饿了么')).toContainText(tag('手动'));

  // 商户已有规则：拒绝原因显示在商户下拉下方，不另弹轻提示
  await card.getByRole('button', { name: '新建规则' }).click();
  dialog = page.getByRole('dialog');
  await pick(dialog.getByLabel('商户'), '饿了么（已有规则）');
  await pick(dialog.getByLabel('分类'), '正餐');
  await dialog.getByRole('button', { name: '新建' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('「饿了么」已经有规则（归为「餐饮 / 外卖」），请直接修改那条规则的分类');
  await expect(dialog.getByLabel('商户')).toHaveAttribute('aria-invalid', 'true');
  expect(await page.locator('div.fixed[aria-live="polite"]').getByText('已经有规则').count()).toBe(0);
  await dialog.getByRole('button', { name: '取消' }).click();

  // 确认导入草稿时改了分类（盒马默认分类是买菜）：学到一条规则
  const learned = await importAndConfirm('盒马鲜生', '正餐');
  expect(learned.message).toContain('并记住「盒马」以后归为「餐饮 / 正餐」');
  // 草稿是在页面外确认的：刷新后读回
  await page.reload();
  await expect(row('盒马')).toContainText(tag('学到的'));
  // 分类下拉收起时写出大类（基线「餐饮 · 外卖」）
  await expect(row('盒马').getByLabel('「盒马」的分类')).toHaveText('餐饮 · 正餐');

  // 按来源筛选，写进地址
  await card.getByRole('radio', { name: '手动' }).click();
  await expect(page).toHaveURL(/source=manual/);
  await expect(row('饿了么')).toBeVisible();
  await expect(row('盒马')).toHaveCount(0);
  await card.getByRole('radio', { name: '学到的' }).click();
  await expect(row('盒马')).toBeVisible();
  await expect(row('饿了么')).toHaveCount(0);
  await card.getByRole('radio', { name: /^全部/ }).click();

  // 直接改分类：来源变手动；已入账交易的分类不变；之后确认时选别的分类，手动规则不被改掉
  const txBefore = ((await (await page.request.get('/api/transactions?keyword=盒马')).json()).items as { id: string; categoryId: string }[]).find((x) => x.categoryId === catId('正餐'))!;
  await pick(row('盒马').getByLabel('「盒马」的分类'), '购物 · 便利店');
  await expect(page.getByText('已保存：「盒马」以后归为「购物 / 便利店」，已入账交易的分类不变')).toBeVisible();
  await expect(row('盒马')).toContainText(tag('手动'));
  const txAfter = ((await (await page.request.get('/api/transactions?keyword=盒马')).json()).items as { id: string; categoryId: string }[]).find((x) => x.id === txBefore.id)!;
  expect(txAfter.categoryId).toBe(txBefore.categoryId);
  const again = await importAndConfirm('盒马鲜生', '买菜');
  expect(again.message).not.toContain('记住');
  expect((await rulesNow()).find((r) => r.merchantName === '盒马')).toMatchObject({ categoryId: catId('便利店'), source: 'manual' });

  // 手机上删除按钮的点击区域不小于 44px，并带读屏文字
  const desk = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const delBox = (await row('饿了么').getByRole('button', { name: '删除「饿了么」的规则' }).boundingBox())!;
  expect(Math.min(delBox.width, delBox.height)).toBeGreaterThanOrEqual(44);
  await page.setViewportSize(desk);
  // 删除：二次确认；已入账交易的分类不变
  await row('盒马').getByRole('button', { name: '删除「盒马」的规则' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('会同时清空这个商户的默认分类');
  await page.getByRole('alertdialog').getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('已删除「盒马」的规则，已入账交易的分类不变')).toBeVisible();
  await expect(row('盒马')).toHaveCount(0);
  const kept = ((await (await page.request.get('/api/transactions?keyword=盒马')).json()).items as { id: string; categoryId: string }[]).find((x) => x.id === txBefore.id)!;
  expect(kept.categoryId).toBe(txBefore.categoryId);
});

test('设置（桌面）：左侧分组导航吸顶，右侧单列一次显示一组；点分组写进网址，刷新停在同一组，无参数或参数不对时显示第一组', async ({ page }) => {
  await login(page);
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: '设置分组' });
  const item = (name: string) => nav.getByRole('button', { name, exact: true });
  // 管理员能看到「管理」，共 8 组，顺序按需求
  await expect(nav.getByRole('button')).toHaveText(['个人', '安全', '数据', '汇率', '分类与商户', 'AI 接入', '通知', '管理']);
  await expect(item('个人')).toHaveAttribute('aria-current', 'true');
  const content = page.locator('[data-settings-content]');
  await expect(content.getByRole('heading', { name: '个人', exact: true })).toBeVisible();
  await expect(page.locator('[data-fx-current]')).toBeHidden();
  // 右侧单列，最宽约 720px
  expect((await content.boundingBox())!.width).toBeLessThanOrEqual(720);

  await item('汇率').click();
  await expect(page).toHaveURL(/[?&]section=fx\b/);
  await expect(item('汇率')).toHaveAttribute('aria-current', 'true');
  await expect(item('个人')).not.toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-fx-current]')).toBeVisible();
  await expect(content.getByRole('heading', { name: '个人', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(item('汇率')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('[data-fx-current]')).toBeVisible();
  // 汇率组内容长：滚到底时左侧导航仍在视口里（吸顶）
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await nav.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await expect(nav).toBeInViewport();

  await item('管理').click();
  await expect(page).toHaveURL(/[?&]section=admin\b/);
  await expect(page.locator('[data-telegram-admin]')).toBeVisible();
  await expect(page.locator('[data-fx-current]')).toBeHidden();

  await page.goto('/settings?section=nope');
  await expect(item('个人')).toHaveAttribute('aria-current', 'true');
  await expect(content.getByRole('heading', { name: '个人', exact: true })).toBeVisible();
});

test('设置：个人分组选玻璃色调（清透 / 蓝 / 暖灰），预览卡与 <html> 色调标记立即跟着变，刷新后保持；减少动效时预览卡的流动光泽停住', async ({ page }) => {
  await login(page);
  await page.goto('/settings?section=personal');
  const personal = page.locator('[data-settings-group="personal"]');
  const tints = personal.getByRole('radiogroup', { name: '玻璃色调' });
  const html = page.locator('html');
  await expect(tints.getByRole('radio')).toHaveText(['清透', '蓝', '暖灰']);
  // 新账号默认清透
  await expect(tints.getByRole('radio', { name: '清透' })).toHaveAttribute('aria-checked', 'true');
  await expect(html).toHaveAttribute('data-glass-tint', 'clear');
  const preview = personal.locator('[data-glass-preview] .lg-card');
  await expect(preview).toBeVisible();
  const tintColor = () => preview.locator('.lg-tint').evaluate((el) => getComputedStyle(el).backgroundColor);
  const clearColor = await tintColor();

  await tints.getByRole('radio', { name: '蓝' }).click();
  await expect(html).toHaveAttribute('data-glass-tint', 'blue');
  await expect(tints.getByRole('radio', { name: '蓝' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(tintColor).toBe('rgba(10, 132, 255, 0.17)');
  expect(clearColor).not.toBe('rgba(10, 132, 255, 0.17)');
  await page.reload();
  await expect(html).toHaveAttribute('data-glass-tint', 'blue');
  await expect(tints.getByRole('radio', { name: '蓝' })).toHaveAttribute('aria-checked', 'true');

  await tints.getByRole('radio', { name: '暖灰' }).click();
  await expect(html).toHaveAttribute('data-glass-tint', 'warm');
  await page.reload();
  await expect(tints.getByRole('radio', { name: '暖灰' })).toHaveAttribute('aria-checked', 'true');

  // 流动光泽：平时在动，打开「减少动效」后停住，卡片仍在
  const sheen = preview.locator('.lg-sheen');
  await expect.poll(() => sheen.evaluate((el) => getComputedStyle(el).animationName)).toBe('lg-sheen');
  const rm = personal.getByRole('switch', { name: '减少动效' });
  await rm.click();
  await expect(html).toHaveClass(/\brm\b/);
  await expect.poll(() => sheen.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await expect(preview).toBeVisible();
  await rm.click();
  await expect(html).not.toHaveClass(/\brm\b/);

  // 还原为默认，不影响后面的用例
  await tints.getByRole('radio', { name: '清透' }).click();
  await expect(html).toHaveAttribute('data-glass-tint', 'clear');
});

test('设置（手机）：单列长页，顶部分组锚点吸附、可横向滑动，点锚点跳到对应分组；卡片自带标题的分组不重复小标题，不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await login(page);
    await page.goto('/settings');
    const anchors = page.getByRole('navigation', { name: '设置分组' });
    await expect(anchors.getByRole('button')).toHaveText(['个人', '安全', '数据', '汇率', '分类与商户', 'AI 接入', '通知', '管理']);
    // 锚点一行放不下，横向滑动
    expect(await anchors.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // 单列长页：所有分组都在
    await expect(page.locator('[data-settings-group]')).toHaveCount(8);
    // 卡片自带标题的分组不再加小标题：「个人」只出现一次
    await expect(page.getByRole('heading', { name: '个人', exact: true })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: '分类与商户', exact: true })).toHaveCount(1);
    // 「分类与商户」卡片的行标题就是组名，小标题只给读屏，画面上不重复
    await expect(page.getByRole('heading', { name: '分类与商户', exact: true })).toHaveClass(/sr-only/);
    await expect(page.getByRole('heading', { name: '管理', exact: true })).toHaveCount(1);

    // 初始在最上面：当前锚点是「个人」，有高亮
    const anchor = (name: string) => anchors.getByRole('button', { name, exact: true });
    await expect(anchor('个人')).toHaveAttribute('aria-current', 'true');
    await anchor('通知').click();
    const notify = page.locator('[data-settings-group="notify"]');
    // 跳到对应分组：分组顶部落在吸附的锚点条下方附近，不被锚点条盖住
    const gap = async () => {
      const [g, a] = [await notify.boundingBox(), await anchors.boundingBox()];
      return Math.round(g!.y - (a!.y + a!.height));
    };
    await expect.poll(gap).toBeLessThanOrEqual(24);
    expect(await gap()).toBeGreaterThanOrEqual(0);
    await expect(notify.getByRole('heading', { name: '通知渠道' })).toBeInViewport();
    await expect(anchor('通知')).toHaveAttribute('aria-current', 'true');
    await expect(anchor('个人')).not.toHaveAttribute('aria-current', 'true');
    // 当前锚点高亮：--accent-soft 底、--accent-text 字
    const tone = await anchor('通知').evaluate((el) => { const cs = getComputedStyle(el); return [cs.backgroundColor, cs.color]; });
    const ref = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.cssText = 'background: var(--accent-soft); color: var(--accent-text)';
      document.body.append(probe);
      const cs = getComputedStyle(probe);
      const r = [cs.backgroundColor, cs.color];
      probe.remove();
      return r;
    });
    expect(tone).toEqual(ref);
    // 手动滚到「汇率」组：当前锚点随滚动更新
    await page.locator('[data-settings-group="fx"]').evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 130));
    await expect(anchor('汇率')).toHaveAttribute('aria-current', 'true');
    await expect(anchor('通知')).not.toHaveAttribute('aria-current', 'true');
    // 锚点条吸附在顶栏下，仍在视口里
    await expect(anchors).toBeInViewport();
    expect((await anchors.boundingBox())!.y).toBeLessThan(80);
    await expect(page).toHaveURL(/[?&]section=notify\b/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test('设置：汇率按币种和月份看每天的来源；范围填写、逐日编辑、粘贴预览（无效行标橙色写原因）后保存；勾选手动汇率批量删除', async ({ page }) => {
  await login(page);
  await page.goto('/settings?section=fx');
  const today = shanghaiToday();
  const [y, m] = today.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const p = (d: string) => `${prev}-${d}`;
  const day = (d: string) => page.locator(`[data-fx-day="${p(d)}"]`);
  await expect(page.getByRole('radiogroup', { name: '币种' }).getByRole('radio', { name: /USD/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator(`[data-fx-month="${today.slice(0, 7)}"]`)).toBeVisible();
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(page.locator(`[data-fx-month="${prev}"]`)).toBeVisible();
  // 没有任何汇率时每天写「缺失」（文字，不只靠颜色）
  await expect(day('01')).toContainText('缺失');

  // 日期范围填同一汇率
  await page.locator('#fx-from').fill(p('01'));
  await page.locator('#fx-to').fill(p('03'));
  await page.getByLabel('1 USD = ? 人民币').fill('7.1');
  await page.getByRole('button', { name: '填入' }).click();
  await expect(page.getByText('已保存 3 天的汇率')).toBeVisible();
  for (const d of ['01', '02', '03']) await expect(day(d)).toContainText(/7\.1\s*手动/);
  await expect(day('04')).toContainText('缺失 · 用');

  // 逐日编辑：无效汇率在字段旁提示，改好后保存
  await page.getByRole('button', { name: `编辑 ${p('04')} 的汇率` }).click();
  const edit = page.locator(`#fx-edit-${p('04')}`);
  const editSave = page.locator('form').filter({ has: edit }).getByRole('button', { name: '保存', exact: true });
  await edit.fill('0');
  await editSave.click();
  await expect(page.getByRole('alert').filter({ hasText: '汇率要大于 0' })).toBeVisible();
  await expect(edit).toHaveAttribute('aria-invalid', 'true');
  await edit.fill('7.3');
  await editSave.click();
  await expect(day('04')).toContainText(/7\.3\s*手动/);

  // 粘贴两列文本：先预览，无效行标橙色并写明原因，改好后才能保存
  await page.getByRole('radio', { name: '粘贴文本' }).click();
  await page.locator('#fx-paste').fill(`日期,汇率\n${p('05')},7.2\n${p('06')},abc\n2026-02-30,7`);
  const preview = page.locator('[data-fx-preview]');
  await expect(preview.locator('li')).toHaveCount(3);
  const invalid = preview.locator('li[data-invalid]');
  await expect(invalid).toHaveCount(2);
  await expect(invalid.nth(0)).toContainText('汇率要是大于 0 的数字');
  await expect(invalid.nth(1)).toContainText('日期不存在或格式不对');
  await expect(invalid.nth(0).locator('.text-warn-text')).toHaveCSS('color', await page.evaluate(() => { const e = document.createElement('span'); e.style.color = 'var(--warn-text)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; }));
  await expect(page.getByRole('button', { name: '保存 1 天' })).toBeDisabled();
  await page.locator('#fx-paste').fill(`${p('05')},7.2\n${p('06')},7.25`);
  await page.getByRole('button', { name: '保存 2 天' }).click();
  await expect(page.getByText('已保存 2 天的汇率')).toBeVisible();
  await expect(day('06')).toContainText(/7\.25\s*手动/);

  // 另一个币种的月视图不受影响
  await page.getByRole('radiogroup', { name: '币种' }).getByRole('radio', { name: /JPY/ }).click();
  await page.getByRole('button', { name: '上个月' }).click();
  await expect(day('01')).toContainText('缺失');
  await page.getByRole('radiogroup', { name: '币种' }).getByRole('radio', { name: /USD/ }).click();
  await page.getByRole('button', { name: '上个月' }).click();

  // 手机：批量操作按钮不溢出，没有横向滚动
  const desk = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('checkbox', { name: `选择 ${p('01')} 的手动汇率` }).check();
  const del = page.getByRole('button', { name: '删除所选' });
  const box = (await del.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // 手机上复选框与编辑按钮的点击区不小于 44px，编辑按钮有读屏名称
  const pickBox = (await page.getByRole('checkbox', { name: `选择 ${p('02')} 的手动汇率` }).locator('xpath=..').boundingBox())!;
  expect(Math.min(pickBox.width, pickBox.height)).toBeGreaterThanOrEqual(44);
  const editBox = (await page.getByRole('button', { name: `编辑 ${p('02')} 的汇率` }).boundingBox())!;
  expect(Math.min(editBox.width, editBox.height)).toBeGreaterThanOrEqual(44);
  // 缺失那天的汇率数字完整显示，不被标签挤成「7…」；手机上标签只写「用 某日」
  await expect(day('07')).toContainText('7.25');
  expect(await day('07').evaluate((li) => {
    // 只看最里层写着汇率的那个 span，量它所在格子有没有被截断
    const rate = [...li.querySelectorAll('span')].filter((x) => !x.children.length && x.textContent === '7.25');
    // 数字本身不溢出（旧写法数字就在 truncate 的格子里，会被截成「7…」），所在格子也不溢出
    return rate.length === 1 && rate.every((x) => { const box = x.parentElement!; return x.scrollWidth <= x.clientWidth && box.scrollWidth <= box.clientWidth && x.getBoundingClientRect().right <= box.getBoundingClientRect().right + 0.5; });
  })).toBe(true);
  await expect(day('07').getByText(/^用 /)).toBeVisible();
  // 顶部「1 USD = … CNY」不折行
  const rateLine = page.getByText(/^1 USD = .* CNY$/).first();
  expect((await rateLine.boundingBox())!.height).toBeLessThan(30);
  await page.setViewportSize(desk);

  // 勾选多条手动覆盖一次删除（二次确认），删后这些天恢复缺失，没勾选的保留
  await page.getByRole('checkbox', { name: `选择 ${p('02')} 的手动汇率` }).check();
  await expect(page.getByText('已选 2 条手动汇率')).toBeVisible();
  await del.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('删除 2 条手动汇率？');
  await dialog.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('已删除 2 条手动汇率；这些天有自动汇率就用自动的，没有就用之前最近一天的')).toBeVisible();
  // 01、02 当天和之前都没有汇率：缺失；03 的手动汇率保留
  await expect(day('01')).toContainText('缺失');
  await expect(day('02')).toContainText('缺失');
  await expect(day('03')).toContainText(/7\.1\s*手动/);

  // 服务端拒绝但不是表单字段（例如币种）时，原因显示在操作按钮附近，不被吞掉
  await page.route('**/api/fx/batch', (route) => route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), currency: 'EUR' }) }));
  await page.getByRole('radio', { name: '日期范围' }).click();
  await page.locator('#fx-from').fill(p('07'));
  await page.locator('#fx-to').fill(p('07'));
  await page.getByLabel('1 USD = ? 人民币').fill('7.1');
  await page.getByRole('button', { name: '填入' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '不支持的币种' })).toBeVisible();
  await page.getByRole('radio', { name: '粘贴文本' }).click();
  await page.locator('#fx-paste').fill(`${p('07')},7.1`);
  await page.getByRole('button', { name: '保存 1 天' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '不支持的币种' })).toBeVisible();
  await page.unroute('**/api/fx/batch');
  await expect(day('07')).toContainText('缺失');

  // 以后月份的手动汇率：能翻过去看到、勾选删除
  const thisYm = today.slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  await page.getByRole('radio', { name: '日期范围' }).click();
  await page.locator('#fx-from').fill(`${next}-10`);
  await page.locator('#fx-to').fill(`${next}-11`);
  await page.getByLabel('1 USD = ? 人民币').fill('7.6');
  await page.getByRole('button', { name: '填入' }).click();
  await expect(page.getByText('已保存 2 天的汇率')).toBeVisible();
  await page.getByRole('button', { name: '下个月' }).click();
  await expect(page.locator(`[data-fx-month="${thisYm}"]`)).toBeVisible();
  await page.getByRole('button', { name: '下个月' }).click();
  await expect(page.locator(`[data-fx-month="${next}"]`)).toBeVisible();
  const future = page.locator(`[data-fx-day="${next}-10"]`);
  await expect(future).toContainText(/7\.6\s*手动/);
  await expect(page.getByRole('button', { name: '下个月' })).toBeDisabled();
  await page.getByRole('checkbox', { name: '全选本月手动汇率' }).check();
  await page.getByRole('button', { name: '删除所选' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '删除' }).click();
  await expect(page.getByText(/^已删除 2 条手动汇率/)).toBeVisible();
  await expect(future).toHaveCount(0);
});

test('设置：当前汇率加载中显示骨架，失败时显示原因与重试，重试成功后正常显示；其间月视图与批量填写照常可用', async ({ page }) => {
  await login(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let fail = true;
  let failed = 0;
  await page.route('**/api/fx', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await held;
    if (fail) failed++;
    if (fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: '汇率服务暂时不可用' } }) });
    return route.continue();
  });
  await page.goto('/settings?section=fx');
  const fx = page.locator('[data-fx-current]');
  // 加载中：骨架
  await expect(fx.locator('[aria-busy="true"]')).toBeVisible();
  await expect(fx).not.toContainText('1 USD =');
  release();
  // 失败（含自动重试后）：原因 + 重试
  await expect(fx.getByRole('alert')).toContainText('汇率服务暂时不可用', { timeout: 15_000 });
  await expect(fx.getByRole('alert')).toContainText('当前汇率没能加载');
  const retry = fx.getByRole('button', { name: '重试加载当前汇率' });
  await expect(retry).toBeVisible();
  // 当前汇率失败时月视图与批量填写仍可用：真的填一次并保存成功
  const today = shanghaiToday();
  const ym = today.slice(0, 7);
  await expect(page.locator(`[data-fx-month="${ym}"]`)).toBeVisible();
  await page.locator('#fx-from').fill(`${ym}-01`);
  await page.locator('#fx-to').fill(`${ym}-01`);
  await page.getByLabel('1 USD = ? 人民币').fill('7.05');
  const before = failed;
  await page.getByRole('button', { name: '填入' }).click();
  await expect(page.getByText('已保存 1 天的汇率')).toBeVisible();
  await expect(page.locator(`[data-fx-day="${ym}-01"]`)).toContainText(/7\.05\s*手动/);
  // 保存后会重新取当前汇率（首次 + 2 次自动重试），等这一轮也失败完再放行，免得它赶在点重试之前成功
  await expect.poll(() => failed - before, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
  await expect(retry).toBeVisible();
  // 重试成功后正常显示
  fail = false;
  await retry.click();
  await expect(fx.getByRole('alert')).toHaveCount(0);
  await expect(fx).toContainText('1 USD =');
  await expect(fx).toContainText('1 JPY =');
});

test('设置：月视图自己的请求失败时显示原因与重试，重试后恢复', async ({ page }) => {
  await login(page);
  let fail = true;
  await page.route('**/api/fx/month?**', (route) => fail
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: '月汇率暂时取不到' } }) })
    : route.continue());
  await page.goto('/settings?section=fx');
  const err = page.getByRole('alert').filter({ hasText: '月汇率暂时取不到' });
  await expect(err).toBeVisible({ timeout: 15_000 });
  const today = shanghaiToday();
  await expect(page.locator(`[data-fx-month="${today.slice(0, 7)}"]`)).toHaveCount(0);
  fail = false;
  await err.getByRole('button', { name: '重试' }).click();
  await expect(err).toHaveCount(0);
  await expect(page.locator(`[data-fx-month="${today.slice(0, 7)}"]`)).toBeVisible();
  // 当前汇率不受影响
  await expect(page.locator('[data-fx-current]')).toContainText('1 USD =');
});

test('手机：头像菜单进入「分类与商户」；分类与商户的「…」、商户与订阅成本的勾选框点击区不小于 44px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole('button', { name: '账号菜单' }).last().click();
  await page.getByRole('menuitem', { name: '分类与商户' }).click();
  await expect(page).toHaveURL(/\/catalog$/);
  await expect(page.getByRole('heading', { name: '分类与商户', level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const tapSize = async (el: ReturnType<Page['locator']>) => {
    const box = (await el.boundingBox())!;
    return Math.min(box.width, box.height);
  };
  // 分类树：大类行的「…」
  const top = page.locator('[data-category-tree] > li').first();
  const topName = (await top.getAttribute('data-category'))!;
  expect(await tapSize(page.getByRole('button', { name: `「${topName}」的更多操作` }))).toBeGreaterThanOrEqual(44);

  await page.getByRole('radiogroup', { name: '管理内容' }).getByRole('radio', { name: '商户' }).click();
  const merchant = page.locator('[data-merchant]').first();
  const name = (await merchant.getAttribute('data-merchant'))!;
  // 勾选框外包的点击区与「…」
  const pick = page.getByRole('checkbox', { name: `选择「${name}」` });
  const pickArea = pick.locator('xpath=ancestor::label[1]');
  expect(await tapSize(pickArea)).toBeGreaterThanOrEqual(44);
  expect(await tapSize(merchant.getByRole('button', { name: `「${name}」的更多操作` }))).toBeGreaterThanOrEqual(44);
  // 点到勾选框外的点击区也能勾选
  const box = (await pickArea.boundingBox())!;
  await page.mouse.click(box.x + 3, box.y + box.height / 2);
  await expect(pick).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // 别名胶囊里的「×」：胶囊不变大，按钮中心左、上、下 21px 处点到的仍是它（44px 点击区）
  const removeBtn = page.locator('[data-merchant] button[aria-label^="删除别名"]').first();
  const chip = (await removeBtn.locator('xpath=..').boundingBox())!;
  expect(chip.height).toBeLessThanOrEqual(28);
  const rb = (await removeBtn.boundingBox())!;
  const [cx, cy] = [rb.x + rb.width / 2, rb.y + rb.height / 2];
  const hits = await removeBtn.evaluate((btn, pts) => pts.map(([x, y]) => document.elementFromPoint(x, y)?.closest('button') === btn), [[cx - 21, cy], [cx, cy - 21], [cx, cy + 21]]);
  expect(hits).toEqual([true, true, true]);

  await page.getByRole('button', { name: '账号菜单' }).last().click();
  await page.getByRole('menuitem', { name: '统计' }).click();
  const costPick = page.locator('[data-subscription-cost]').getByRole('checkbox').first();
  await expect(costPick).toBeVisible();
  expect(await tapSize(costPick.locator('xpath=ancestor::label[1]'))).toBeGreaterThanOrEqual(44);
});

test('交易：编辑弹窗打开期间分类被迁移删除，只改备注保存被拒，原因显示在分类字段旁，交易分类仍是迁移目标', async ({ page }) => {
  await login(page);
  const cash = (await (await page.request.post('/api/accounts', { data: { name: '旧表单账户', type: 'cash', currency: 'CNY' } })).json()).data as { id: string };
  const newCat = async (name: string) => (await (await page.request.post('/api/categories', { data: { name } })).json()).data.id as string;
  const [stale, target] = [await newCat('旧表单分类'), await newCat('迁移目标分类')];
  expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 1800, accountId: cash.id, merchantName: '旧表单咖啡', categoryId: stale } })).ok()).toBe(true);
  await page.goto('/transactions');
  await page.getByRole('button', { name: /旧表单咖啡/ }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('分类')).toHaveText('旧表单分类');
  // 弹窗开着时，别处把这个分类迁到目标后删除（迁移不升交易版本号）
  expect((await page.request.delete(`/api/categories/${stale}?targetId=${target}`)).ok()).toBe(true);
  await dialog.getByLabel('备注').fill('补备注');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog.getByLabel('分类')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('alert').filter({ hasText: '分类已不存在' })).toBeVisible();
  // 原因只在字段旁出现一次，不再弹同一句轻提示；分类框不留已删分类的名字；改分类前保存按钮禁用
  await expect(page.getByText('分类已不存在，请重新选择')).toHaveCount(1);
  await expect(dialog.locator('#te-c')).toHaveText('请选择分类');
  await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled();
  const tx = ((await (await page.request.get('/api/transactions')).json()).items as { merchantName: string; categoryId: string; note: string }[]).find((x) => x.merchantName === '旧表单咖啡')!;
  expect(tx).toMatchObject({ categoryId: target, note: '' });
  await pick(dialog.getByLabel('分类'), '迁移目标分类');
  await expect(dialog.getByRole('button', { name: '保存' })).toBeEnabled();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();
});

test('交易筛选：顶部只有搜索、日期与「筛选」；面板里勾两个来源、选类型，条件成可删标签写进地址，刷新保留，点 × 只去掉一条，「全部清除」去掉面板条件、保留日期与搜索词', async ({ page }) => {
  await login(page);
  const acc = async (name: string, type: string, last4?: string) => (await (await page.request.post('/api/accounts', { data: { name, type, currency: 'CNY', last4 } })).json()).data.id as string;
  const [card, debit, cash] = [await acc('筛选信用卡', 'credit', '0123'), await acc('筛选储蓄卡', 'debit', '4567'), await acc('筛选现金', 'cash')];
  const today = shanghaiToday();
  for (const [kind, accountId, merchantName] of [['expense', card, '筛选甲店'], ['income', card, '筛选返现'], ['expense', debit, '筛选乙店'], ['expense', cash, '筛选丙店']] as const)
    expect((await page.request.post('/api/transactions', { data: { kind, amount: 1200, accountId, merchantName, date: today } })).ok()).toBe(true);
  await page.goto('/transactions');
  // 顶部一行只有三个控件，旧的平铺筛选（来源下拉、金额输入）不在页面上
  await expect(page.getByLabel('关键词')).toBeVisible();
  await expect(page.getByRole('button', { name: /^日期范围：全部时间/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible();
  await expect(page.getByLabel('最低')).toHaveCount(0);

  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByRole('button', { name: '来源：全部来源' }).click();
  const list = page.getByRole('group', { name: '来源' });
  await list.getByRole('checkbox', { name: /筛选信用卡/ }).click();
  await list.getByRole('checkbox', { name: /筛选储蓄卡/ }).click();
  // 已选来源时列表下方有「清空来源」
  await expect(page.getByRole('button', { name: '清空来源' })).toBeVisible();
  await page.getByRole('group', { name: '类型' }).getByRole('button', { name: '支出' }).click();
  await page.getByRole('button', { name: '完成' }).click();

  const tags = page.getByRole('button', { name: /^去掉条件：/ });
  await expect(tags).toHaveCount(2);
  await expect(page.getByRole('button', { name: '去掉条件：来源：2 个' })).toBeVisible();
  await expect(page.getByRole('button', { name: '去掉条件：类型：支出' })).toBeVisible();
  await expect(page.getByRole('button', { name: '筛选，已选 2 个条件' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选甲店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选乙店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选返现/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^筛选丙店/ })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.getAll('accountId').sort()).toEqual([card, debit].sort());
  expect(new URL(page.url()).searchParams.getAll('kind')).toEqual(['expense']);

  // 刷新后条件仍在
  await page.reload();
  await expect(tags).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^筛选乙店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选丙店/ })).toHaveCount(0);

  // 点来源标签的 × 只去掉来源，类型还在
  await page.getByRole('button', { name: '去掉条件：来源：2 个' }).click();
  await expect(tags).toHaveCount(1);
  await expect(page.getByRole('button', { name: '去掉条件：类型：支出' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选丙店/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^筛选返现/ })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.getAll('accountId')).toEqual([]);

  // 日期选「本月」、搜索「筛选」都写进地址；「全部清除」只去掉面板条件的标签，日期与搜索词保留
  await page.getByRole('button', { name: /^日期范围：/ }).click();
  await page.getByRole('radio', { name: '本月' }).click();
  await expect(page.getByRole('button', { name: /^日期范围：本月/ })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('from')).toBe(`${today.slice(0, 7)}-01`);
  await page.getByLabel('关键词').fill('筛选');
  await page.getByLabel('关键词').press('Enter');
  await expect(page).toHaveURL(/keyword=/);
  await page.getByRole('button', { name: '全部清除' }).click();
  await expect(tags).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^日期范围：本月/ })).toBeVisible();
  await expect(page.getByLabel('关键词')).toHaveValue('筛选');
  expect(new URL(page.url()).searchParams.get('from')).toBe(`${today.slice(0, 7)}-01`);
  expect(new URL(page.url()).searchParams.get('keyword')).toBe('筛选');
  expect(new URL(page.url()).searchParams.getAll('kind')).toEqual([]);
  await expect(page.getByRole('button', { name: /^筛选返现/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible();
});

test('设置：AI 接入创建「确认草稿」档令牌要二次确认，明文只显示一次，关闭后列表不出现明文；吊销后令牌立即不能用', async ({ page }) => {
  await login(page);
  await page.goto('/settings?section=ai');
  const card = page.locator('[data-mcp-access]');
  await expect(card.getByText('还没有令牌')).toBeVisible();
  // 接入示例：地址为部署地址 + /mcp，令牌引用环境变量
  await expect(card.locator('[data-mcp-config="json"]')).toContainText(`${new URL(page.url()).origin}/mcp`);
  await expect(card.locator('[data-mcp-config="json"]')).toContainText('Bearer ${BILLING_MCP_TOKEN}');
  await card.getByRole('radio', { name: /^TOML/ }).click();
  await expect(card.locator('[data-mcp-config="toml"]')).toContainText('bearer_token_env_var = "BILLING_MCP_TOKEN"');

  await card.getByRole('button', { name: '创建令牌' }).click();
  const dialog = page.locator('[data-mcp-create]');
  await dialog.getByLabel('名称').fill('e2e 客户端');
  await dialog.getByRole('radio', { name: /^确认草稿/ }).check();
  await dialog.getByRole('button', { name: '创建令牌' }).click();
  // 二次确认：说明授权后果，确认后才创建
  await expect(dialog).toContainText('AI 将能自动确认无阻碍项的交易/订阅草稿');
  await dialog.getByRole('button', { name: '仍然创建' }).click();

  const secret = dialog.locator('[data-mcp-secret]');
  await expect(secret).toBeVisible();
  await expect(dialog.getByRole('button', { name: '复制令牌' })).toBeVisible();
  const token = (await secret.textContent())!.trim();
  expect(token.length).toBeGreaterThan(30);
  const call = (t: string) => page.request.post('/mcp', {
    headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  expect((await call(token)).status()).toBe(200);

  await dialog.getByRole('button', { name: '完成' }).click();
  await expect(dialog).toHaveCount(0);
  const row = card.locator('[data-mcp-tokens] li').filter({ hasText: 'e2e 客户端' });
  await expect(row).toContainText('确认草稿');
  await expect(row).toContainText('创建于');
  await expect(page.locator('body')).not.toContainText(token);
  await page.reload();
  await expect(card.locator('[data-mcp-tokens] li')).toHaveCount(1);
  await expect(card.locator('[data-mcp-tokens] li').first()).toContainText('最后使用');
  await expect(page.locator('body')).not.toContainText(token);

  await row.getByRole('button', { name: '吊销' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '吊销' }).click();
  await expect(card.getByText('还没有令牌')).toBeVisible();
  expect((await call(token)).status()).toBe(401);
});

test('草稿箱：AI 经 MCP 提交的一批草稿显示「AI · 令牌名 · 来源说明」，可整批确认没问题的、整批丢弃', async ({ page }) => {
  await login(page);
  const acc = (await (await page.request.post('/api/accounts', { data: { name: 'AI 测试卡', type: 'credit', currency: 'CNY' } })).json()).data as { id: string };
  const cat = ((await (await page.request.get('/api/categories')).json()).items as { id: string; kind: string; parentId: string | null }[]).find((c) => c.kind === 'expense' && c.parentId)!;
  const { token } = await (await page.request.post('/api/mcp-tokens', { data: { name: '识别助手', scope: 'submit' } })).json() as { token: string };
  const submit = async (idempotencyKey: string, sourceNote: string, items: Record<string, unknown>[]) => {
    const r = await page.request.post('/mcp', {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'submit_transaction_drafts', arguments: { idempotencyKey, sourceNote, items } } },
    });
    expect(r.status()).toBe(200);
    const text = await r.text();
    const body = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data:'))!.slice(5));
    return JSON.parse(body.result.content[0].text) as { batchId: string };
  };
  const date = shanghaiToday();
  const item = (merchantName: string, amount: number, categoryId?: string) => ({ kind: 'expense', date, amount, accountId: acc.id, merchantName, categoryId });
  const one = await submit('e2e-batch-one', '招行信用卡账单截图', [item('AI 面包房', 12.5, cat.id), item('AI 咖啡店', 30, cat.id), item('AI 未知小店', 8)]);
  const two = await submit('e2e-batch-two', '微信支付截图', [item('AI 书店', 45, cat.id), item('AI 花店', 66, cat.id)]);

  await page.goto('/drafts?filter=ai');
  const head1 = page.locator(`[data-ai-batch="${one.batchId}"]`);
  await expect(head1).toContainText('AI · 识别助手');
  await expect(head1).toContainText('招行信用卡账单截图');
  await expect(head1).toContainText('这一批 3 条');
  await expect(page.locator('li').filter({ hasText: 'AI 面包房' }).last()).toContainText('AI · 识别助手 · 招行信用卡账单截图');

  await head1.getByRole('button', { name: '确认这批 2 条没问题的' }).click();
  await expect(page.getByText('AI 面包房')).toHaveCount(0);
  await expect(page.getByText('AI 咖啡店')).toHaveCount(0);
  await expect(page.getByText('AI 未知小店')).toBeVisible();
  // 只剩一条时不再显示批次行
  await expect(head1).toHaveCount(0);

  const head2 = page.locator(`[data-ai-batch="${two.batchId}"]`);
  // 丢弃整批要二次确认，确认框写明条数；取消后什么都不变
  await head2.getByRole('button', { name: '丢弃这批' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('2 条');
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(page.getByText('AI 书店')).toBeVisible();
  // 手机上批次行按钮的点击区不小于 44px：按钮中心上下 21px 处点到的仍是它
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['丢弃这批', /^确认这批/]) {
    const btn = head2.getByRole('button', { name });
    // 滚到视口中间，避开手机底部标签栏与底衬
    await btn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const b = (await btn.boundingBox())!;
    const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
    expect(await btn.evaluate((el, pts) => pts.map(([x, y]) => document.elementFromPoint(x, y)?.closest('button') === el), [[cx, cy - 21], [cx, cy + 21]])).toEqual([true, true]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await head2.getByRole('button', { name: '丢弃这批' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /丢弃/ }).click();
  await expect(page.getByText('AI 书店')).toHaveCount(0);
  await expect(page.getByText('AI 花店')).toHaveCount(0);
  await page.goto('/transactions');
  await expect(page.getByRole('button', { name: /^AI 面包房/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^AI 书店/ })).toHaveCount(0);
});

test('草稿箱：AI 订阅草稿与改了 autoPost/remindDays 的修改提议显示中文设置名与值，不出现 autoPost/remindDays/true/false', async ({ page }) => {
  await login(page);
  const acc = (await (await page.request.post('/api/accounts', { data: { name: '订阅设置测试卡', type: 'credit', currency: 'CNY' } })).json()).data as { id: string };
  const sub = (await (await page.request.post('/api/subscriptions', { data: { name: '设置提议会员', amount: 2500, currency: 'CNY', accountId: acc.id, startDate: shanghaiToday(), cycle: { unit: 'month', every: 1 } } })).json()).data as { id: string };
  const { token } = await (await page.request.post('/api/mcp-tokens', { data: { name: '订阅助手', scope: 'submit' } })).json() as { token: string };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await page.request.post('/mcp', {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    expect(r.status()).toBe(200);
    const text = await r.text();
    const body = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data:'))!.slice(5));
    expect(body.result.isError ?? false).toBe(false);
  };
  const base = { amount: 30, accountId: acc.id, cycleUnit: 'month', startDate: shanghaiToday() };
  // 没带这两项：显示生效的默认值（开、3 天）；带了：按草稿里的值显示
  await tool('submit_subscription_draft', { idempotencyKey: 'e2e-sub-defaults', sourceNote: '邮件', name: '默认设置会员', ...base });
  await tool('submit_subscription_draft', { idempotencyKey: 'e2e-sub-explicit', sourceNote: '邮件', name: '只提醒会员', ...base, autoPost: false, remindDays: 7 });
  await tool('propose_modify', { idempotencyKey: 'e2e-sub-modify', sourceNote: '账单', targetType: 'subscription', targetId: sub.id, changes: { autoPost: false, remindDays: 7 }, reason: '扣款已在账单里' });

  await page.goto('/drafts?filter=ai');
  const card = (name: string) => page.locator('li').filter({ hasText: '订阅草稿' }).filter({ hasText: name }).last();
  await expect(card('默认设置会员')).toContainText('到期自动记一笔：开');
  await expect(card('默认设置会员')).toContainText('提前几天提醒：3 天');
  await expect(card('只提醒会员')).toContainText('到期自动记一笔：关');
  await expect(card('只提醒会员')).toContainText('提前几天提醒：7 天');

  const proposal = page.locator('li').filter({ hasText: '修改提议' }).filter({ hasText: '设置提议会员' }).last();
  const row = (label: string) => proposal.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) });
  await expect(row('到期自动记一笔').getByRole('cell')).toHaveText(['开', '关']);
  await expect(row('提前几天提醒').getByRole('cell')).toHaveText(['3 天', '7 天']);
  for (const el of [card('默认设置会员'), card('只提醒会员'), proposal]) {
    for (const raw of ['autoPost', 'remindDays', 'true', 'false']) await expect(el).not.toContainText(raw);
  }

  // 清掉本用例的草稿，不影响后面的用例
  for (const name of ['默认设置会员', '只提醒会员']) await card(name).getByRole('button', { name: '丢弃' }).click();
  await proposal.getByRole('button', { name: '丢弃' }).click();
  await expect(page.getByText('只提醒会员')).toHaveCount(0);
  await expect(page.getByText('设置提议会员')).toHaveCount(0);
});

/** 生成一张真实可显示的 PNG（模拟小票截图：浅底加几条深色横线），给附件缩略图与预览用 */
function receiptPng(w = 120, h = 160) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const line = y % 18 > 12 && y > 20 && y < h - 20;
    for (let x = 0; x < w; x++) {
      const ink = line && x > 14 && x < (y % 36 > 18 ? w - 14 : w - 48);
      rows.fill(ink ? 60 : 247, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('草稿箱：AI 经 MCP 给草稿上传截图和 PDF 后，在草稿详情看缩略图、放大预览、下载 PDF；确认后附件在交易详情里', async ({ page }) => {
  await login(page);
  const acc = (await (await page.request.post('/api/accounts', { data: { name: '附件测试卡', type: 'credit', currency: 'CNY' } })).json()).data as { id: string };
  const cat = ((await (await page.request.get('/api/categories')).json()).items as { id: string; kind: string; parentId: string | null }[]).find((c) => c.kind === 'expense' && c.parentId)!;
  const { token } = await (await page.request.post('/api/mcp-tokens', { data: { name: '附件助手', scope: 'submit' } })).json() as { token: string };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await page.request.post('/mcp', {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    expect(r.status()).toBe(200);
    const text = await r.text();
    const body = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data:'))!.slice(5));
    expect(body.result.isError ?? false).toBe(false);
    return JSON.parse(body.result.content[0].text);
  };
  const date = shanghaiToday();
  const { draftIds } = await tool('submit_transaction_drafts', {
    idempotencyKey: 'e2e-attach-batch', sourceNote: '小票照片',
    items: [{ kind: 'expense', date, amount: 42, accountId: acc.id, merchantName: '附件超市', categoryId: cat.id }, { kind: 'expense', date, amount: 9, accountId: acc.id, merchantName: '无附件便利店', categoryId: cat.id }],
  }) as { draftIds: string[] };
  const png = receiptPng();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
  await tool('upload_attachment', { idempotencyKey: 'e2e-attach-png', draftId: draftIds[0], fileName: '小票.png', dataBase64: png.toString('base64') });
  await tool('upload_attachment', { idempotencyKey: 'e2e-attach-pdf', draftId: draftIds[0], fileName: '12 月账单.pdf', dataBase64: pdf.toString('base64') });

  await page.goto('/drafts?filter=ai');
  const row = page.locator('li li').filter({ hasText: '附件超市' });
  const files = row.locator('[data-attachments]');
  await expect(files).toContainText('附件（2）');
  // 没有附件的草稿不显示附件区
  await expect(page.locator('li li').filter({ hasText: '无附件便利店' }).locator('[data-attachments]')).toHaveCount(0);
  const thumb = files.getByRole('button', { name: '查看大图：小票.png' });
  await expect(thumb).toBeVisible();
  await expect.poll(() => thumb.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(120);
  await thumb.click();
  const preview = page.locator('[data-attachment-preview]');
  await expect(preview.getByRole('img', { name: '小票.png' })).toBeVisible();
  await expect.poll(() => preview.getByRole('img', { name: '小票.png' }).evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(160);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);

  // 手机：缩略图与 PDF 整行的点击区不小于 44px；放大预览用不透明底，不透出底部标签栏
  await page.setViewportSize({ width: 390, height: 844 });
  for (const el of [thumb, files.getByRole('link', { name: '下载 12 月账单.pdf' })]) {
    const box = (await el.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await thumb.click();
  await expect(preview.getByRole('img', { name: '小票.png' })).toBeVisible();
  expect(await preview.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  const link = files.getByRole('link', { name: '下载 12 月账单.pdf' });
  await expect(link).toContainText('12 月账单.pdf');
  await expect(link).toContainText(`${pdf.length} B`);
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe('12 月账单.pdf');

  // 确认后附件跟着生成的交易，在交易详情里照样能看
  await row.getByRole('button', { name: '确认入账' }).click();
  await expect(page.getByText('附件超市')).toHaveCount(0);
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^附件超市/ }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.locator('[data-attachments]')).toContainText('附件（2）');
  await expect(detail.getByRole('button', { name: '查看大图：小票.png' })).toBeVisible();
  await expect(detail.getByRole('link', { name: '下载 12 月账单.pdf' })).toBeVisible();
});

test('设置：配置 Bark（假服务器）并发送测试消息，成功与失败原因当场显示；保存后 key 不回显，可按类型开关、停用与启用', async ({ page }) => {
  // 假 Bark 服务器：记录收到的推送；fail 为 true 时按 Bark 的格式回 400
  const got: Record<string, unknown>[] = [];
  let fail = false;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      got.push({ path: req.url, ...JSON.parse(raw || '{}') });
      res.writeHead(fail ? 400 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(fail ? { code: 400, message: 'failed to get device token' } : { code: 200, message: 'success' }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const KEY = 'E2eBarkDeviceKey42';
  try {
    await login(page);
    await page.goto('/settings?section=notify');
    const card = page.locator('[data-notify]');
    await expect(card.locator('[data-bark="none"]')).toContainText('未配置');
    await expect(card.getByRole('button', { name: '发送测试消息' })).toHaveCount(0);

    await expect(card.locator('[data-bark-basic-auth]')).toContainText('暂不支持开启了 Basic Auth 的自建服务器');
    // 假服务器在 127.0.0.1：默认拒绝内网地址，原因显示在地址字段旁
    await card.getByLabel('服务器地址').fill(origin);
    await card.getByLabel(/^device key/).fill(KEY);
    await card.getByRole('button', { name: '保存' }).click();
    await expect(card.getByText(/不能用内网、本机或链路本地地址作 Bark 服务器/)).toBeVisible();
    await expect(card.locator('[data-bark="none"]')).toBeVisible();
    // 管理员到「管理」分组放行内网地址，回「通知」分组再保存（桌面一次只显示一组；切组只是隐藏，刚填的 key 还在）
    const groups = page.getByRole('navigation', { name: '设置分组' });
    await groups.getByRole('button', { name: '管理', exact: true }).click();
    await expect(card).toBeHidden();
    const allow = page.locator('[data-notify-admin]').getByRole('switch', { name: '允许内网 Bark 服务器' });
    await expect(allow).not.toBeChecked();
    await allow.click();
    await expect(allow).toBeChecked();
    await groups.getByRole('button', { name: '通知', exact: true }).click();
    await expect(card.getByLabel(/^device key/)).toHaveValue(KEY);
    await card.getByLabel('服务器地址').fill(`${origin}/`);
    await card.getByRole('button', { name: '保存' }).click();
    await expect(card.locator('[data-bark="enabled"]')).toContainText('已启用');
    // 保存后 key 输入框为空，只显示「已设置」的占位
    const keyInput = card.getByLabel(/^device key/);
    await expect(keyInput).toHaveValue('');
    await expect(keyInput).toHaveAttribute('placeholder', '已设置 · 留空不修改');
    await page.reload();
    await expect(card.locator('[data-bark="enabled"]')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(KEY);
    expect(await keyInput.inputValue()).toBe('');

    await card.getByRole('button', { name: '发送测试消息' }).click();
    await expect(card.locator('[data-bark-test] [data-result="ok"]')).toContainText('测试消息已发送');
    expect(got.at(-1)).toMatchObject({ path: '/push', device_key: KEY, group: '账单订阅' });

    fail = true;
    await card.getByRole('button', { name: '发送测试消息' }).click();
    await expect(card.locator('[data-bark-test] [data-result="failed"]')).toContainText('测试消息发送失败：服务器返回 400（failed to get device token）');
    // 测试失败不计入连续失败，渠道仍是已启用
    await expect(card.locator('[data-bark="enabled"]')).toBeVisible();

    // 按类型开关只列订阅的 3 类与汇率拉取失败、备份失败（管理员）
    await expect(card.locator('[data-bark-types] [role="switch"]')).toHaveCount(5);
    await expect(card.locator('[data-bark-types]')).not.toContainText(/金额变化|宽限期|可能漏扣|还款日|余额校准/);
    // 按类型开关：点整行就能切换（手机上点击区 ≥44px）
    const autoPosted = card.getByRole('switch', { name: '订阅自动记账' });
    await expect(autoPosted).toBeChecked();
    await card.locator('[data-bark-types] label').filter({ hasText: '订阅自动记账' }).click();
    await expect(autoPosted).not.toBeChecked();
    // 关闭态轨道与所在背景的非文字对比度 ≥3:1，浅色、深色各量一次：取实际计算色，从根到开关逐层把底色按
    // 「自身及祖先 opacity 之积」叠到画布上（祖先降透明度会算进去），有无轨道两次合成色相比
    // 先等过渡动画结束再量，免得量到降透明度之前的中间帧
    const offContrast = (sw: Locator, dark: boolean) => sw.evaluate(async (el, d) => {
      document.documentElement.classList.toggle('dark', d);
      await Promise.all(document.getAnimations().map((x) => x.finished.catch(() => undefined)));
      const chain: Element[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
      const ctx = document.createElement('canvas').getContext('2d')!;
      const pixel = (upto: number) => {
        ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1, 1);
        let o = 1;
        for (const n of chain.slice(0, upto)) {
          const cs = getComputedStyle(n);
          o *= Number(cs.opacity);
          ctx.globalAlpha = o; ctx.fillStyle = cs.backgroundColor; ctx.fillRect(0, 0, 1, 1);
        }
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      const lum = (c: number[]) => {
        const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const [a, b] = [lum(pixel(chain.length)), lum(pixel(chain.length - 1))];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }, dark);
    expect(await offContrast(autoPosted, false)).toBeGreaterThanOrEqual(3);
    expect(await offContrast(autoPosted, true)).toBeGreaterThanOrEqual(3);
    await offContrast(autoPosted, false);
    expect(((await (await page.request.get('/api/notify')).json()).channels.bark.types as Record<string, boolean>)['auto-posted']).toBe(false);
    await expect(card.getByRole('switch', { name: '备份失败（仅管理员）' })).toBeVisible();

    await card.getByRole('button', { name: '停用' }).click();
    await expect(card.locator('[data-bark="disabled"]')).toContainText('配置和提醒类型都保留');
    await expect(card.locator('[data-bark-types]')).toContainText('渠道已停用，以下设置暂不生效');
    await expect(card.locator('[data-bark-types][data-inactive]')).toHaveCount(1);
    // 渠道停用时开关仍可改，关闭态边界照样清楚（只淡化文字，不淡化开关）
    expect(await offContrast(autoPosted, false)).toBeGreaterThanOrEqual(3);
    expect(await offContrast(autoPosted, true)).toBeGreaterThanOrEqual(3);
    await offContrast(autoPosted, false);
    await card.getByRole('button', { name: '启用' }).click();
    await expect(card.locator('[data-bark="enabled"]')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await card.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const row = await card.locator('[data-bark-types] label').first().boundingBox();
    expect(row!.height).toBeGreaterThanOrEqual(44);
    await page.setViewportSize({ width: 1440, height: 900 });
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('设置：管理员未配置 Telegram 机器人时，管理区显示未配置，用户的 Telegram 卡片说明原因且没有绑定按钮', async ({ page }) => {
  await login(page);
  await page.goto('/settings?section=admin');
  const admin = page.locator('[data-telegram-admin]');
  await expect(admin).toHaveAttribute('data-telegram-admin', 'none');
  await expect(admin).toContainText('未配置');
  await expect(admin.getByLabel(/^bot token/)).toHaveValue('');
  await expect(admin.getByRole('button', { name: '保存' })).toBeDisabled();
  await expect(admin.getByRole('button', { name: '测试连接' })).toHaveCount(0);
  // 格式不对的 token 不发请求，原因显示在字段旁
  await admin.getByLabel(/^bot token/).fill('not-a-token');
  await admin.getByRole('button', { name: '保存' }).click();
  await expect(admin.getByText(/bot token 的格式不对/)).toBeVisible();

  await page.getByRole('navigation', { name: '设置分组' }).getByRole('button', { name: '通知', exact: true }).click();
  const card = page.locator('[data-notify] [data-telegram]');
  await expect(card).toHaveAttribute('data-telegram', 'no-bot');
  await expect(card).toContainText('管理员尚未配置 Telegram 机器人');
  await expect(card.getByRole('button')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await admin.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('记一笔：来源处的迷你玻璃卡写着当前来源名称，换来源跟着换；保存时刷卡，失败回到原位并照常报错，成功照常关闭；减少动效时不位移只淡入淡出', async ({ page }) => {
  await login(page);
  const acc = async (name: string) => expect((await page.request.post('/api/accounts', { data: { name, type: 'credit', currency: 'CNY' } })).ok()).toBe(true);
  await acc('刷卡测试招行卡');
  await acc('刷卡测试花呗');
  await page.getByRole('button', { name: '记一笔' }).first().click();
  const dialog = page.getByRole('dialog');
  const card = dialog.locator('[data-source-card]');
  await pick(dialog.getByLabel('付款来源'), '刷卡测试招行卡');
  await expect(card).toContainText('刷卡测试招行卡');
  await pick(dialog.getByLabel('付款来源'), '刷卡测试花呗');
  await expect(card).toContainText('刷卡测试花呗');
  await expect(card).not.toContainText('刷卡测试招行卡');

  // 卡片上正在跑的动画（不含一直流动的光泽 CSS 动画）：是否让整张卡位移、时长
  const cardAnims = () => card.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSAnimation)).map((a) => ({
    moves: (a.effect as KeyframeEffect).target === el && (a.effect as KeyframeEffect).getKeyframes().some((k) => k.transform !== undefined && k.transform !== 'none'),
    duration: Number(a.effect!.getTiming().duration),
  })));
  await expect.poll(async () => (await cardAnims()).length).toBe(0);
  // 保存失败（金额为 0）：点下去卡片立即刷卡；报错照常显示，卡片回到原位
  await dialog.getByLabel('金额').fill('0');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect.poll(async () => (await cardAnims()).some((a) => a.moves), { timeout: 300 }).toBe(true);
  await expect(dialog.getByRole('alert').filter({ hasText: '金额要大于 0' })).toBeVisible();
  await expect.poll(async () => (await cardAnims()).length).toBe(0);
  expect(await card.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  const box = (await card.boundingBox())!;

  // 减少动效：刷卡没有位移，只做 ≤200ms 的淡入淡出
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect.poll(async () => (await cardAnims()).length, { timeout: 300 }).toBeGreaterThan(0);
  const rm = await cardAnims();
  expect(rm.every((a) => !a.moves && a.duration <= 200)).toBe(true);
  await expect.poll(async () => (await cardAnims()).length).toBe(0);
  expect(await card.boundingBox()).toEqual(box);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // 保存成功：对话框照常立即关闭，不改成连续记账
  await dialog.getByLabel('金额').fill('18');
  await dialog.getByLabel('商户').fill('刷卡测试便利店');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('已记一笔支出：刷卡测试便利店 ¥18.00')).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // 手机：迷你卡完整在对话框内，无横向滚动；默认状态下「保存」「取消」不用滚动就在首屏
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('nav[aria-label="主导航"]').last().getByRole('button', { name: '记一笔' }).click();
  await expect(card).toBeVisible();
  await expect(dialog.getByRole('button', { name: '保存' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: '取消' })).toBeInViewport({ ratio: 1 });
  const cb = (await card.boundingBox())!;
  expect(cb.x).toBeGreaterThanOrEqual(0);
  expect(cb.x + cb.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('草稿箱：确认成功后行飞进页头「已入账 N 条」计数，单条、整批、确认全部都累加；确认失败不飞不计数；动画中可点别的草稿；离开页面清零；减少动效时不飞直接更新', async ({ page }) => {
  await login(page);
  const acc = (await (await page.request.post('/api/accounts', { data: { name: '飞入测试卡', type: 'credit', currency: 'CNY' } })).json()).data as { id: string };
  const cat = ((await (await page.request.get('/api/categories')).json()).items as { id: string; kind: string; parentId: string | null }[]).find((c) => c.kind === 'expense' && c.parentId)!;
  const { token } = await (await page.request.post('/api/mcp-tokens', { data: { name: '飞入助手', scope: 'submit' } })).json() as { token: string };
  const submit = async (idempotencyKey: string, items: Record<string, unknown>[]) => {
    const r = await page.request.post('/mcp', {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'submit_transaction_drafts', arguments: { idempotencyKey, sourceNote: '飞入测试', items } } },
    });
    expect(r.status()).toBe(200);
  };
  const date = shanghaiToday();
  const item = (merchantName: string, amount: number) => ({ kind: 'expense', date, amount, accountId: acc.id, merchantName, categoryId: cat.id });
  await submit('e2e-fly-single', [item('飞入单条', 11)]);
  await submit('e2e-fly-conflict', [item('飞入冲突', 7)]);
  await submit('e2e-fly-discard', [item('飞入丢弃', 9)]);
  await submit('e2e-fly-batch', [item('飞入面包', 12.5), item('飞入咖啡', 30), item('飞入书店', 45)]);
  await submit('e2e-fly-race', [item('飞入同批丢弃', 77.7)]);

  await page.goto('/drafts');
  const row = (name: string) => page.locator('li').filter({ hasText: name }).last();
  const pill = page.locator('[data-booked]');
  // 记下飞向计数的金额小胶囊出现过几个
  const chips = () => page.evaluate(() => (window as unknown as { __chips: number }).__chips);
  await page.evaluate(() => {
    const w = window as unknown as { __chips: number };
    w.__chips = 0;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches('[data-fly-chip]')) w.__chips++; }).observe(document.body, { childList: true });
  });
  await expect(row('飞入单条')).toBeVisible();
  // 还没确认过：不显示计数胶囊
  await expect(pill).toHaveCount(0);

  // 单条确认：金额小胶囊飞向计数，计数变成 1
  await row('飞入单条').getByRole('button', { name: '确认入账' }).click();
  await expect.poll(chips).toBeGreaterThan(0);
  await expect(pill).toHaveText('已入账 1 条');
  await expect(row('飞入单条')).toHaveCount(0);

  // 确认失败（服务端以冲突拒绝）：不飞、不计数，草稿留在原处并照常报错
  const before = await chips();
  await page.route('**/api/drafts/*/confirm', (route) => route.fulfill({ status: 409, json: { ok: false, message: '这条草稿刚被改过，请刷新后再确认' } }));
  await row('飞入冲突').getByRole('button', { name: '确认入账' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '这条草稿刚被改过，请刷新后再确认' })).toBeVisible();
  await page.unroute('**/api/drafts/*/confirm');
  await expect(row('飞入冲突')).toBeVisible();
  await expect(pill).toHaveText('已入账 1 条');
  expect(await chips()).toBe(before);

  // 整批确认：按整批算；小胶囊还在飞时就能点别的草稿的按钮（丢弃不计数）
  const batchBtn = page.locator('[data-ai-batch]').filter({ hasText: '这一批 3 条' }).getByRole('button', { name: /^确认这批 \d+ 条没问题的/ });
  const nb = Number(/确认这批 (\d+) 条/.exec((await batchBtn.textContent()) ?? '')![1]);
  expect(nb).toBeGreaterThan(0);
  await batchBtn.click();
  await expect.poll(chips).toBeGreaterThan(before);
  await row('飞入丢弃').getByRole('button', { name: '丢弃' }).click();
  await expect(row('飞入丢弃')).toHaveCount(0);
  await expect(page.getByText('飞入面包')).toHaveCount(0);
  await expect(pill).toHaveText(`已入账 ${1 + nb} 条`);

  // 确认全部进行中丢弃其中一条：两者在同一次列表刷新里消失，被丢弃的那条走原来的收起，不飞、不计数。
  // 先扣住确认请求与列表刷新，丢弃成功后再放行确认，最后放行刷新
  const label = await page.getByRole('button', { name: /^批量确认 \d+ 条没问题的/ }).textContent();
  const n = Number(/批量确认 (\d+) 条/.exec(label ?? '')![1]);
  expect(n).toBeGreaterThan(1);
  await page.evaluate(() => {
    const w = window as unknown as { __raceChip: boolean };
    w.__raceChip = false;
    new MutationObserver((ms) => { for (const m of ms) for (const x of m.addedNodes) if (x instanceof HTMLElement && x.matches('[data-fly-chip]') && x.textContent?.includes('77.70')) w.__raceChip = true; }).observe(document.body, { childList: true });
  });
  let releaseList!: () => void;
  const listGate = new Promise<void>((r) => { releaseList = r; });
  let releaseConfirm!: () => void;
  const confirmGate = new Promise<void>((r) => { releaseConfirm = r; });
  await page.route(/\/api\/drafts(\?|$)/, async (route) => { await listGate; await route.continue(); });
  await page.route('**/api/drafts/confirm-all', async (route) => { await confirmGate; await route.continue(); });
  await page.getByRole('button', { name: /^批量确认 \d+ 条没问题的/ }).click();
  const discarded = page.waitForResponse((r) => /\/api\/drafts\/[^/]+\/discard$/.test(r.url()));
  await row('飞入同批丢弃').getByRole('button', { name: '丢弃' }).click();
  expect((await discarded).ok()).toBe(true);
  const confirmed = page.waitForResponse('**/api/drafts/confirm-all');
  releaseConfirm();
  expect((await confirmed).ok()).toBe(true);
  releaseList();
  await expect(row('飞入同批丢弃')).toHaveCount(0);
  await expect(pill).toHaveText(`已入账 ${1 + nb + n - 1} 条`);
  expect(await page.evaluate(() => (window as unknown as { __raceChip: boolean }).__raceChip)).toBe(false);
  await page.unroute(/\/api\/drafts(\?|$)/);
  await page.unroute('**/api/drafts/confirm-all');

  // 离开页面后计数清零
  await page.locator('[data-nav="transactions"]').filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: '交易' })).toBeVisible();
  await page.locator('[data-nav="drafts"]').filter({ visible: true }).first().click();
  await expect(page.getByText(/条待确认 · 确认后才会入账/)).toBeVisible();
  await expect(pill).toHaveCount(0);

  // 减少动效：没有飞行与回弹，行一消失计数就已经更新（不等飞行与滚动）
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await submit('e2e-fly-rm', [item('飞入减少动效', 5)]);
  await page.reload();
  await page.evaluate(() => {
    const w = window as unknown as { __chips: number };
    w.__chips = 0;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches('[data-fly-chip]')) w.__chips++; }).observe(document.body, { childList: true });
  });
  await row('飞入减少动效').getByRole('button', { name: '确认入账' }).click();
  await expect(row('飞入减少动效')).toHaveCount(0);
  await expect(pill).toHaveText('已入账 1 条', { timeout: 300 });
  expect(await pill.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await chips()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

test('订阅图标：生产 CSP 允许 HTTPS 图片，失败后回退矢量图', async ({ page }) => {
  await login(page);
  const accounts = await (await page.request.get('/api/accounts')).json();
  const accountId = accounts.items[0].id;
  const valid = 'https://icon.example.test/valid.png';
  const broken = 'https://icon.example.test/broken.png';
  await page.route(valid, route => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZtEAAAAASUVORK5CYII=', 'base64') }));
  await page.route(broken, route => route.abort());
  for (const [name, url] of [['外链图标有效', valid], ['ChatGPT 外链失效', broken]]) {
    expect((await page.request.post('/api/subscriptions', { data: { name, icon: `url:${url}`, amount: 100, currency: 'CNY', accountId, startDate: shanghaiToday(), cycle: { unit: 'month', every: 1 }, autoPost: false } })).ok()).toBe(true);
  }
  await page.goto('/subscriptions');
  const good = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: '外链图标有效', exact: true }) });
  await good.scrollIntoViewIfNeeded();
  await expect(good.locator('img')).toBeVisible();
  await expect.poll(() => good.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0 && getComputedStyle(image).opacity === '1')).toBe(true);
  await expect(good.locator('img')).toHaveAttribute('referrerpolicy', 'no-referrer');
  const failed = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'ChatGPT 外链失效', exact: true }) });
  await failed.scrollIntoViewIfNeeded();
  await expect(failed.locator('img')).toHaveCount(0);
  await expect(failed.locator('span[aria-hidden] > svg')).toBeVisible();
});
