import type { APIRoute } from 'astro';
import { siteForTheme } from '../../schema';
import { buildAnalyticsSummary, type AnalyticsRange } from '../../services/analytics';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.admin) return new Response(null, { status: 401 });
  const rt = await getRuntime();
  const site = siteForTheme(rt.repo.site());
  const rawRange = Number(url.searchParams.get('range') ?? '30');
  const range: AnalyticsRange = ([7, 30, 90, 365] as const).includes(rawRange as AnalyticsRange)
    ? (rawRange as AnalyticsRange)
    : 30;
  const [visits, events, likes] = await Promise.all([
    rt.operations.visits().catch(() => ({})),
    rt.operations.events().catch(() => ({ days: {}, recent: [] })),
    rt.operations.likes().catch(() => ({})),
  ]);
  const lifetime = (await rt.operations.lifetimeVisits(visits).catch(() => 0)) + site.footer.visitOffset;
  const summary = buildAnalyticsSummary({
    range,
    timezone: site.timezone,
    online: rt.presence.count(),
    lifetimeVisits: lifetime,
    visits,
    events,
    likes,
    repo: rt.repo,
  });
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...summary }, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
};
