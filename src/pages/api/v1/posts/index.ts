import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, authenticate, blockedMediaHost, formatZodIssue, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { toPostJson } from '../../../../services/serialize';
import { postInputSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'posts-read');
  if (!auth.ok) return auth.response;
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));
  const status = url.searchParams.get('status');
  if (status && !['all', 'draft', 'published'].includes(status)) {
    return apiError('bad_request', 'status 仅支持 all、draft、published', requestIdOf(request));
  }
  const all = rt.repo.all('post').filter((item) =>
    !status || status === 'all' || item.meta.draft === (status === 'draft'));
  const items = all.slice((page - 1) * limit, page * limit).map((item) => toPostJson(item, rt.repo.site()));
  return Response.json({ items, page, limit, total: all.length }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'posts');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = postInputSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  }
  const input = parsed.data;
  const blocked = blockedMediaHost([input.cover, input.seo?.ogImage], rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);

  return withIdempotency(request, rt, body.value, async () => {
    const item = await rt.repo.create('post', {
      title: input.title,
      slug: input.slug,
      description: input.description,
      categories: input.categories,
      tags: input.tags,
      cover: input.cover,
      pinned: input.pinned,
      toc: input.toc,
      copyright: input.copyright,
      seo: input.seo,
      body: input.body,
      draft: input.draft,
    });
    return { status: 201, body: toPostJson(item, rt.repo.site()) };
  }).catch((err: unknown) => mapError(err, requestId));
};
