import type { APIRoute } from 'astro';
import { loadCliBundle } from '../../services/cli-dist';

export const GET: APIRoute = async ({ locals }) => {
  locals.skipAnalytics = true;
  const bundle = await loadCliBundle();
  if (!bundle) {
    return new Response('Melos CLI 产物尚未构建，请在服务端执行 npm run build:cli。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(new Uint8Array(bundle.bytes), {
    status: 200,
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Disposition': 'attachment; filename="melos.mjs"',
      'Content-Length': String(bundle.size),
      'Cache-Control': 'no-cache',
      'X-Melos-Version': bundle.version,
      'X-Melos-SHA256': bundle.sha256,
    },
  });
};
