import type { APIRoute } from 'astro';
import type { SiteConfig } from '../../../schema';
import { authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { configSnapshot, prepareConfig } from '../../../services/site-config';
import { getRuntime } from '../../../services/runtime';
import { RepoError } from '../../../store/repo';
import { getTheme } from '../../../themes/registry';

function reply(site: SiteConfig, preview = false) {
  const { body, etag } = configSnapshot(site);
  return Response.json(body, { headers: { 'Cache-Control': 'no-store', ...(!preview && { ETag: etag }) } });
}

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  return auth.ok ? reply(rt.repo.site()) : auth.response;
};

export const PATCH: APIRoute = async ({ request, clientAddress, url }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const body = await readJson(request, 1024 * 1024);
  if (!body.ok) return body.response;
  try {
    const expected = ifMatchOf(request);
    const apply = async (current: SiteConfig) => {
      if (!expected || expected !== configSnapshot(current).etag) {
        throw new RepoError('precondition_failed', '请获取最新配置版本后重新提交。');
      }
      return prepareConfig(current, body.value, {
        fields(id) {
          const theme = getTheme(id);
          return theme ? theme.settings?.flatMap(group => group.fields ?? []) ?? [] : undefined;
        },
        async layout(id) { return (await rt.themePackages.get(id))?.layout; },
      });
    };
    if (url.searchParams.get('dryRun') === '1') return reply(await apply(rt.repo.site()), true);
    return reply(await rt.repo.updateSite(apply));
  } catch (error) {
    return mapError(error, requestIdOf(request));
  }
};
