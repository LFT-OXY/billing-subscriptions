import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';

const ADMIN = { username: 'admin', password: 'admin password 123' };
const scripts = '**/assets/*.js';
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' });
const subscriptions = (page: Page) => nav(page).getByRole('link', { name: '订阅' }).click();
const quickAdd = (page: Page) => page.getByRole('button', { name: '记一笔' }).click();

test.beforeEach(async ({ page }) => {
  const setup = z.object({ needsSetup: z.boolean() }).parse(await (await page.request.get('/api/setup')).json());
  if (setup.needsSetup) {
    expect((await page.request.post('/api/setup', { data: ADMIN })).ok()).toBe(true);
    expect((await page.request.post('/api/me/onboarded')).ok()).toBe(true);
  } else {
    expect((await page.request.post('/api/auth/login', { data: ADMIN })).ok()).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '总览' })).toBeVisible();
});

// 只数整页请求，切换前端路由不算刷新。
function trackReloads(page: Page) {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) paths.push(new URL(request.url()).pathname);
  });
  return paths;
}

for (const [action, open, path, heading] of [
  ['切到订阅页', subscriptions, '/subscriptions', '订阅'],
  ['打开记一笔', quickAdd, '/', '总览'],
] as const) {
  test(`旧版脚本失效：${action}时刷新一次，停在${heading}`, async ({ page }) => {
    const response = await page.request.get('/');
    await page.route(scripts, (route) => route.fulfill({ response }), { times: 1 });
    const reloads = trackReloads(page);
    await open(page);
    await expect.poll(() => reloads).toEqual([path]);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(nav(page)).toBeVisible();
    await expect(page).toHaveURL(path);
    expect(reloads).toHaveLength(1);
  });
}

test('刷新后订阅脚本仍失效：保留导航并显示重试，不循环刷新', async ({ page }) => {
  const response = await page.request.get('/');
  await page.route('**/assets/Subscriptions-*.js', (route) => route.fulfill({ response }));
  const reloads = trackReloads(page);
  await subscriptions(page);
  await expect(page.getByRole('main').getByRole('button', { name: '重试' })).toBeVisible();
  await expect(nav(page)).toBeVisible();
  expect(reloads).toEqual(['/subscriptions']);
});

test('离线切到订阅页：导航仍可用，恢复网络后点重试加载目标页', async ({ page }) => {
  await page.route(scripts, (route) => route.abort('internetdisconnected'));
  const reloads = trackReloads(page);
  await subscriptions(page);
  const error = page.getByRole('main').getByRole('alert');
  await expect(error).toContainText('没能加载这部分内容');
  await expect(error).toContainText('可能是网络中断或服务正在重启。');
  await expect(nav(page)).toBeVisible();
  expect(reloads).toHaveLength(0);
  await page.unroute(scripts);
  await error.getByRole('button', { name: '重试' }).click();
  await expect(page.getByRole('heading', { name: '订阅', exact: true })).toBeVisible();
  expect(reloads).toEqual(['/subscriptions']);
});

test('离线打开记一笔：只在对话框内提示失败，关闭后仍能看总览', async ({ page }) => {
  await page.route(scripts, (route) => route.abort('internetdisconnected'));
  await quickAdd(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('没能加载这部分内容');
  await expect(dialog.getByRole('button', { name: '重试' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: '总览' })).toBeVisible();
});

for (const label of ['账号菜单', '提醒']) {
  test(`离线打开${label}：保留当前页面并提示网络错误`, async ({ page }) => {
    await page.route(scripts, (route) => route.abort('internetdisconnected'));
    const reloads = trackReloads(page);
    const button = page.getByRole('button', { name: label });
    await button.hover();
    await button.click({ delay: 100 });
    await expect(page.getByRole('alert')).toHaveText('连不上服务，请检查网络后重试');
    await expect(nav(page)).toBeVisible();
    expect(reloads).toHaveLength(0);
  });
}
