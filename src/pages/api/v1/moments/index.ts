import { authenticateContent, listContent } from '../../../../services/content-api';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, blockedMediaHost, formatZodIssue, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { composeMomentBody, toMomentJson } from '../../../../services/serialize';
import { momentCreateSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('moments', request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const result = listContent(rt, 'moment', request, url);
  if (result instanceof Response) return result;
  const items = result.items.map(toMomentJson);
  return Response.json({ ...result, items }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('moments', request, rt, clientAddress, 'publish');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);

  const body = await readJson(request);
  if (!body.ok) return body.response;

  const parsed = momentCreateSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  }
  const input = parsed.data;
  if (!input.content.trim() && input.images.length === 0) {
    return apiError('validation_error', '动态内容或图片至少提供一项', requestId);
  }
  const blocked = blockedMediaHost(input.images, rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);

  return withIdempotency(request, rt, body.value, async () => {
    const item = await rt.repo.create('moment', {
      body: composeMomentBody(input.content, input.images),
      tags: input.tags,
      draft: input.draft,
    });
    return { status: 201, body: toMomentJson(item) };
  }).catch((err: unknown) => mapError(err, requestId));
};
