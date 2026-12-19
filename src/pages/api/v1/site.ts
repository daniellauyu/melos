import type { APIRoute } from 'astro';
import type { SiteConfig } from '../../../schema';
import { normalizeRedirectRules } from '../../../schema/permalinks';
import { siteSettingsPatchSchema } from '../../../schema/site-settings';
import { authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { getTheme } from '../../../themes/registry';
import { getRuntime } from '../../../services/runtime';
import { etagOf, RepoError } from '../../../store/repo';

const patchSchema = siteSettingsPatchSchema
  .refine((patch) => !patch.theme || getTheme(patch.theme), { message: '当前构建未包含该主题。', path: ['theme'] });

function snapshot(site: SiteConfig) {
  const { title, slogan, description, url, timezone, theme, themePackage, allowIndexing, seo, comment, post, permalinks } = site;
  const body = {
    title, slogan, description, url, timezone, theme, themePackage: themePackage ?? null, allowIndexing,
    seo: {
      keywords: seo.keywords,
      llmsTxtEnabled: seo.llmsTxtEnabled,
      defaultDescription: seo.defaultDescription,
      baiduPushEnabled: seo.baiduPushEnabled,
      baiduPushConfigured: Boolean(seo.baiduPushToken),
      indexnowEnabled: seo.indexnowEnabled,
      indexnowKey: seo.indexnowKey,
      autoPushOnPublish: seo.autoPushOnPublish,
      bingWebmasterConfigured: Boolean(seo.bingWebmasterApiKey),
    },
    comment: { hideOwnerInRecent: comment.hideOwnerInRecent },
    post: { showShare: post.showShare },
    permalinks: {
      legacySlugRedirect: permalinks.legacySlugRedirect,
      redirects: permalinks.redirects,
    },
  };
  return { body, etag: etagOf(JSON.stringify(body)) };
}

function reply(site: SiteConfig): Response {
  const { body, etag } = snapshot(site);
  return Response.json(body, { headers: { ETag: etag, 'Cache-Control': 'no-store' } });
}

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  return auth.ok ? reply(rt.repo.site()) : auth.response;
};

export const PATCH: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  try {
    const { seo, comment, post, permalinks, ...patch } = patchSchema.parse(body.value);
    const normalizedPermalinks = permalinks
      ? {
          ...permalinks,
          ...(permalinks.redirects !== undefined && { redirects: normalizeRedirectRules(permalinks.redirects) }),
        }
      : undefined;
    const expected = ifMatchOf(request);
    const site = await rt.repo.updateSite((current) => {
      if (expected && expected !== snapshot(current).etag) {
        throw new RepoError('precondition_failed', '站点设置已修改，请重新获取版本。');
      }
      return {
        ...patch,
        ...(seo && { seo: { ...current.seo, ...seo } }),
        ...(comment && { comment: { ...current.comment, ...comment } }),
        ...(post && { post: { ...current.post, ...post } }),
        ...(normalizedPermalinks && { permalinks: { ...current.permalinks, ...normalizedPermalinks } }),
        ...(patch.theme && { themePackage: undefined }),
      };
    });
    return reply(site);
  } catch (error) {
    return mapError(error, requestIdOf(request));
  }
};
