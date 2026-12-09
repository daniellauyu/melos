import { FailureLimiter } from '../utils/security';

const minute = 60_000;
const site = 'admin-login';
const allowedFailures = 5;
const penalties = [minute, 5 * minute, 15 * minute, 60 * minute];
const forgetAfterMs = 24 * 60 * minute;

type LoginResult = { status: 'ok' }
  | { status: 'invalid'; remaining: number }
  | { status: 'locked'; retryAfter: number };

interface SourceFailures {
  failures: number;
  lastFailure: number;
  lockedUntil: number;
}

export class LoginGuard {
  private readonly sources = new Map<string, SourceFailures>();
  private readonly siteFailures: FailureLimiter;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;

  constructor(private readonly now = Date.now) {
    this.siteFailures = new FailureLimiter(20, 15 * minute, 5 * minute, now);
  }

  retryAfter(source: string): number {
    const sourceWait = (this.sources.get(source)?.lockedUntil ?? 0) - this.now();
    return Math.ceil(Math.max(0, sourceWait, this.siteFailures.waitMs(site)) / 1000);
  }

  async verify(source: string, check: () => Promise<boolean>): Promise<LoginResult> {
    if (this.pending >= 32) return { status: 'locked', retryAfter: Math.max(1, this.retryAfter(source)) };
    this.pending++;
    const attempt = this.queue.then(async (): Promise<LoginResult> => {
      const retryAfter = this.retryAfter(source);
      if (retryAfter) return { status: 'locked', retryAfter };

      if (await check()) {
        this.sources.delete(source);
        this.siteFailures.reset(site);
        return { status: 'ok' };
      }

      this.siteFailures.recordFailure(site);
      const remaining = this.recordFailure(source);
      const wait = this.retryAfter(source);
      return wait ? { status: 'locked', retryAfter: wait } : { status: 'invalid', remaining };
    });
    this.queue = attempt.catch(() => undefined);
    try {
      return await attempt;
    } finally {
      this.pending--;
    }
  }

  private recordFailure(source: string): number {
    const now = this.now();
    const existing = this.sources.get(source);
    const failures = existing && now - existing.lastFailure < forgetAfterMs ? existing.failures + 1 : 1;
    const remaining = Math.max(0, allowedFailures - failures);
    const delay = remaining ? 0 : penalties[Math.min(failures - allowedFailures, penalties.length - 1)]!;
    if (!existing && this.sources.size >= 4096) {
      for (const [key, entry] of this.sources) {
        if (now - entry.lastFailure >= forgetAfterMs) this.sources.delete(key);
      }
      if (this.sources.size >= 4096) {
        let oldest: [string, SourceFailures] | undefined;
        for (const pair of this.sources) {
          if (pair[1].lockedUntil <= now && (!oldest || pair[1].lastFailure < oldest[1].lastFailure)) oldest = pair;
        }
        if (oldest) this.sources.delete(oldest[0]);
      }
    }
    if (existing || this.sources.size < 4096) {
      this.sources.set(source, { failures, lastFailure: now, lockedUntil: now + delay });
    }
    return remaining;
  }
}
