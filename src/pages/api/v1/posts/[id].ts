import { authenticateContent } from '../../../../services/content-api';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, blockedMediaHost, formatZodIssue, ifMatchOf, mapError, readJson, requestIdOf } from '../../../../services/api';
import { toPostJson } from '../../../../services/serialize';
import { resolvePublishShareSeo } from '../../../../services/seo';
import { triggerAutoPushForItem } from '../../../../services/seo-push';
import { postPatchSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('posts', request, rt, clientAddress, 'posts-read');
  if (!auth.ok) return auth.response;
  const item = rt.repo.get('post', params.id ?? '');
  if (!item) return apiError('not_found', '文章不存在', requestIdOf(request));
  return Response.json(toPostJson(item, rt.repo.site()), { headers: { ETag: item.etag, 'Cache-Control': 'no-store' } });
};

export const PATCH: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('posts', request, rt, clientAddress, 'posts');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = postPatchSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  }
  const blocked = blockedMediaHost([parsed.data.cover, parsed.data.seo?.ogImage], rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);
  try {
    const current = rt.repo.get('post', params.id ?? '');
    const patch = parsed.data.draft === false
      ? { ...parsed.data, seo: resolvePublishShareSeo(rt.repo.site(), parsed.data, current) }
      : parsed.data;
    const next = await rt.repo.update('post', params.id ?? '', patch, { ifMatch: ifMatchOf(request), mergeSeo: true });
    if (!next.meta.draft && parsed.data.draft === false) triggerAutoPushForItem(rt, next);
    return Response.json(toPostJson(next, rt.repo.site()), { headers: { ETag: next.etag, 'Cache-Control': 'no-store' } });
  } catch (err) {
    return mapError(err, requestId);
  }
};

export const DELETE: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('posts', request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  try {
    await rt.repo.remove('post', params.id ?? '', { ifMatch: ifMatchOf(request) });
    return new Response(null, { status: 204 });
  } catch (err) {
    return mapError(err, requestId);
  }
};
