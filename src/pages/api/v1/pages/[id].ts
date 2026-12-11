import type { APIRoute } from 'astro';
import { pagePatchSchema } from '../../../../schema/page-api';
import { apiError, authenticate, blockedMediaHost, formatZodIssue, ifMatchOf, mapError, readJson, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { toPageJson } from '../../../../services/serialize';

function reply(item: Parameters<typeof toPageJson>[0], site: Parameters<typeof toPageJson>[1]) {
  return Response.json(toPageJson(item, site), { headers: { 'Cache-Control': 'no-store', ETag: item.etag } });
}

export const GET: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const item = rt.repo.site().modules.pages && rt.repo.get('page', params.id ?? '');
  return item ? reply(item, rt.repo.site()) : apiError('not_found', '页面不存在或模块未启用', requestIdOf(request));
};

export const PATCH: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'publish');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.pages) return apiError('not_found', '页面模块未启用', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const input = pagePatchSchema.safeParse(body.value);
  if (!input.success) return apiError('validation_error', formatZodIssue(input.error), requestId);
  const blocked = blockedMediaHost([input.data.seo?.ogImage], rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);
  try { return reply(await rt.repo.update('page', params.id ?? '', input.data, { ifMatch: ifMatchOf(request) }), rt.repo.site()); }
  catch (error) { return mapError(error, requestId); }
};

export const DELETE: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.pages) return apiError('not_found', '页面模块未启用', requestId);
  try {
    await rt.repo.remove('page', params.id ?? '', { ifMatch: ifMatchOf(request) });
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return mapError(error, requestId); }
};
