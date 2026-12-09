import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { discoverable, discoveryItem, escapeXml } from '../services/discovery';
import { renderMarkdown } from '../utils/markdown';

export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.rss) return new Response('Not Found', { status: 404 });
  const esc = escapeXml;
  const fullText = site.post.rssFullText;
  const entries = discoverable(rt.repo, site).slice(0, site.post.rssCount).map((item) => {
    const entry = discoveryItem(item, site);
    const url = esc(new URL(entry.href, site.url).href);
    const contentNode = fullText
      ? `<content:encoded><![CDATA[${renderMarkdown(item.body).replace(/\]\]>/gu, ']]]]><![CDATA[>')}]]></content:encoded>`
      : '';
    return `<item><title>${esc(entry.title)}</title><link>${url}</link><guid isPermaLink="false">${esc(new URL(`/#${item.id}`, site.url).href)}</guid><description>${esc(entry.description)}</description>${contentNode}<pubDate>${new Date(entry.date).toUTCString()}</pubDate></item>`;
  });
  const ns = fullText ? ' xmlns:content="http://purl.org/rss/1.0/modules/content/"' : '';
  const xml = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"${ns}><channel><title>${esc(site.title)}</title><link>${esc(site.url)}</link><description>${esc(site.description || site.slogan || site.title)}</description>${entries.join('')}</channel></rss>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'no-cache' } });
};
