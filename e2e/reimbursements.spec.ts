import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { z } from 'zod';
import { reimbursementListSchema, reimbursementSchema, type ReimbursementInput } from '../shared/reimbursements.ts';

const ADMIN = { username: 'admin', password: 'admin password 123' };
const resultSchema = z.object({ data: reimbursementSchema });
const defaultInput: ReimbursementInput = { title: '上海出差', purpose: 'travel', amount: 12345, submittedOn: '2026-12-01', note: '高铁和酒店' };

test.beforeEach(async ({ page, request }) => {
  const setup = z.object({ needsSetup: z.boolean() }).parse(await (await request.get('/api/setup')).json());
  if (setup.needsSetup) expect((await request.post('/api/setup', { data: ADMIN })).ok()).toBe(true);
  expect((await request.post('/api/auth/login', { data: ADMIN })).ok()).toBe(true);
  const member = { username: `reimb_${randomUUID().replaceAll('-', '').slice(0, 16)}`, password: 'reimbursement member 123' };
  expect((await request.post('/api/admin/users', { data: member })).ok()).toBe(true);
  expect((await page.request.post('/api/auth/login', { data: member })).ok()).toBe(true);
  expect((await page.request.post('/api/me/onboarded')).ok()).toBe(true);
  expect((await page.request.put('/api/me/settings', { data: { reduceMotion: true } })).ok()).toBe(true);
});

async function pick(trigger: Locator, option: string) {
  await trigger.click();
  await trigger.page().getByRole('option', { name: option, exact: true }).click();
}
async function enable(page: Page) {
  await page.goto('/settings?section=personal');
  const toggle = page.getByRole('switch', { name: '公司报销', exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.getByRole('link', { name: '打开公司报销', exact: true }).click();
  await expect(page.getByRole('heading', { name: '公司报销', exact: true })).toBeVisible();
}
async function create(page: Page, changes: Partial<ReimbursementInput> = {}) {
  const response = await page.request.post('/api/reimbursements', { data: { ...defaultInput, ...changes } });
  expect(response.ok()).toBe(true);
  return resultSchema.parse(await response.json()).data;
}
const row = (page: Page, title: string) => page.getByRole('list', { name: '公司报销', exact: true }).getByRole('listitem').filter({ has: page.getByRole('button', { name: `编辑「${title}」`, exact: true }) });
const summary = (page: Page) => page.getByRole('region', { name: '全部报销汇总' });
async function personalSnapshot(page: Page) {
  return Promise.all(['/api/transactions', '/api/accounts', '/api/categories', '/api/subscriptions', '/api/overview', '/api/stats/trend?range=12m'].map(async (url) => {
    const response = await page.request.get(url);
    expect(response.ok(), url).toBe(true);
    return response.json();
  }));
}
async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    viewport: innerWidth,
    scroll: document.documentElement.scrollWidth,
    elements: [...document.querySelectorAll('main *')].flatMap((el) => {
      const rect = el.getBoundingClientRect();
      return rect.right > innerWidth + 1 ? [{ tag: el.tagName, className: el.className, right: rect.right, text: el.textContent?.slice(0, 80) }] : [];
    }).slice(0, 12),
  }));
  expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.viewport);
  const list = page.getByRole('list', { name: '公司报销', exact: true });
  if (await list.count()) expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), '报销列表没有横向溢出').toBe(true);
}

