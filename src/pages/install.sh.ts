import type { APIRoute } from 'astro';
import { loadCliBundle, renderInstallSh, resolveCliOrigin } from '../services/cli-dist';
import { getRuntime } from '../services/runtime';

export const GET: APIRoute = async ({ request, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const bundle = await loadCliBundle();
  if (!bundle) {
    return new Response('# Melos CLI 产物尚未构建，请在服务端执行 npm run build:cli。\nexit 1\n', {
      status: 503,
      headers: { 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const origin = resolveCliOrigin(request, rt.repo.site().url, rt.trustProxy);
  const script = renderInstallSh(origin, bundle.version, bundle.sha256);
  return new Response(script, {
    status: 200,
    headers: {
      'Content-Type': 'text/x-shellscript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Melos-Version': bundle.version,
    },
  });
};
