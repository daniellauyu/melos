import { BlockList, isIP, isIPv6 } from 'node:net';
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

export function matchesIpOrCidr(ip: string, entry: string): boolean {
  const normalizedIp = normalizeIp(ip);
  const trimmed = entry.trim();
  if (!normalizedIp || !trimmed) return false;
  const slash = trimmed.indexOf('/');
  if (slash > 0) {
    const network = trimmed.slice(0, slash);
    const family = isIP(network);
    const bits = Number(trimmed.slice(slash + 1));
    if (!family || family !== isIP(normalizedIp) || !Number.isInteger(bits) || bits < 0 || bits > (family === 4 ? 32 : 128)) return false;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    const subnet = new BlockList();
    subnet.addSubnet(network, bits, type);
    return subnet.check(normalizedIp, type);
  }
  return normalizedIp === normalizeIp(trimmed);
}

export function isIpBlocked(policy: TrafficPolicy, ip: string): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  if (policy.allowIps.some((item) => matchesIpOrCidr(normalized, item))) return false;
  return (policy.blockIps ?? []).some((entry) => matchesIpOrCidr(normalized, entry));
}

export class TrafficGuard {
  private readonly limiters = new Map<string, { rule: string; limiter: WindowLimiter }>();

  reset() {
    this.limiters.clear();
  }

  evaluate(scope: TrafficScope, policy: TrafficPolicy, ip: string, automated: boolean) {
    const rule = policy[scope];
    const normalized = normalizeIp(ip);
    const allowed = policy.allowIps.some((item) => matchesIpOrCidr(normalized, item));
    if (allowed) return null;
    if ((policy.blockIps ?? []).some((entry) => matchesIpOrCidr(normalized, entry))) {
      return { action: 'block' as const, status: 403, rule: 'ip-blocklist' };
    }
    if (rule.mode === 'off' || (rule.match === 'automated' && !automated)) return null;
    if (rule.mode === 'block') return { action: 'block' as const, status: 403, rule: 'scope-policy' };
    const key = JSON.stringify(rule);
    let current = this.limiters.get(scope);
    if (current?.rule !== key) {
      current = { rule: key, limiter: new WindowLimiter(rule.perMinute, 60_000) };
      this.limiters.set(scope, current);
    }
    if (current.limiter.take(normalized || ip)) return null;
    return rule.mode === 'limit' ? { action: 'limit' as const, status: 429, rule: 'scope-policy' } : { action: 'observe' as const, status: null, rule: 'scope-policy' };
  }
  evaluateCrawler(policy: TrafficPolicy, ip: string, candidate: { mode: 'observe' | 'limit' | 'block'; rule: string }) {
    const { mode, rule } = candidate;
    if (mode === 'block') return { action: mode, status: 403, rule };
    if (mode === 'observe') return { action: mode, status: null, rule };
    const key = 'crawler:' + rule;
    const version = String(policy.crawlers.perMinute);
    let current = this.limiters.get(key);
    if (current?.rule !== version) {
      current = { rule: version, limiter: new WindowLimiter(policy.crawlers.perMinute, 60_000) };
      this.limiters.set(key, current);
    }
    if (!current.limiter.take(normalizeIp(ip) || ip)) return { action: mode, status: 429, rule };
    return null;
  }

}
