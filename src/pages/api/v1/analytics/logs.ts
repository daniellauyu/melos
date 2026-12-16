import type { APIRoute } from 'astro';
import { parseAccessLogFilters } from '../../../../schema/access-logs';
import { apiError, authenticate, formatZodIssue, mapError, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.analytics) return apiError('not_found', '统计模块未启用', requestId);
  const filters = parseAccessLogFilters(url.searchParams);
  if (!filters.success) return apiError('validation_error', formatZodIssue(filters.error), requestId);
  try {
    if (url.searchParams.get('format') === 'ndjson') {
      return new Response(rt.accessLogs.export(filters.data), {
        headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Disposition': 'attachment; filename="melos-access-logs.ndjson"' },
      });
    }
    const redact = url.searchParams.get('redact') === '1';
    return Response.json(await rt.accessLogs.query(filters.data, redact ? undefined : {}), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return mapError(error, requestId);
  }
};
