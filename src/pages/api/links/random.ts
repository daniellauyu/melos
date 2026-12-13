import { randomInt } from 'node:crypto';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../../services/runtime';
import { sectionPath } from '../../../services/permalinks';

export const GET: APIRoute = async () => {
  const { repo } = await getRuntime();
  const site = repo.site();
  if (!site.modules.links) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const links = site.links.filter((link) => link.status === 'approved' && (!link.group || link.group === '友情链接'));
  return new Response(null, { status: 302, headers: {
    'Cache-Control': 'no-store',
    Location: links.length ? new URL(links[randomInt(links.length)]!.url).href : sectionPath(site, 'links'),
  } });
};
