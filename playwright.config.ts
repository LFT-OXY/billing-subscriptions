import { defineConfig, devices } from '@playwright/test';

// 端到端：对构建好的服务（pnpm build）跑，临时数据目录，每次从空库开始
const PORT = 8791;
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 30_000,
  use: { baseURL: `http://127.0.0.1:${PORT}`, colorScheme: 'light', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node -e "require('node:fs').rmSync('.e2e-data',{recursive:true,force:true})" && node dist-server/server/index.js`,
    url: `http://127.0.0.1:${PORT}/api/setup`,
    env: { DATA_DIR: '.e2e-data', SCHEDULER: 'false', PORT: String(PORT), HOST: '127.0.0.1', LOG_LEVEL: 'silent' },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
