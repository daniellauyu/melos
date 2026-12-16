import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { renderLlmsTxt } from '../services/discovery';

export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.seo || !site.seo.llmsTxtEnabled) {
    return new Response('Not Found', { status: 404 });
  }
  const headers: Record<string, string> = {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  if (!site.allowIndexing) headers['X-Robots-Tag'] = 'noindex, nofollow';
  return new Response(renderLlmsTxt(rt.repo, site), { headers });
};
