import { authenticateContent } from '../../../../services/content-api';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, blockedMediaHost, formatZodIssue, ifMatchOf, mapError, readJson, requestIdOf } from '../../../../services/api';
import { composeMomentBody, toMomentJson } from '../../../../services/serialize';
import { momentPatchSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('moments', request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const item = rt.repo.get('moment', params.id ?? '');
  if (!item) return apiError('not_found', '动态不存在', requestIdOf(request));
  return Response.json(toMomentJson(item), { headers: { ETag: item.etag, 'Cache-Control': 'no-store' } });
};

export const PATCH: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('moments', request, rt, clientAddress, 'publish');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const id = params.id ?? '';

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = momentPatchSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  }
  const input = parsed.data;
  if (input.images?.length) {
    const blocked = blockedMediaHost(input.images, rt.repo.site().mediaAllowedHosts);
    if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);
  }
  const current = rt.repo.get('moment', id);
  if (!current) return apiError('not_found', '动态不存在', requestId);

  try {
    const hasBodyChange = input.content !== undefined || input.images !== undefined;
    const next = await rt.repo.update(
      'moment',
      id,
      {
        body: hasBodyChange ? composeMomentBody(input.content ?? current.body, input.images ?? []) : undefined,
        tags: input.tags,
        draft: input.draft,
      },
      { ifMatch: ifMatchOf(request) },
    );
    return Response.json(toMomentJson(next), { headers: { ETag: next.etag, 'Cache-Control': 'no-store' } });
  } catch (err) {
    return mapError(err, requestId);
  }
};

export const DELETE: APIRoute = async ({ request, params, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('moments', request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  try {
    await rt.repo.remove('moment', params.id ?? '', { ifMatch: ifMatchOf(request) });
    return new Response(null, { status: 204 });
  } catch (err) {
    return mapError(err, requestId);
  }
};
