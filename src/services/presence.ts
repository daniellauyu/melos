import type { CommentClientEnv } from '../utils/comment-env';
import { normalizeIp } from '../utils/ip';

interface PresenceDetails extends CommentClientEnv {
  source: string;
}

interface OnlineVisitor extends PresenceDetails {
  ip: string;
  seenAt: number;
}

/** 按 IP 去重的进程内在线记录，明细仅用于后台。 */
export class OnlinePresence {
  private readonly active = new Map<string, OnlineVisitor>();
  private cleanup?: ReturnType<typeof setInterval>;

  constructor(
    private readonly ttlMs = 5 * 60_000,
    private readonly maxEntries = 10_000,
  ) {}

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.ttlMs;
    for (const [ip, visitor] of this.active) {
      if (visitor.seenAt < cutoff) this.active.delete(ip);
    }
    if (this.active.size === 0 && this.cleanup) {
      clearInterval(this.cleanup);
      this.cleanup = undefined;
    }
  }

  touch(ip: string, details: PresenceDetails, nowMs = Date.now()): number {
    this.prune(nowMs);
    const key = normalizeIp(ip);
    if (!key) return this.active.size;
    this.active.delete(key);
    if (this.active.size >= this.maxEntries) {
      const oldest = this.active.keys().next().value;
      if (oldest !== undefined) this.active.delete(oldest);
    }
    this.active.set(key, { ...details, ip: key, seenAt: nowMs });
    this.cleanup ??= setInterval(() => this.prune(Date.now()), 30_000).unref();
    return this.active.size;
  }

  count(nowMs = Date.now()): number {
    this.prune(nowMs);
    return this.active.size;
  }

  snapshot(nowMs = Date.now()): readonly OnlineVisitor[] {
    this.prune(nowMs);
    return Array.from(this.active.values(), (visitor) => ({ ...visitor })).reverse();
  }
}
