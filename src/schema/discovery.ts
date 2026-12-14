import { z } from 'zod';

const crawlers = ['Googlebot', 'Bingbot', 'Baiduspider', 'YandexBot', 'DuckDuckBot', 'Sogou', '360Spider', 'Applebot'] as const;
export const searchCrawlerSchema = z.enum(crawlers);
export type SearchCrawler = z.infer<typeof searchCrawlerSchema>;

export function searchCrawlerOf(userAgent: string): SearchCrawler | undefined {
  const token = /\b(Googlebot|Bingbot|Baiduspider|YandexBot|DuckDuckBot|Sogou|360Spider|Applebot)\b/iu.exec(userAgent);
  const name = token?.[1]?.toLowerCase();
  return crawlers.find((crawler) => crawler.toLowerCase() === name);
}

export const discoveryRequestSchema = z.object({
  at: z.iso.datetime(),
  path: z.string().regex(/^\/[a-zA-Z0-9/_.%~-]{0,220}$/u),
  status: z.number().int().min(100).max(599),
  crawler: searchCrawlerSchema.optional(),
});
