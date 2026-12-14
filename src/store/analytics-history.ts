import { createHash } from 'node:crypto';
import { z } from 'zod';
import { analyticsHistorySchema, type AnalyticsHistory } from '../schema/analytics-history';
import { stableStringify } from '../utils/ulid';

export const analyticsHistoryLedger = z.array(z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  snapshot: analyticsHistorySchema,
}));

type Ledger = z.infer<typeof analyticsHistoryLedger>;

export function mergeAnalyticsDays(history: AnalyticsHistory['days'], native: AnalyticsHistory['days']) {
  const result = { ...history, ...native };
  function addCounts(first: Record<string, number>, second: Record<string, number>) {
    const combined = new Map(Object.entries(first));
    for (const [key, count] of Object.entries(second)) combined.set(key, (combined.get(key) ?? 0) + count);
    return Object.fromEntries(combined);
  }
  for (const [date, day] of Object.entries(native)) {
    const previous = history[date];
    if (!previous) continue;
    result[date] = {
      total: previous.total + day.total,
      uv: previous.uv + day.uv,
      paths: addCounts(previous.paths, day.paths),
      referrers: addCounts(previous.referrers, day.referrers),
      devices: addCounts(previous.devices, day.devices),
      browsers: addCounts(previous.browsers, day.browsers),
    };
  }
  return result;
}

export function analyticsHistoryState(entries: Ledger) {
  const days: AnalyticsHistory['days'] = {};
  const postBaseViews: AnalyticsHistory['postBaseViews'] = {};
  let lifetimeVisits = 0;
  for (const { snapshot } of entries) {
    lifetimeVisits += snapshot.lifetimeVisits;
    Object.assign(days, snapshot.days);
    for (const [id, count] of Object.entries(snapshot.postBaseViews)) {
      postBaseViews[id] = (postBaseViews[id] ?? 0) + count;
    }
  }
  return { entries, days, postBaseViews, lifetimeVisits };
}

export function planAnalyticsImport(
  snapshot: AnalyticsHistory,
  entries: Ledger,
  days: AnalyticsHistory['days'],
  nativeTotal: number,
  importedTotal: number,
  footerOffset: number,
) {
  const digest = createHash('sha256').update(stableStringify(snapshot)).digest('hex');
  const duplicate = entries.some((entry) => entry.digest === digest);
  const overlapDates = duplicate ? [] : Object.keys(days)
    .filter((date) => date >= snapshot.from && date <= snapshot.through && (days[date]?.total ?? 0) > 0).sort();
  const overlapImports = duplicate ? [] : entries
    .filter(({ snapshot: prior }) => prior.from <= snapshot.through && prior.through >= snapshot.from)
    .map(({ snapshot: prior }) => ({ from: prior.from, through: prior.through }));
  const canApply = overlapDates.length === 0 && overlapImports.length === 0;
  const increment = canApply && !duplicate ? snapshot.lifetimeVisits : 0;
  const current = nativeTotal + importedTotal + footerOffset;
  return {
    digest, duplicate, canApply, overlapDates, overlapImports, current, increment, total: current + increment, footerOffset,
    daysToImport: canApply && !duplicate ? Object.keys(snapshot.days).length : 0,
    postsToImport: canApply && !duplicate ? Object.keys(snapshot.postBaseViews).length : 0,
  };
}