test('公司报销：默认关闭、设置入口、增改校验、到账撤销、筛选、删除确认，不改变个人账本', async ({ page }, testInfo) => {
  const accountResponse = await page.request.post('/api/accounts', { data: { name: '个人现金', type: 'cash', currency: 'CNY' } });
  const account = z.object({ data: z.object({ id: z.string() }) }).parse(await accountResponse.json()).data;
  expect((await page.request.post('/api/transactions', { data: { kind: 'expense', amount: 1234, date: '2026-12-01', accountId: account.id, merchantName: '个人消费' } })).ok()).toBe(true);
  const before = await personalSnapshot(page);
  await page.goto('/settings?section=personal');
  await expect(page.getByRole('link', { name: '公司报销', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '打开公司报销', exact: true })).toHaveCount(0);
  await enable(page);
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '公司报销', exact: true })).toBeVisible();
  await expect(page.getByText('还没有报销记录', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加报销', exact: true }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('报销事项').fill('上海出差');
  await pick(dialog.getByRole('combobox', { name: '报销用途' }), '出差');
  await dialog.getByLabel('申请金额（人民币元）').fill('0');
  await dialog.getByLabel('提交日期').fill('2026-12-01');
  await dialog.getByLabel('备注').fill('高铁和酒店');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog.getByText('申请金额必须大于零', { exact: true })).toBeVisible();
  await dialog.getByLabel('申请金额（人民币元）').fill('123.45');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, '上海出差')).toContainText('123.45');
  await expect(summary(page)).toContainText('123.45');
  expect(await personalSnapshot(page)).toEqual(before);

  await row(page, '上海出差').getByRole('button', { name: '编辑「上海出差」' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('报销事项').fill('服务器续费');
  await pick(dialog.getByRole('combobox', { name: '报销用途' }), '服务器');
  await dialog.getByLabel('申请金额（人民币元）').fill('200.01');
  await dialog.getByLabel('备注').fill('cloud invoice 001');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, '服务器续费')).toContainText('200.01');
  await expect(row(page, '服务器续费')).toContainText('2026-12-01 提交');
  await page.getByRole('button', { name: '标记「服务器续费」已到账' }).click();
  await expect(row(page, '服务器续费')).toHaveCount(0);
  await page.getByRole('radio', { name: '已到账', exact: true }).click();
  await expect(row(page, '服务器续费')).toContainText('标记到账');
  await expect(summary(page)).toContainText('200.01');
  expect(await personalSnapshot(page)).toEqual(before);
  await row(page, '服务器续费').getByRole('button', { name: '管理「服务器续费」' }).click();
  await page.getByRole('menuitem', { name: '撤销到账标记' }).click();
  await expect(row(page, '服务器续费')).toHaveCount(0);
  await page.getByRole('radio', { name: '全部', exact: true }).click();
  await expect(row(page, '服务器续费')).toContainText('未到账');
  await page.getByRole('searchbox', { name: '搜索报销' }).fill('INVOICE');
  await expect(row(page, '服务器续费')).toBeVisible();
  await pick(page.getByRole('combobox', { name: '报销用途' }), '打车');
  await expect(page.getByText('没有符合条件的报销', { exact: true })).toBeVisible();
  await expect(summary(page)).toContainText('200.01');
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(row(page, '服务器续费')).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('reimbursements-desktop.png'), fullPage: true });
  await row(page, '服务器续费').getByRole('button', { name: '管理「服务器续费」' }).click();
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('个人账单不受影响');
  await page.getByRole('alertdialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(row(page, '服务器续费')).toBeVisible();
  await row(page, '服务器续费').getByRole('button', { name: '管理「服务器续费」' }).click();
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByText('还没有报销记录', { exact: true })).toBeVisible();
  expect(await personalSnapshot(page)).toEqual(before);
});

for (const width of [390, 320]) {
  test(`公司报销：${width}px 手机入口、表单、关闭直达隐藏、重开保留数据且无横向溢出`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await enable(page);
    const title = '加班打车' + 'LongCompanyReimbursement'.repeat(4);
    await page.getByRole('button', { name: '添加报销', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('报销事项').fill(title);
    await dialog.getByLabel('申请金额（人民币元）').fill('987654321.99');
    await dialog.getByLabel('备注').fill('订单号' + 'DIDI1234567890'.repeat(20));
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`reimbursements-form-${width}.png`), fullPage: true });
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, title)).toBeVisible();
    await noOverflow(page);
    const nav = page.getByRole('navigation', { name: '主导航' });
    await expect(nav.getByRole('link')).toHaveCount(4);
    await expect(nav.getByRole('link', { name: '公司报销', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '账号菜单', exact: true }).click();
    await page.getByRole('menuitem', { name: '公司报销', exact: true }).click();
    await expect(page).toHaveURL(/\/reimbursements$/);
    await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0);
    await expect(page.getByRole('status')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`reimbursements-stress-${width}.png`), fullPage: true });
    const before = reimbursementListSchema.parse(await (await page.request.get('/api/reimbursements')).json());
    await page.goto('/settings?section=personal');
    const toggle = page.getByRole('switch', { name: '公司报销', exact: true });
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByRole('link', { name: '打开公司报销', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '账号菜单', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: '公司报销', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto('/reimbursements');
    await expect(page).toHaveURL(/\/settings\?section=personal$/);
    await expect(page.getByRole('heading', { name: '公司报销', exact: true })).toHaveCount(0);
    expect((await page.request.get('/api/reimbursements')).status()).toBe(403);
    await enable(page);
    await expect(row(page, title)).toBeVisible();
    expect(reimbursementListSchema.parse(await (await page.request.get('/api/reimbursements')).json())).toEqual(before);
    await noOverflow(page);
    await row(page, title).getByRole('button', { name: `编辑「${title}」`, exact: true }).click();
    await dialog.getByLabel('报销事项').fill('12 月加班打车');
    await dialog.getByLabel('申请金额（人民币元）').fill('123.45');
    await dialog.getByLabel('备注').fill('滴滴订单，已提交公司');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, '12 月加班打车')).toContainText('123.45');
    await expect(page.getByRole('status')).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`reimbursements-mobile-${width}.png`), fullPage: true });
  });
}

