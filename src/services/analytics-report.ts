import type { AnalyticsReportFilters } from '../schema/analytics-report';
import type { EventsData } from '../store/operations';

export function analyticsReport(events: EventsData, filters: AnalyticsReportFilters, timezone: string, now = Date.now()) {
  const date = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: timezone });
  const to = filters.to ?? date.format(now);
  const start = Date.parse(to + 'T12:00:00Z');
  const from = filters.from ?? new Date(start - 29 * 86_400_000).toISOString().slice(0, 10);
  const groups = new Map<string, number>();
  let count = 0;
  let dropped = 0;
  let measuredDays = 0;
  for (const [day, row] of Object.entries(events.days)) {
    if (day < from || day > to || !row.dimensions) continue;
    measuredDays++;
    dropped += row.droppedDimensions ?? 0;
    for (const [id, value] of Object.entries(row.dimensions)) {
      const [event, path, source, device] = id.split('\t');
      if (!event || !path || !source || !device) continue;
      if (filters.event && filters.event !== event || filters.path && filters.path !== path ||
        filters.source && filters.source !== source || filters.device && filters.device !== device) continue;
      const key = { date: day, event, path, source, device }[filters.groupBy];
      groups.set(key, (groups.get(key) ?? 0) + value);
      count += value;
    }
  }
  const offset = (filters.page - 1) * filters.limit;
  const items = [...groups].map(([key, count]) => ({ key, count }))
    .sort((a, b) => filters.groupBy === 'date' ? a.key.localeCompare(b.key) : b.count - a.count || a.key.localeCompare(b.key))
    .slice(offset, offset + filters.limit);
  return { from, to, timezone, groupBy: filters.groupBy, page: filters.page, limit: filters.limit,
    total: groups.size, count, measuredDays, dropped, items };
}
