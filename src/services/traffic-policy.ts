import { isIPv4, isIPv6 } from 'node:net';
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

function ipv4ToUint32(ip: string): number | null {
  if (!isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return null;
  return (((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0);
}

export function matchesIpOrCidr(ip: string, entry: string): boolean {
  const normalizedIp = normalizeIp(ip);
  const trimmed = entry.trim();
  if (!normalizedIp || !trimmed) return false;
  const slash = trimmed.indexOf('/');
  if (slash > 0) {
    const netIp = ipv4ToUint32(trimmed.slice(0, slash));
    const targetIp = ipv4ToUint32(normalizedIp);
    const bits = Number(trimmed.slice(slash + 1));
    if (netIp === null || targetIp === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    if (bits === 0) return true;
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return ((targetIp & mask) >>> 0) === ((netIp & mask) >>> 0);
  }
  return normalizedIp === normalizeIp(trimmed);
}

export function isIpBlocked(policy: TrafficPolicy, ip: string): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  if (policy.allowIps.some((item) => normalizeIp(item) === normalized)) return false;
  return (policy.blockIps ?? []).some((entry) => matchesIpOrCidr(normalized, entry));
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
    if (allowed) return null;
    if ((policy.blockIps ?? []).some((entry) => matchesIpOrCidr(normalized, entry))) {
      return { action: 'block' as const, status: 403 };
    }
    if (rule.mode === 'off' || (rule.match === 'automated' && !automated)) return null;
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
