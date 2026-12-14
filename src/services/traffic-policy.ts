import { isIPv6 } from 'node:net';
import type { TrafficPolicy, TrafficScope } from '../schema/traffic-policy';
import { WindowLimiter } from '../utils/security';

export function normalizeIp(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (!value) return '';
  if (value.startsWith('::ffff:')) {
    const v4 = value.slice(7);
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(v4)) return v4;
  }
  if (!isIPv6(value)) return value;
  const [head = '', tail = ''] = value.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = value.includes('::') ? (tail ? tail.split(':') : []) : [];
  const fill = value.includes('::') ? Math.max(0, 8 - headParts.length - tailParts.length) : 0;
  const groups = [...headParts, ...Array<string>(fill).fill('0'), ...tailParts];
  if (groups.length !== 8) return value;
  return groups.map((part) => part.padStart(4, '0')).join(':');
}

export class TrafficGuard {
  private readonly limiters = new Map<TrafficScope, { rule: string; limiter: WindowLimiter }>();

  reset() {
    this.limiters.clear();
  }

  evaluate(scope: TrafficScope, policy: TrafficPolicy, ip: string, automated: boolean) {
    const rule = policy[scope];
    const normalized = normalizeIp(ip);
    const allowed = policy.allowIps.some((item) => normalizeIp(item) === normalized);
    if (rule.mode === 'off' || allowed || (rule.match === 'automated' && !automated)) return null;
    if (rule.mode === 'block') return { action: 'block' as const, status: 403 };
    const key = JSON.stringify(rule);
    let current = this.limiters.get(scope);
    if (current?.rule !== key) {
      current = { rule: key, limiter: new WindowLimiter(rule.perMinute, 60_000) };
      this.limiters.set(scope, current);
    }
    if (current.limiter.take(normalized || ip)) return null;
    return rule.mode === 'limit' ? { action: 'limit' as const, status: 429 } : { action: 'observe' as const, status: null };
  }
}
