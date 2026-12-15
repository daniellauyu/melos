import { isIP } from 'node:net';
import { z } from 'zod';

export function isValidIpOrCidr(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isIP(trimmed) !== 0) return true;
  const slash = trimmed.indexOf('/');
  if (slash <= 0) return false;
  const addr = trimmed.slice(0, slash);
  const bitsRaw = trimmed.slice(slash + 1);
  const family = isIP(addr);
  return family !== 0 && /^\d{1,3}$/u.test(bitsRaw) && Number(bitsRaw) <= (family === 4 ? 32 : 128);
}

export const trafficScope = z.enum(['public', 'login', 'api']);
export const trafficMode = z.enum(['off', 'observe', 'limit', 'block']);
export const crawlerCategories = {
  training: 'AI 训练与数据采集',
  aiSearch: 'AI 搜索',
  aiUser: 'AI 用户发起访问',
  scraping: '第三方批量采集',
  monitoring: '测速与拨测',
  scripts: '脚本与命令行工具',
  headless: '无头浏览器',
  unknown: '未知爬虫自述',
  signals: '可疑请求特征',
} as const;
export const crawlerCategory = z.enum(Object.keys(crawlerCategories) as (keyof typeof crawlerCategories)[]);
export const crawlerPolicySchema = z.strictObject({
  enabled: z.boolean().default(false),
  rss: z.boolean().default(false),
  perMinute: z.int().min(1).max(10000).default(120),
  categories: z.partialRecord(crawlerCategory, trafficMode).default({}),
  allowUa: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  custom: z.array(z.strictObject({
    match: z.string().trim().min(1).max(120),
    mode: trafficMode.exclude(['off']),
  })).max(100).default([]),
}).refine(policy => !policy.categories.signals || ['off', 'observe'].includes(policy.categories.signals), {
  path: ['categories', 'signals'], message: '辅助信号只支持关闭或观察。',
});

export const trafficRule = z.strictObject({
  mode: trafficMode.default('off'),
  match: z.enum(['automated', 'all']).default('automated'),
  perMinute: z.int().min(1).max(10000).default(120),
});

export const trafficPolicySchema = z.object({
  public: trafficRule.prefault({}),
  login: trafficRule.prefault({}),
  api: trafficRule.prefault({}),
  crawlers: crawlerPolicySchema.prefault({}),
  allowIps: z.array(z.string().trim().refine(isValidIpOrCidr, '白名单须为 IPv4、IPv6 或 CIDR 网段。')).max(100).default([]),
  blockIps: z.array(z.string().trim().refine(isValidIpOrCidr, '黑名单须为 IPv4、IPv6 或 CIDR 网段（如 203.0.113.0/24）。')).max(500).default([]),
}).refine((value) => value.login.mode !== 'block' || value.login.match !== 'all',
  { path: ['login'], message: '登录入口不可配置为拦截全部请求。' });

export type TrafficScope = z.infer<typeof trafficScope>;
export type TrafficPolicy = z.infer<typeof trafficPolicySchema>;

const trafficRulePatch = z.strictObject({
  mode: trafficMode.optional(),
  match: z.enum(['automated', 'all']).optional(),
  perMinute: z.int().min(1).max(10000).optional(),
});
const ipItem = z.string().trim().refine(isValidIpOrCidr, '须为 IPv4、IPv6 或 CIDR 网段。');
const removeItem = z.string().trim().min(1);
export const trafficPolicyPatchSchema = z.strictObject({
  public: trafficRulePatch.optional(),
  login: trafficRulePatch.optional(),
  api: trafficRulePatch.optional(),
  crawlers: z.strictObject({
    enabled: crawlerPolicySchema.shape.enabled.unwrap().optional(),
    rss: crawlerPolicySchema.shape.rss.unwrap().optional(),
    perMinute: crawlerPolicySchema.shape.perMinute.unwrap().optional(),
    categories: crawlerPolicySchema.shape.categories.unwrap().optional(),
    allowUa: crawlerPolicySchema.shape.allowUa.unwrap().optional(),
    custom: crawlerPolicySchema.shape.custom.unwrap().optional(),
  }).optional(),
  allowIps: z.array(ipItem).max(100).optional(),
  blockIps: z.array(ipItem).max(500).optional(),
  addBlockIps: z.array(ipItem).min(1).max(100).optional(),
  removeBlockIps: z.array(removeItem).min(1).max(100).optional(),
  addAllowIps: z.array(ipItem).min(1).max(50).optional(),
  removeAllowIps: z.array(removeItem).min(1).max(50).optional(),
});
