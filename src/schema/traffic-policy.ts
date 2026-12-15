import { isIP, isIPv4 } from 'node:net';
import { z } from 'zod';

export function isValidIpOrCidr(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isIP(trimmed) !== 0) return true;
  const slash = trimmed.indexOf('/');
  if (slash <= 0) return false;
  const addr = trimmed.slice(0, slash);
  const bitsRaw = trimmed.slice(slash + 1);
  if (!isIPv4(addr) || !/^\d{1,2}$/u.test(bitsRaw)) return false;
  const bits = Number(bitsRaw);
  return bits >= 0 && bits <= 32;
}

export const trafficScope = z.enum(['public', 'login', 'api']);
export const trafficMode = z.enum(['off', 'observe', 'limit', 'block']);
const rule = z.strictObject({
  mode: trafficMode.default('off'),
  match: z.enum(['automated', 'all']).default('automated'),
  perMinute: z.int().min(1).max(10000).default(120),
});

export const trafficPolicySchema = z.object({
  public: rule.prefault({}),
  login: rule.prefault({}),
  api: rule.prefault({}),
  allowIps: z.array(z.string().trim().refine((value) => isIP(value) !== 0, '白名单须为 IPv4 或 IPv6 地址。')).max(100).default([]),
  blockIps: z.array(z.string().trim().refine(isValidIpOrCidr, '黑名单须为 IPv4、IPv6 或 IPv4 CIDR 网段（如 203.0.113.0/24）。')).max(500).default([]),
}).refine((value) => value.login.mode !== 'block' || value.login.match !== 'all',
  { path: ['login'], message: '登录入口不可配置为拦截全部请求。' });

export type TrafficScope = z.infer<typeof trafficScope>;
export type TrafficPolicy = z.infer<typeof trafficPolicySchema>;
