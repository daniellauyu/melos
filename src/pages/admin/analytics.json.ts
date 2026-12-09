import type { APIRoute } from 'astro';
import { readAnalyticsSummary, type AnalyticsRange } from '../../services/analytics';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.admin) return new Response(null, { status: 401 });
  const rt = await getRuntime();
  const rawRange = Number(url.searchParams.get('range') ?? '30');
  const range: AnalyticsRange = ([7, 30, 90, 365] as const).includes(rawRange as AnalyticsRange)
    ? (rawRange as AnalyticsRange)
    : 30;
  const summary = await readAnalyticsSummary(rt, range);
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...summary }, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
};
