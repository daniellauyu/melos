import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

/** 常量时间比较两个字符串（长度不同直接返回 false）。 */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** 固定窗口计数限流：window 内最多 limit 次。 */
export class WindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** 返回 true 表示允许本次请求。 */
  take(key: string): boolean {
    const t = this.now();
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      this.prune(t);
      return true;
    }
    if (cur.count >= this.limit) return false;
    cur.count += 1;
    return true;
  }

  private prune(t: number): void {
    if (this.hits.size < 5000) return;
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
  }
}

/** 失败计数锁定：window 内失败达到 maxFails 后锁定 lockMs。 */
export class FailureLimiter {
  private readonly state = new Map<string, { fails: number; windowStart: number; lockedUntil: number }>();

  constructor(
    private readonly maxFails: number,
    private readonly windowMs: number,
    private readonly lockMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  isLocked(key: string): boolean {
    const s = this.state.get(key);
    return !!s && s.lockedUntil > this.now();
  }

  recordFailure(key: string): void {
    const t = this.now();
    let s = this.state.get(key);
    if (!s || t - s.windowStart > this.windowMs) {
      s = { fails: 0, windowStart: t, lockedUntil: 0 };
      this.state.set(key, s);
    }
    s.fails += 1;
    if (s.fails >= this.maxFails) s.lockedUntil = t + this.lockMs;
  }

  reset(key: string): void {
    this.state.delete(key);
  }
}
