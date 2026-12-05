/** 登录失败限流：同一 IP 或同一用户名在窗口内失败达到上限后锁定一段时间（进程内存） */
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  private lastPrune = 0;
  constructor(private max = 5, private windowMs = 15 * 60e3, readonly maxKeys = 5000) {}
  get size() {
    return this.fails.size;
  }
  /** 只读：窗口内的失败时间；全部过期的记录直接删掉，不写回空记录 */
  private recent(key: string, now: number) {
    const list = (this.fails.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }
  private prune(now: number) {
    this.lastPrune = now;
    for (const k of [...this.fails.keys()]) this.recent(k, now);
  }
  blocked(keys: string[], now: number) {
    return keys.some((k) => this.recent(k, now).length >= this.max);
  }
  fail(keys: string[], now: number) {
    if (now - this.lastPrune >= this.windowMs) this.prune(now);
    for (const k of keys) {
      const list = this.recent(k, now);
      list.push(now);
      // 先删再写，让 Map 的迭代顺序按最近一次失败排列
      this.fails.delete(k);
      this.fails.set(k, list);
    }
    // 超过上限时丢弃最久没失败过的键（键按最近一次失败排列，已过期的总在最前面）
    for (const k of this.fails.keys()) {
      if (this.fails.size <= this.maxKeys) break;
      this.fails.delete(k);
    }
  }
  reset(keys: string[]) {
    for (const k of keys) this.fails.delete(k);
  }
}
