import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/index.ts';
import { createApp } from './http/app.ts';
import { createScheduler } from './jobs/scheduler.ts';
import { logger } from './logger.ts';
import { msg } from './services/messages.ts';

const config = loadConfig();
mkdirSync(config.dataDir, { recursive: true });
const db = openDatabase(config.dbFile);
const now = () => new Date();
const app = createApp({ db, config, now });

// 前端静态文件；其余路径回退到 index.html（单页应用）
const relRoot = path.relative(process.cwd(), config.webDir) || '.';
app.use('/assets/*', serveStatic({ root: relRoot }));
app.use('/favicon.svg', serveStatic({ root: relRoot }));
app.use('/icons/*', serveStatic({ root: relRoot }));
app.use('/manifest.webmanifest', serveStatic({ root: relRoot }));
app.get('*', async (c) => {
  if (c.req.path.startsWith('/api/')) return c.notFound();
  try {
    return c.html(await readFile(path.join(config.webDir, 'index.html'), 'utf8'));
  } catch {
    return c.text(msg.webNotBuilt, 503);
  }
});

if (config.scheduler) createScheduler({ db, dataDir: config.dataDir, now, fxSource: config.fxSource, publicOrigin: config.publicOrigin }).start();
serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  logger.info('listening', { port: info.port, dataDir: config.dataDir, trustProxy: config.trustProxy });
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { db.$client.close(); process.exit(0); });
