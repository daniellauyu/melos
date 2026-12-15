import type { APIRoute } from 'astro';
import { z } from 'zod';
import { apiError, authenticate, formatZodIssue, mapError, readJson, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import {
  collectPushUrls,
  filterUnpushedUrls,
  pushUrlsToSearchEngines,
  readSeoPushHistory,
  readSeoPushStatus,
  summarizePushCoverage,
  type SeoPushEngine,
} from '../../../../services/seo-push';

const pushRequestSchema = z.strictObject({
  ids: z.array(z.string().trim().min(1)).max(500).optional(),
  urls: z.array(z.string().trim().min(1)).max(500).optional(),
  all: z.boolean().optional(),
  unpushed: z.boolean().optional(),
  limit: z.number().int().min(1).max(2000).optional(),
  engines: z.array(z.enum(['baidu', 'indexnow'])).min(1).max(2).optional(),
});

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const { seo } = rt.repo.site();
  const [history, pushedUrls] = await Promise.all([readSeoPushHistory(rt), readSeoPushStatus(rt)]);
  const coverage = await summarizePushCoverage(rt, pushedUrls);
  return Response.json({
    config: {
      baiduPushEnabled: seo.baiduPushEnabled,
      baiduPushConfigured: Boolean(seo.baiduPushToken),
      indexnowEnabled: seo.indexnowEnabled,
      indexnowKey: seo.indexnowKey,
      autoPushOnPublish: seo.autoPushOnPublish,
    },
    coverage,
    pushedUrls,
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
    const { ids, urls, all, unpushed, limit, engines } = parsed.data;
    const site = rt.repo.site();
    const activeEngines: SeoPushEngine[] = engines?.length
      ? engines
      : [
          ...(site.seo.baiduPushEnabled && site.seo.baiduPushToken ? (['baidu'] as const) : []),
          ...(site.seo.indexnowEnabled && site.seo.indexnowKey ? (['indexnow'] as const) : []),
        ];
    let targets = collectPushUrls(rt, {
      ids,
      urls,
      all: all ?? (!ids?.length && !urls?.length),
    });
    if (!targets.length) {
      return apiError('validation_error', '没有可推送的已公开内容 URL。', requestId);
    }
    if (unpushed) {
      if (!activeEngines.length) {
        return apiError('validation_error', '请先开启百度推送或 IndexNow。', requestId);
      }
      targets = await filterUnpushedUrls(rt, targets, activeEngines, limit);
      if (!targets.length) {
        const coverage = await summarizePushCoverage(rt);
        return Response.json({ ok: true, skipped: true, message: '所选范围内所有内容均已推送。', coverage }, {
          headers: { 'Cache-Control': 'no-store' },
        });
      }
    } else if (limit !== undefined) {
      targets = targets.slice(0, limit);
    }
    const result = await pushUrlsToSearchEngines(rt, {
      urls: targets,
      engines,
      trigger: 'cli',
    });
    const coverage = await summarizePushCoverage(rt);
    return Response.json({ ok: true, ...result, coverage }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return mapError(error, requestId);
  }
};
