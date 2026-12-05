// 开发用：把原型的合成演示数据写进一个数据库文件，用于本地查看与截图。不要对生产数据目录运行。
// 用法：DATA_DIR=./data-demo pnpm tsx scripts/demo-seed.ts
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../server/db/index.ts';
import { users } from '../server/db/schema.ts';
import { createSeedEnv } from '../tests/fixtures/prototype-seed.ts';

const dir = path.resolve(process.env.DATA_DIR ?? './data-demo');
mkdirSync(dir, { recursive: true });
const db = openDatabase(path.join(dir, 'billing.db'));
if (db.select().from(users).all().length) {
  console.error('数据库里已经有账号，演示数据只写入空库');
  process.exit(1);
}
const today = process.env.DEMO_TODAY ?? new Date().toISOString().slice(0, 10);
const env = createSeedEnv({ db, username: 'demo', password: 'demo password 123', role: 'admin' }, '2026-12-05');
env.clock.set(today);
env.ledger.runDaily();
db.update(users).set({ onboardedAt: new Date().toISOString() }).run();
console.log(`演示数据已写入 ${dir}（账号 demo / demo password 123）`);
