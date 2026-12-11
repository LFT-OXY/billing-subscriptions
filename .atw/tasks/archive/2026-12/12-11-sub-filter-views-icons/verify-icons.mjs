import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ args: ['--use-mock-keychain', '--password-store=basic'] });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:5174/dev/subscription-icons.html');
  await page.waitForFunction(() => document.querySelector('[data-image-fallback]')?.querySelectorAll('svg').length === 3 && document.querySelector('[data-image-fallback]')?.querySelectorAll('img').length === 0);
  assert.equal(await page.locator('[data-image-fallback] svg').count(), 3);
  assert.equal(await page.locator('[data-image-fallback] img').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  console.log('PASS: 三种失败图标全部回退 SVG，没有残留图片，无横向溢出');
} finally { await browser.close(); }
