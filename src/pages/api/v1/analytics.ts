import type { APIRoute } from 'astro';
import { apiError, authenticate, requestIdOf } from '../../../services/api';
import { readAnalyticsSummary } from '../../../services/analytics';
import { getRuntime } from '../../../services/runtime';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.analytics) return apiError('not_found', '统计模块未启用', requestId);
  const range = Number(url.searchParams.get('range') ?? 30);
  if (range !== 7 && range !== 30 && range !== 90 && range !== 365) return apiError('bad_request', '统计周期须为 7、30、90 或 365 天', requestId);
  return Response.json(await readAnalyticsSummary(rt, range), { headers: { 'Cache-Control': 'no-store' } });
};
