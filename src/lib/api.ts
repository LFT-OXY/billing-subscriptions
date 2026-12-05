import { t } from './i18n';

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly field?: string, readonly body?: unknown) {
    super(message);
  }
}
async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body instanceof FormData || body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, t.ui.common.networkError);
  }
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) {
    const e = (data as { error?: { message?: string; field?: string } } | null)?.error;
    // 规则拒绝（例如提议冲突）会带 ok:false 与 message
    const message = e?.message ?? (data as { message?: string } | null)?.message ?? t.ui.common.loadFailed;
    throw new ApiError(res.status, message, e?.field, data);
  }
  return data as T;
}
export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  put: <T>(url: string, body: unknown = {}) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
};
export interface Result<T = undefined> {
  ok: boolean;
  message: string;
  data?: T;
}
