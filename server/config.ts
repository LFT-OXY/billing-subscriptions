import path from 'node:path';

const bool = (v: string | undefined, d: boolean) => (v == null || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
export function loadConfig(env = process.env) {
  const dataDir = path.resolve(env.DATA_DIR ?? './data');
  return {
    dataDir,
    dbFile: path.join(dataDir, 'billing.db'),
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '0.0.0.0',
    trustProxy: bool(env.TRUST_PROXY, false),
    publicOrigin: env.PUBLIC_ORIGIN || undefined,
    cookieSecure: env.COOKIE_SECURE === 'true' ? true : env.COOKIE_SECURE === 'false' ? false : ('auto' as const),
    maxUploadBytes: Number(env.MAX_UPLOAD_MB ?? 10) * 1024 * 1024,
    fxSource: env.FX_SOURCE_URL || undefined,
    scheduler: bool(env.SCHEDULER, true),
    webDir: path.resolve(env.WEB_DIR ?? './dist-web'),
  };
}
