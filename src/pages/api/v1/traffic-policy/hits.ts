import type { APIRoute } from 'astro';
import { parseAccessLogFilters } from '../../../../schema/access-logs';
import { apiError, authenticate, formatZodIssue, mapError, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const filter = new URLSearchParams(url.searchParams);
  filter.set('path', '/traffic/');
  const selection = parseAccessLogFilters(filter);
  if (!selection.success) return apiError('validation_error', formatZodIssue(selection.error), requestId);
  try {
    const timeZone = rt.repo.site().timezone;
    const { items, total, page, limit } = await rt.accessLogs.query(selection.data, { timeZone });
    const { counts, rules, byRule } = await rt.accessLogs.policyCounts(selection.data, timeZone);
    return Response.json({ timezone: timeZone, counts, rules, byRule, items, total, page, limit }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return mapError(error, requestId);
  }
};
