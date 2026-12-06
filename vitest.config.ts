import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  // 与 vite.config.ts 相同的路径别名，测试可直接导入 src/ 下的组件
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@shared': path.resolve(import.meta.dirname, 'shared'),
    },
  },
  test: { include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'tests/**/*.test.ts'], environment: 'node' },
});
