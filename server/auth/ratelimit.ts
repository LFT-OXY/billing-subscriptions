/** 登录失败限流：同一 IP 或同一用户名在窗口内失败达到上限后锁定一段时间（进程内存） */
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  constructor(private max = 5, private windowMs = 15 * 60e3) {}
  private recent(key: string, now: number) {
    const list = (this.fails.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.fails.set(key, list);
    return list;
  }
  blocked(keys: string[], now: number) {
    return keys.some((k) => this.recent(k, now).length >= this.max);
  }
  fail(keys: string[], now: number) {
    for (const k of keys) this.recent(k, now).push(now);
  }
  reset(keys: string[]) {
    for (const k of keys) this.fails.delete(k);
  }
}
