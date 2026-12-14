import type { APIRoute } from 'astro';
import { parseAnalyticsReport } from '../../../../schema/analytics-report';
import { analyticsReport } from '../../../../services/analytics-report';
import { apiError, authenticate, formatZodIssue, mapError, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const site = rt.repo.site();
  if (!site.modules.analytics) return apiError('not_found', '统计模块未启用', requestId);
  const filters = parseAnalyticsReport(url.searchParams);
  if (!filters.success) return apiError('validation_error', formatZodIssue(filters.error), requestId);
  try {
    return Response.json(analyticsReport(await rt.operations.events(), filters.data, site.timezone), {
      headers: { 'Cache-Control': 'no-store', ...(url.searchParams.get('download') === '1'
        && { 'Content-Disposition': 'attachment; filename="melos-analytics-report.json"' }) },
    });
  } catch (error) {
    return mapError(error, requestId);
  }
};
