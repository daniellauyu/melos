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

/** 固定窗口计数限流：window 内最多 limit 次，带过期淘汰与上限保护。 */
export class WindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private lastPrune = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 10_000,
  ) {}

  /** 返回 true 表示允许本次请求。 */
  take(key: string): boolean {
    const t = this.now();
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= t) {
      if (this.hits.size >= this.maxEntries) this.prune(t);
      if (this.hits.size >= this.maxEntries) {
        const oldest = this.hits.keys().next().value;
        if (oldest !== undefined) this.hits.delete(oldest);
      }
      this.hits.delete(key);
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return true;
    }
    if (cur.count >= this.limit) return false;
    cur.count += 1;
    return true;
  }

  private prune(t: number): void {
    if (t - this.lastPrune < 1000 && this.hits.size < this.maxEntries) return;
    this.lastPrune = t;
    for (const [k, v] of this.hits) {
      if (v.resetAt <= t) this.hits.delete(k);
    }
  }
}

/** 失败计数锁定：window 内失败达到 maxFails 后锁定 lockMs，带过期清理与上限保护。 */
export class FailureLimiter {
  private readonly state = new Map<string, { fails: number; windowStart: number; lockedUntil: number }>();

  constructor(
    private readonly maxFails: number,
    private readonly windowMs: number,
    private readonly lockMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 10_000,
  ) {}

  private prune(t: number): void {
    for (const [k, v] of this.state) {
      const expiredLock = v.lockedUntil <= t;
      const expiredWindow = t - v.windowStart >= this.windowMs;
      if (expiredLock && expiredWindow) this.state.delete(k);
    }
    while (this.state.size >= this.maxEntries) {
      const oldest = this.state.keys().next().value;
      if (oldest === undefined) break;
      this.state.delete(oldest);
    }
  }

  isLocked(key: string): boolean {
    return this.waitMs(key) > 0;
  }

  waitMs(key: string): number {
    const t = this.now();
    const s = this.state.get(key);
    if (!s) return 0;
    if (s.lockedUntil > t) return s.lockedUntil - t;
    if (t - s.windowStart >= this.windowMs) this.state.delete(key);
    return 0;
  }

  recordFailure(key: string): void {
    const t = this.now();
    if (this.state.size >= this.maxEntries) this.prune(t);
    let s = this.state.get(key);
    if (!s || t - s.windowStart >= this.windowMs) {
      s = { fails: 0, windowStart: t, lockedUntil: 0 };
      this.state.delete(key);
      this.state.set(key, s);
    }
    s.fails += 1;
    if (s.fails >= this.maxFails) s.lockedUntil = t + this.lockMs;
  }

  reset(key: string): void {
    this.state.delete(key);
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const FORM_CONTENT_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

function firstHeaderValue(value: string | null): string | undefined {
  const first = value?.split(',')[0]?.trim();
  return first || undefined;
}

/**
 * 解析当前请求的真实 Origin（协议 + 主机）。
 * 仅在 trustProxy=true（如宝塔 Nginx 反代）时信任 X-Forwarded-Proto / X-Forwarded-Host。
 */
export function requestOrigin(request: Request, url: URL, trustProxy: boolean): string {
  const rawProto = trustProxy ? firstHeaderValue(request.headers.get('x-forwarded-proto'))?.toLowerCase() : undefined;
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : url.protocol.replace(':', '');
  const rawHost =
    (trustProxy ? firstHeaderValue(request.headers.get('x-forwarded-host')) : undefined) ??
    firstHeaderValue(request.headers.get('host')) ??
    url.host;
  try {
    return new URL(`${proto}://${rawHost}`).origin;
  } catch {
    return url.origin;
  }
}

/** 判断请求是否通过 HTTPS 抵达（兼容反代 X-Forwarded-Proto）。 */
export function isHttpsRequest(request: Request, url: URL, trustProxy: boolean): boolean {
  return requestOrigin(request, url, trustProxy).startsWith('https://');
}

/**
 * 同源表单提交校验（替代 Astro 依赖编译期 allowedDomains 的 checkOrigin）。
 * 返回 true 表示应拦截为 403。
 */
export function isCrossOriginFormPost(request: Request, url: URL, trustProxy: boolean): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType && !FORM_CONTENT_TYPES.some((t) => contentType.includes(t))) {
    return false;
  }

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite) {
    return secFetchSite !== 'same-origin' && secFetchSite !== 'none';
  }

  const origin = request.headers.get('origin')?.trim();
  if (!origin) return false;
  return origin !== requestOrigin(request, url, trustProxy);
}
