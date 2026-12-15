import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// 每次运行使用独立临时库，worker 继承目录，不接触已有 .e2e-data。
const PORT = Number(process.env.BILLING_E2E_PORT ?? 8791);
const DATA_DIR = process.env.BILLING_E2E_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'billing-e2e-'));
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 30_000,
  use: { baseURL: `http://127.0.0.1:${PORT}`, colorScheme: 'light', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'node dist-server/server/index.js',
    url: `http://127.0.0.1:${PORT}/api/setup`,
    env: { DATA_DIR, SCHEDULER: 'false', PORT: String(PORT), HOST: '127.0.0.1', LOG_LEVEL: 'silent' },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
