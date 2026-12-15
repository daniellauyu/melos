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
    const manualAgents = new Set(extra.split(/\r?\n/u).flatMap(line => {
      const match = /^\s*user-agent\s*:\s*([^#\s]+)/iu.exec(line);
      return match?.[1] ? [match[1].toLowerCase()] : [];
    }));
    for (const agent of new Set(site.seo.robotsDisallowAi)) {
      if (!manualAgents.has(agent.toLowerCase())) body += `\nUser-agent: ${agent}\nDisallow: /\n`;
    }
    if (site.modules.seo) body += `Sitemap: ${new URL('/sitemap.xml', site.url).href}\n`;
  }

  return new Response(body, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
};
