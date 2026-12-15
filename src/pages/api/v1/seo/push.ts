import type { APIRoute } from 'astro';
import { z } from 'zod';
import { apiError, authenticate, formatZodIssue, mapError, readJson, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { collectPushUrls, pushUrlsToSearchEngines, readSeoPushHistory } from '../../../../services/seo-push';

const pushRequestSchema = z.strictObject({
  ids: z.array(z.string().trim().min(1)).max(500).optional(),
  urls: z.array(z.string().trim().min(1)).max(500).optional(),
  all: z.boolean().optional(),
  engines: z.array(z.enum(['baidu', 'indexnow'])).min(1).max(2).optional(),
});

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const { seo } = rt.repo.site();
  const history = await readSeoPushHistory(rt);
  return Response.json({
    config: {
      baiduPushEnabled: seo.baiduPushEnabled,
      baiduPushConfigured: Boolean(seo.baiduPushToken),
      indexnowEnabled: seo.indexnowEnabled,
      indexnowKey: seo.indexnowKey,
      autoPushOnPublish: seo.autoPushOnPublish,
    },
    history,
  }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = pushRequestSchema.safeParse(body.value ?? {});
  if (!parsed.success) {
    return apiError('validation_error', formatZodIssue(parsed.error), requestId);
  }
  try {
    const { ids, urls, all, engines } = parsed.data;
    const targets = collectPushUrls(rt, {
      ids,
      urls,
      all: all ?? (!ids?.length && !urls?.length),
    });
    if (!targets.length) {
      return apiError('validation_error', '没有可推送的已公开内容 URL。', requestId);
    }
    const result = await pushUrlsToSearchEngines(rt, {
      urls: targets,
      engines,
      trigger: 'cli',
    });
    return Response.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return mapError(error, requestId);
  }
};
