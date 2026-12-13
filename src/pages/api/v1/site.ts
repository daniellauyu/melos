import type { APIRoute } from 'astro';
import { siteSchema, type SiteConfig } from '../../../schema';
import { authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { getTheme } from '../../../themes/registry';
import { getRuntime } from '../../../services/runtime';
import { etagOf, RepoError } from '../../../store/repo';

const { slogan, description } = siteSchema.shape;
const patchSchema = siteSchema.pick({ title: true, slogan: true, description: true, url: true, timezone: true, theme: true })
  .extend({ slogan: slogan.unwrap(), description: description.unwrap() })
  .strict()
  .partial()
  .refine((patch) => !patch.theme || getTheme(patch.theme), { message: '当前构建未包含该主题。', path: ['theme'] });

function snapshot(site: SiteConfig) {
  const { title, slogan, description, url, timezone, theme, themePackage } = site;
  const body = { title, slogan, description, url, timezone, theme, themePackage: themePackage ?? null };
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
    const patch = patchSchema.parse(body.value);
    const expected = ifMatchOf(request);
    const site = await rt.repo.updateSite((current) => {
      if (expected && expected !== snapshot(current).etag) {
        throw new RepoError('precondition_failed', '站点设置已修改，请重新获取版本。');
      }
      return { ...patch, ...(patch.theme && { themePackage: undefined }) };
    });
    return reply(site);
  } catch (error) {
    return mapError(error, requestIdOf(request));
  }
};
