import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { discoveryItem, escapeXml } from '../services/discovery';
import { renderMarkdown } from '../utils/markdown';

function cdata(value: string): string {
  return `<![CDATA[${value.replace(/\]\]>/gu, ']]]]><![CDATA[>')}]]>`;
}

export const GET: APIRoute = async () => {
  const { repo } = await getRuntime();
  const site = repo.site();
  if (!site.modules.rss) return new Response('Not Found', { status: 404 });

  const posts = site.modules.posts ? repo.published('post') : [];
  posts.sort((a, b) =>
    Date.parse(b.meta.publishedAt!) - Date.parse(a.meta.publishedAt!) || b.id.localeCompare(a.id));
  const items = posts.slice(0, site.post.rssCount).map((item) => {
    const entry = discoveryItem(item, site);
    const url = new URL(entry.href, site.url).href;
    const description = site.post.rssFullText
      ? renderMarkdown(item.body, url)
      : escapeXml(entry.description);
    return [
      '    <item>',
      `      <title>${cdata(entry.title)}</title>`,
      `      <link>${escapeXml(url)}</link>`,
      `      <description>${cdata(description)}</description>`,
      `      <pubDate>${new Date(entry.date).toUTCString()}</pubDate>`,
      '    </item>',
    ].join('\n');
  });
  const title = site.slogan ? `${site.title}-${site.slogan}` : site.title;
  const latest = posts[0]?.meta.publishedAt;
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(site.url)}</link>`,
    `    <description>${escapeXml(site.description || site.slogan || site.title)}</description>`,
    '    <generator>Melos</generator>',
    ...(latest ? [`    <lastBuildDate>${new Date(latest).toUTCString()}</lastBuildDate>`] : []),
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'no-cache' } });
};
