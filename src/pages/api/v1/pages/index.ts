import { authenticateContent, listContent } from '../../../../services/content-api';
import type { APIRoute } from 'astro';
import { pageInputSchema } from '../../../../schema/page-api';
import { apiError, blockedMediaHost, formatZodIssue, mapError, readJson, requestIdOf, withIdempotency } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { toPageJson } from '../../../../services/serialize';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('pages', request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const result = listContent(rt, 'page', request, url);
  if (result instanceof Response) return result;
  const items = result.items.map(item => toPageJson(item, rt.repo.site()));
  return Response.json({ ...result, items }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticateContent('pages', request, rt, clientAddress, 'publish');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = pageInputSchema.safeParse(body.value);
  if (!parsed.success) return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  const blocked = blockedMediaHost([parsed.data.cover, parsed.data.seo?.ogImage], rt.repo.site().mediaAllowedHosts);
  if (blocked) return apiError('validation_error', `图片域名不在白名单中: ${blocked}`, requestId);
  return withIdempotency(request, rt, body.value, async () => ({
    status: 201, body: toPageJson(await rt.repo.create('page', parsed.data), rt.repo.site()),
  })).catch((error: unknown) => mapError(error, requestId));
};
