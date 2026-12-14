import type { APIRoute } from 'astro';
import packageInfo from '../../../../package.json';
import { authenticate } from '../../../services/api';
import { getRuntime } from '../../../services/runtime';
import { getTheme } from '../../../themes/registry';

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'posts-read');
  if (!auth.ok) return auth.response;
  const token = request.headers.get('authorization')!.split(/\s+/u)[1]!;
  const device = rt.state.cliCredential(token);
  const site = rt.repo.site();
  const activeTheme = getTheme(site.theme);
  return Response.json({
    username: rt.state.username(),
    scope: device ? device.scope ?? 'posts' : 'api-token',
    version: packageInfo.version,
    theme: site.theme,
    ...(activeTheme?.version && { themeVersion: activeTheme.version }),
    ...(device && { expiresAt: device.expiresAt, source: device.source ?? 'device' }),
  }, { headers: { 'Cache-Control': 'no-store' } });
};
