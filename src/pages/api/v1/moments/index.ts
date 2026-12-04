import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, authenticate, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { composeMomentBody, toMomentJson } from '../../../../services/serialize';
import { momentCreateSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, url }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt);
  if (!auth.ok) return auth.response;
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));
  const all = rt.repo.all('moment');
  const items = all.slice((page - 1) * limit, page * limit).map(toMomentJson);
  return Response.json({ items, page, limit, total: all.length }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt);
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);

  const body = await readJson(request);
  if (!body.ok) return body.response;

  const parsed = momentCreateSchema.safeParse(body.value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return apiError('validation_error', `${first?.path.join('.') ?? ''}: ${first?.message ?? '校验失败'}`, requestId);
  }
  const input = parsed.data;
  if (!input.content.trim() && input.images.length === 0) {
    return apiError('validation_error', '动态内容或图片至少提供一项', requestId);
  }
  const allowed = rt.repo.site().mediaAllowedHosts;
  if (allowed.length > 0) {
    const blocked = input.images.find((u) => !allowed.includes(new URL(u).hostname));
    if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${new URL(blocked).hostname}`, requestId);
  }

  return withIdempotency(request, rt, body.value, async () => {
    const item = await rt.repo.create('moment', {
      body: composeMomentBody(input.content, input.images),
      tags: input.tags,
      draft: input.draft,
    });
    return { status: 201, body: toMomentJson(item) };
  }).catch((err: unknown) => mapError(err, requestId));
};
