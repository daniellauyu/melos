import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { discoverable, discoveryItem, escapeXml } from '../services/discovery';

export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.seo) return new Response('Not Found', { status: 404 });
  const entries = site.allowIndexing ? [
    { href: '/', date: '' },
    ...discoverable(rt.repo, site, true).map((item) => discoveryItem(item, site)),
  ] : [];
  const xml = `<?xml version="1.0" encoding="utf-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map(({ href, date }) =>
    `<url><loc>${escapeXml(new URL(href, site.url).href)}</loc>${date ? `<lastmod>${escapeXml(date)}</lastmod>` : ''}</url>`).join('')}</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' } });
};
