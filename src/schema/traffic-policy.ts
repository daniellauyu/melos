import { isIP } from 'node:net';
import { z } from 'zod';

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
  allowIps: z.array(z.string().trim().refine((value) => isIP(value) !== 0, '须为 IPv4 或 IPv6 地址。')).max(100).default([]),
}).refine((value) => value.login.mode !== 'block' || value.login.match !== 'all',
  { path: ['login'], message: '登录入口不可配置为拦截全部请求。' });

export type TrafficScope = z.infer<typeof trafficScope>;
export type TrafficPolicy = z.infer<typeof trafficPolicySchema>;
