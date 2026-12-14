import { z } from 'zod';

export const MAX_ANALYTICS_IMPORT_BYTES = 8 * 1024 * 1024;

const count = z.int().nonnegative();
const path = z.string().regex(/^\/[a-zA-Z0-9/_.%-]{0,220}$/u);
const dimension = z.string().max(253).regex(/^[\p{L}\p{N} ._:-]+$/u);
export const historyDaySchema = z.strictObject({
  total: count,
  uv: count.default(0),
  paths: z.record(path, count),
  referrers: z.record(dimension, count).default({}),
  devices: z.record(dimension, count).default({}),
  browsers: z.record(z.union([dimension, z.literal('爬虫/工具')]), count).default({}),
});

export const analyticsHistorySchema = z.strictObject({
  from: z.iso.date(),
  through: z.iso.date(),
  timezone: z.string().min(1).max(80),
  lifetimeVisits: count,
  postBaseViews: z.record(z.string().regex(/^post_[0-9A-HJKMNP-TV-Z]{26}$/u), count),
  days: z.record(z.iso.date(), historyDaySchema),
}).superRefine((input, ctx) => {
  if (input.from > input.through) ctx.addIssue({ code: 'custom', path: ['through'], message: '截止日期不能早于起始日期。' });
  let dailyTotal = 0;
  for (const [date, day] of Object.entries(input.days)) {
    if (date < input.from || date > input.through) {
      ctx.addIssue({ code: 'custom', path: ['days', date], message: '备份包含声明区间以外的日期。' });
    }
    dailyTotal += day.total;
  }
  if (dailyTotal > input.lifetimeVisits) {
    ctx.addIssue({ code: 'custom', path: ['lifetimeVisits'], message: '累计访问量不能低于分日访问量之和。' });
  }
});

export type AnalyticsHistory = z.infer<typeof analyticsHistorySchema>;
