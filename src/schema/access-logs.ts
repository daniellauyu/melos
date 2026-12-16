import { z } from 'zod';
import { searchCrawlerSchema } from './discovery';

export const accessLogKind = z.enum(['visitor', 'crawler', 'tool']);
export const policyAction = z.enum(['observe', 'limit', 'block']);
export const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id'] as const;
export const accessLogHeaderLimit = 8192;
export const accessLogRow = z.strictObject({
  at: z.iso.datetime(),
  path: z.string().max(221).regex(/^\/[^?#\p{Cc}]*$/u),
  method: z.enum(['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OTHER']),
  status: z.int().min(100).max(599),
  durationMs: z.int().nonnegative(),
  kind: accessLogKind,
  crawler: searchCrawlerSchema.optional(),
  policy: policyAction.optional(),
  policyRule: z.string().max(130).optional(),
  policyPath: z.string().max(221).regex(/^\/[^?#\p{Cc}]*$/u).optional(),
  ip: z.union([z.ipv4(), z.ipv6()]).optional(),
  countedIp: z.boolean().optional(),
  userAgent: z.string().max(accessLogHeaderLimit).optional(),
  referer: z.string().max(accessLogHeaderLimit).optional(),
  region: z.string().max(120).optional(),
  language: z.string().max(35).optional(),
  navigation: z.enum(['same-origin', 'same-site', 'cross-site', 'none']).optional(),
  campaign: z.partialRecord(z.enum(campaignKeys), z.string().max(200)).optional(),
});
export type AccessLogRow = z.infer<typeof accessLogRow>;

export function redactAccessLog({ ip: _ip, countedIp: _countedIp, userAgent: _ua, referer: _referer,
  region: _region, language: _language, navigation: _navigation, campaign: _campaign, policyPath: _policyPath, policyRule: _policyRule, ...row }: AccessLogRow) {
  return row;
}

export const accessLogBaseFilters = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  path: z.string().max(221).regex(/^\/[^?#\p{Cc}]*$/u).optional(),
  status: z.int().min(100).max(599).optional(),
  minMs: z.int().nonnegative().optional(),
  kind: accessLogKind.optional(),
  policy: policyAction.optional(),
  policyRule: z.string().max(130).optional(),
  ip: z.union([z.ipv4(), z.ipv6()]).optional(),
  page: z.int().min(1).max(500000).default(1),
  limit: z.int().min(1).max(100).default(25),
});
export const accessLogFilters = accessLogBaseFilters.refine(({ from, to }) => !from || !to || from <= to, { message: '结束日期不能早于开始日期。' });
export type AccessLogFilters = z.infer<typeof accessLogFilters>;

export function parseAccessLogFilters(params: URLSearchParams) {
  const text = (name: string) => params.get(name)?.trim() || undefined;
  const integer = (name: string) => text(name) === undefined ? undefined : Number(text(name));
  return accessLogFilters.safeParse({
    from: text('from'), to: text('to'), path: text('path'), kind: text('kind'), policy: text('policy'), policyRule: text('policyRule'),
    ip: text('ip'), status: integer('status'), minMs: integer('minMs'), page: integer('page'), limit: integer('limit'),
  });
}

export function accessLogParams(filters: Partial<AccessLogFilters>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params;
}

export function accessLogDayFormat(timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });
}

export function shiftAccessLogDay(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

export function visitorIpDates(days: number, timeZone: string, now = Date.now()) {
  const to = accessLogDayFormat(timeZone).format(now);
  return { from: shiftAccessLogDay(to, 1 - days), to };
}
