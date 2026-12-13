import { authenticateContent, listContent } from '../../../../services/content-api';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../../../services/runtime';
import { apiError, blockedMediaHost, formatZodIssue, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { toPostJson } from '../../../../services/serialize';
import { postInputSchema } from '../../../../schema';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('posts', request, rt, clientAddress, 'posts-read');
  if (!auth.ok) return auth.response;
  const result = listContent(rt, 'post', request, url);
  if (result instanceof Response) return result;
  const items = result.items.map(item => toPostJson(item, rt.repo.site()));
  return Response.json({ ...result, items }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('posts', request, rt, clientAddress, 'posts');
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
      banner: input.banner,
      copyright: input.copyright,
      seo: input.seo,
      body: input.body,
      draft: input.draft,
    });
    return { status: 201, body: toPostJson(item, rt.repo.site()) };
  }).catch((err: unknown) => mapError(err, requestId));
};
