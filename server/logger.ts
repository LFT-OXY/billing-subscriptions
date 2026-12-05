// 结构化单行日志。不记录密码、令牌、账单原文与账本内容。
type Fields = Record<string, string | number | boolean | null | undefined>;
const write = (level: 'info' | 'warn' | 'error', message: string, fields: Fields = {}) => {
  if (process.env.LOG_LEVEL === 'silent' || (process.env.NODE_ENV === 'test' && level === 'info') || (process.env.VITEST && level === 'info')) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg: message, ...fields });
  (level === 'error' ? console.error : console.log)(line);
};
export const logger = {
  info: (m: string, f?: Fields) => write('info', m, f),
  warn: (m: string, f?: Fields) => write('warn', m, f),
  error: (m: string, f?: Fields) => write('error', m, f),
};
