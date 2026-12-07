import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';

export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const site = rt.repo.site();

  let body: string;
  if (!site.allowIndexing) {
    body = 'User-agent: *\nDisallow: /\n';
  } else {
    const extra = site.seo.robotsTxt.trim();
    const base = 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\n';
    body = extra ? `${base}\n${extra}\n` : base;
  }

  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
