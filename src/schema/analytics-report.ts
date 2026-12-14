import { z } from 'zod';
import { ANALYTICS_EVENTS, DEVICE_KINDS } from './analytics';

export const reportEvents = z.enum(['page_view', ...ANALYTICS_EVENTS]);
export const reportDevices = z.enum([...DEVICE_KINDS, 'crawler']);
export const reportGroups = z.enum(['date', 'path', 'source', 'device', 'event']);
export const analyticsReportFilters = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  path: z.string().startsWith('/').max(220).optional(),
  source: z.string().max(80).optional(),
  device: reportDevices.optional(),
  event: reportEvents.optional(),
  groupBy: reportGroups.default('event'),
  page: z.int().min(1).max(1000000).default(1),
  limit: z.int().min(1).max(100).default(30),
}).refine(({ from, to }) => !from || !to || from <= to, { message: '结束日期不能早于开始日期。' });
export type AnalyticsReportFilters = z.infer<typeof analyticsReportFilters>;

export function parseAnalyticsReport(params: URLSearchParams) {
  const text = (key: string) => params.get(key)?.trim() || undefined;
  return analyticsReportFilters.safeParse({
    from: text('from'), to: text('to'), path: text('path'), source: text('source'), device: text('device'),
    event: text('event'), groupBy: text('groupBy'),
    page: text('page') === undefined ? undefined : Number(text('page')),
    limit: text('limit') === undefined ? undefined : Number(text('limit')),
  });
}
