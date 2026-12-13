import { createHash, randomBytes } from 'node:crypto';

/**
 * 纯内存隐私友好在线人数追踪（默认 5 分钟滑动窗口）。
 * 仅保存进程内随机盐加盐后的单向哈希，不落盘、不记录原始 IP 或用户标识。
 */
export class OnlinePresence {
  private readonly salt = randomBytes(16).toString('hex');
  private readonly active = new Map<string, number>();

  constructor(
    private readonly ttlMs = 5 * 60_000,
    private readonly maxEntries = 10_000,
  ) {}

  /** 仅按 IP 加盐哈希去重（忽略 UA 防止单 IP 轮换 UA 刷高在线人数）。 */
  private keyOf(ip: string): string {
    const address = ip.replace(/^::ffff:/iu, '').toLowerCase();
    return createHash('sha256')
      .update(`${this.salt}\0${address}`)
      .digest('hex')
      .slice(0, 24);
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.ttlMs;
    for (const [key, seenAt] of this.active) {
      if (seenAt < cutoff) this.active.delete(key);
    }
  }

  touch(ip: string, _userAgent = '', nowMs = Date.now()): number {
    this.prune(nowMs);
    const key = this.keyOf(ip);
    this.active.delete(key);
    if (this.active.size >= this.maxEntries) {
      const oldest = this.active.keys().next().value;
      if (oldest !== undefined) this.active.delete(oldest);
    }
    this.active.set(key, nowMs);
    return this.active.size;
  }

  count(nowMs = Date.now()): number {
    this.prune(nowMs);
    return this.active.size;
  }
}
