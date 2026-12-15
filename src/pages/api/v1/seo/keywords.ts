import type { APIRoute } from 'astro';
import { authenticate } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { getSearchKeywordInsights } from '../../../../services/search-insights';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const rawDays = Number(url.searchParams.get('days') ?? 30);
  const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.floor(rawDays) : 30;
  const data = await getSearchKeywordInsights(rt, days);
  return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
};
