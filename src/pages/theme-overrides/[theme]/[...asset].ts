import type { APIRoute } from 'astro';
import { getRuntime } from '../../../services/runtime';
import { readThemeOverrideAsset } from '../../../services/theme-overrides';

export const GET: APIRoute = async ({ params, url }) => {
  const theme = params.theme ?? '';
  const asset = params.asset ?? '';
  if (!theme || !asset) return new Response('Not Found', { status: 404 });
  const rt = await getRuntime();
  const file = readThemeOverrideAsset(rt.paths.stateDir, theme, asset);
  if (!file) return new Response('Not Found', { status: 404 });
  const hasVersion = Boolean(url.searchParams.get('v'));
  return new Response(new Uint8Array(file.body), {
    headers: {
      'Content-Type': file.contentType,
      'Cache-Control': hasVersion ? 'public, max-age=31536000, immutable' : 'no-cache',
    },
  });
};