test('公司报销：到账刷新完成前禁止重复操作，旧版本编辑明确提示并刷新，不失效个人账本缓存', async ({ page }) => {
  await enable(page);
  const item = await create(page);
  await page.goto('/reimbursements?status=all');
  const mark = page.getByRole('button', { name: '标记「上海出差」已到账' });
  await expect(mark).toBeEnabled();
  let enter = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const requests: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.route('**/api/reimbursements?**', async (route) => {
    const response = await route.fetch();
    enter();
    await held;
    await route.fulfill({ response });
  });
  try {
    await mark.click();
    await entered;
    await expect(mark).toBeDisabled();
    await mark.evaluate((el) => { if (el instanceof HTMLButtonElement) el.click(); });
    expect(requests.filter((request) => request.endsWith('/paid'))).toHaveLength(1);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect(row(page, item.title)).toContainText('标记到账');
  expect(requests.filter((request) => !request.includes('/api/reimbursements'))).toEqual([]);
  await row(page, item.title).getByRole('button', { name: '编辑「上海出差」' }).click();
  const current = reimbursementListSchema.parse(await (await page.request.get('/api/reimbursements')).json()).items[0];
  expect((await page.request.put(`/api/reimbursements/${item.id}`, { data: { ...defaultInput, title: '其他页面已修改', version: current.version } })).ok()).toBe(true);
  await page.getByRole('dialog').getByLabel('报销事项').fill('过期编辑');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('这张报销单已被修改，请刷新后重试', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row(page, '其他页面已修改')).toBeVisible();
  await expect(row(page, '过期编辑')).toHaveCount(0);
});

test('公司报销：开关在设置刷新完成前禁用，不使用旧值重复切换', async ({ page }) => {
  await page.goto('/settings?section=personal');
  const toggle = page.getByRole('switch', { name: '公司报销', exact: true });
  await expect(toggle).toBeEnabled();
  let enter = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch();
    enter();
    await held;
    await route.fulfill({ response });
  });
  try {
    await toggle.click();
    await entered;
    await expect(toggle).toBeDisabled();
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();
  await expect(page.getByRole('link', { name: '打开公司报销', exact: true })).toBeVisible();
});

test('公司报销：历史分页不重复，状态用途备注筛选不改变全局汇总', async ({ page }) => {
  expect((await page.request.put('/api/me/settings', { data: { reimbursementsEnabled: true } })).ok()).toBe(true);
  for (let index = 0; index < 103; index++) {
    const item = await create(page, { title: `历史报销 ${String(index).padStart(3, '0')}`, amount: 100, note: index === 0 ? '唯一备注' : '', purpose: index === 0 ? 'taxi' : 'travel' });
    if (index === 0) expect((await page.request.post(`/api/reimbursements/${item.id}/paid`, { data: { version: item.version } })).ok()).toBe(true);
  }
  await page.goto('/reimbursements');
  await expect(page.getByText('已显示 100 单', { exact: true })).toBeVisible();
  await expect(summary(page)).toContainText('102.00');
  await expect(summary(page)).toContainText('1.00');
  await page.getByRole('button', { name: '加载更多', exact: true }).click();
  await expect(page.getByText('已显示 102 单', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '加载更多', exact: true })).toHaveCount(0);
  const titles = await page.getByRole('list', { name: '公司报销', exact: true }).getByRole('listitem').locator('button').filter({ hasText: '历史报销' }).allTextContents();
  expect(titles).toHaveLength(102);
  expect(new Set(titles).size).toBe(102);
  await page.getByRole('radio', { name: '已到账', exact: true }).click();
  await expect(row(page, '历史报销 000')).toBeVisible();
  await pick(page.getByRole('combobox', { name: '报销用途' }), '打车');
  await page.getByRole('searchbox', { name: '搜索报销' }).fill('唯一备注');
  await expect(page.getByText('已显示 1 单', { exact: true })).toBeVisible();
  await page.reload();
  await expect(row(page, '历史报销 000')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '搜索报销' })).toHaveValue('唯一备注');
  await expect(summary(page)).toContainText('102.00');
  await expect(summary(page)).toContainText('1.00');
});
