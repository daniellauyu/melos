import type { APIRoute } from 'astro';
import { apiError, authenticate, requestIdOf } from '../../../services/api';
import { readAnalyticsSummary } from '../../../services/analytics';
import { getRuntime } from '../../../services/runtime';
import { buildTelemetryOverview } from '../../../services/telemetry-report';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const site = rt.repo.site();
  if (!site.modules.analytics) return apiError('not_found', '统计模块未启用', requestId);
  const range = Number(url.searchParams.get('range') ?? 30);
  if (range !== 7 && range !== 30 && range !== 90 && range !== 365) return apiError('bad_request', '统计周期须为 7、30、90 或 365 天', requestId);
  const summary = await readAnalyticsSummary(rt, range);
  const telemetryDays = Math.min(range, 180);
  const nowMs = Date.now();
  const cur = rt.telemetry.readRange(nowMs - telemetryDays * 86_400_000, nowMs);
  const prev = rt.telemetry.readRange(nowMs - telemetryDays * 2 * 86_400_000, nowMs - telemetryDays * 86_400_000 - 1);
  const sessions = buildTelemetryOverview(cur, prev, telemetryDays, site.timezone, nowMs);
  return Response.json({ ...summary, sessions }, { headers: { 'Cache-Control': 'no-store' } });
};
