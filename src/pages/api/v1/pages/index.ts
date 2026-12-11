import type { APIRoute } from 'astro';
import { pageInputSchema } from '../../../../schema/page-api';
import { apiError, authenticate, blockedMediaHost, formatZodIssue, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { toPageJson } from '../../../../services/serialize';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.pages) return apiError('not_found', '页面模块未启用', requestId);
  const status = url.searchParams.get('status') ?? 'all';
  if (!['all', 'draft', 'published'].includes(status)) return apiError('bad_request', '无效的页面状态', requestId);
  const page = Number(url.searchParams.get('page') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    return apiError('bad_request', '分页参数无效', requestId);
  }
  const entries = rt.repo.all('page').filter((item) => status === 'all' || item.meta.draft === (status === 'draft'));
  return Response.json({ items: entries.slice((page - 1) * limit, page * limit).map((item) => toPageJson(item, rt.repo.site())), page, limit, total: entries.length },
    { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'publish');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.pages) return apiError('not_found', '页面模块未启用', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = pageInputSchema.safeParse(body.value);
  if (!parsed.success) return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  const blocked = blockedMediaHost([parsed.data.seo?.ogImage], rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);
  return withIdempotency(request, rt, body.value, async () => ({
    status: 201, body: toPageJson(await rt.repo.create('page', parsed.data), rt.repo.site()),
  })).catch((error: unknown) => mapError(error, requestId));
};
