import { Component, lazy, Suspense, type ElementType, type SuspenseProps } from 'react';
import { ErrorState } from '@/components/common';

class ChunkLoadError extends Error {}

const reloadKey = 'bs.chunkReload';

async function canReload() {
  if (!navigator.onLine) return false;
  try {
    // 联网标记为真时静态资源也可能不可达。刷新前确认入口可请求，避免丢掉已加载的页面。
    const response = await fetch(import.meta.url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!response.ok) return false;
    const now = Date.now();
    if (now - Number(sessionStorage.getItem(reloadKey)) < 10_000) return false;
    sessionStorage.setItem(reloadKey, String(now));
    return true;
  } catch {
    // 探测失败，或无法记住本次刷新时，保留当前页面。
    return false;
  }
}

export async function loadChunk<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    if (!(cause instanceof TypeError) || !/dynamically imported module|importing a module script/i.test(cause.message)) throw cause;
    if (!await canReload()) throw new ChunkLoadError(undefined, { cause });
    location.reload();
    return new Promise<never>(() => {});
  }
}

export function lazyChunk<K extends string, M extends Record<K, Exclude<ElementType, string>>>(load: () => Promise<M>, name: K) {
  return lazy(async () => ({ default: (await loadChunk(load))[name] }));
}

export class ChunkBoundary extends Component<SuspenseProps> {
  state = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    if (!(error instanceof ChunkLoadError)) throw error;
    return { failed: true };
  }

  render() {
    return this.state.failed ? <ErrorState onRetry={() => location.reload()} /> : <Suspense {...this.props} />;
  }
}
