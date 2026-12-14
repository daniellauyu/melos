import type { APIRoute } from 'astro';
import { analyticsHistorySchema, MAX_ANALYTICS_IMPORT_BYTES } from '../../../../schema/analytics-history';
import { apiError, authenticate, mapError, readJson, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';

export const POST: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const site = rt.repo.site();
  if (!site.modules.analytics) return apiError('not_found', '统计模块未启用', requestId);
  const body = await readJson(request, MAX_ANALYTICS_IMPORT_BYTES);
  if (!body.ok) return body.response;
  try {
    const snapshot = analyticsHistorySchema.parse(body.value);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: site.timezone, dateStyle: 'short' }).format(Date.now());
    if (snapshot.timezone !== site.timezone || snapshot.through >= today) {
      return apiError('validation_error', '备份时区须与目标站一致，截止日期须早于目标站今天。', requestId);
    }
    const dryRun = url.searchParams.get('dryRun') === '1';
    const result = await rt.operations.importAnalytics(snapshot, dryRun, site.footer.visitOffset);
    if (!dryRun && !result.canApply) return apiError('conflict', '备份与生产统计或已导入区间重叠，请先预演并核对。', requestId);
    if (!Number.isSafeInteger(result.total)) return apiError('validation_error', '合并后的累计访问量超出安全整数范围。', requestId);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return mapError(error, requestId);
  }
};
