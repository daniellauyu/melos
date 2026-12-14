import { z } from 'zod';
import { searchCrawlerSchema } from './discovery';

export const accessLogKind = z.enum(['visitor', 'crawler', 'tool']);
const policyAction = z.enum(['observe', 'limit', 'block']);
export const accessLogRow = z.strictObject({
  at: z.iso.datetime(),
  path: z.string().max(221).regex(/^\/[^?#\p{Cc}]*$/u),
  method: z.enum(['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OTHER']),
  status: z.int().min(100).max(599),
  durationMs: z.int().nonnegative(),
  kind: accessLogKind,
  crawler: searchCrawlerSchema.optional(),
  policy: policyAction.optional(),
  ip: z.union([z.ipv4(), z.ipv6()]).optional(),
});
export type AccessLogRow = z.infer<typeof accessLogRow>;

export function redactAccessLogIp({ ip: _ip, ...row }: AccessLogRow) {
  return row;
}

export const accessLogFilters = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  path: z.string().max(221).regex(/^\/[^?#\p{Cc}]*$/u).optional(),
  status: z.int().min(100).max(599).optional(),
  minMs: z.int().nonnegative().optional(),
  kind: accessLogKind.optional(),
  policy: policyAction.optional(),
  page: z.int().min(1).max(500000).default(1),
  limit: z.int().min(1).max(100).default(25),
}).refine(({ from, to }) => !from || !to || from <= to, { message: '结束日期不能早于开始日期。' });
export type AccessLogFilters = z.infer<typeof accessLogFilters>;

export function parseAccessLogFilters(params: URLSearchParams) {
  const text = (name: string) => params.get(name)?.trim() || undefined;
  const integer = (name: string) => text(name) === undefined ? undefined : Number(text(name));
  return accessLogFilters.safeParse({
    from: text('from'), to: text('to'), path: text('path'), kind: text('kind'), policy: text('policy'),
    status: integer('status'), minMs: integer('minMs'), page: integer('page'), limit: integer('limit'),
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
