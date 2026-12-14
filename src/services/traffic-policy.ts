import type { TrafficPolicy, TrafficScope } from '../schema/traffic-policy';
import { WindowLimiter } from '../utils/security';

export class TrafficGuard {
  private readonly limiters = new Map<TrafficScope, { rule: string; limiter: WindowLimiter }>();

  reset() {
    this.limiters.clear();
  }

  evaluate(scope: TrafficScope, policy: TrafficPolicy, ip: string, automated: boolean) {
    const rule = policy[scope];
    if (rule.mode === 'off' || policy.allowIps.includes(ip) || (rule.match === 'automated' && !automated)) return null;
    if (rule.mode === 'block') return { action: 'block' as const, status: 403 };
    const key = JSON.stringify(rule);
    let current = this.limiters.get(scope);
    if (current?.rule !== key) {
      current = { rule: key, limiter: new WindowLimiter(rule.perMinute, 60_000) };
      this.limiters.set(scope, current);
    }
    if (current.limiter.take(ip)) return null;
    return rule.mode === 'limit' ? { action: 'limit' as const, status: 429 } : { action: 'observe' as const, status: null };
  }
}
