import type { SiteConfig } from '../schema';
import type { StoredItem } from '../store/repo';
import { excerpt } from '../utils/markdown';

export function pageSeo({
  site, pathname, title, description, ogImage, content, preview, noindex,
}: {
  site: SiteConfig;
  pathname: string;
  title: string;
  description: string;
  ogImage: string;
  content?: StoredItem;
  preview: boolean;
  noindex: boolean;
}) {
  const active = Boolean(site.modules.seo) && !preview;
  const override = active ? content?.meta.seo : undefined;
  const blocked = preview || noindex || !site.allowIndexing || Boolean(content?.meta.seo?.noindex);
  const pageTitle = override?.title || (site.seo.titleTemplate || '%s · %site')
    .replace(/%site|%s/g, (token) => token === '%site' ? site.title : title);
  const homeDescription = active && pathname === '/' && !content ? site.seo.defaultDescription : '';
  const summary = override?.description || homeDescription || description || content?.meta.description
    || (content && excerpt(content.body, 180)) || site.seo.defaultDescription || site.description;
  const image = override?.ogImage || ogImage || content?.meta.cover || site.seo.defaultOgImage;
  const keywords = [override?.keywords, content?.meta.tags, site.seo.keywords].find((list) => list?.length)?.join(',');
  const url = new URL(pathname, site.url).href;
  const canonical = active && !blocked ? override?.canonical || url : undefined;
  const article = content?.kind === 'post' && content.meta.publishedAt;
  const structuredData = canonical && (article || pathname === '/') ? JSON.stringify({
    '@context': 'https://schema.org',
    '@type': article ? 'BlogPosting' : 'WebSite',
    url: canonical,
    ...(article && {
      headline: content.meta.title,
      datePublished: content.meta.publishedAt,
      dateModified: content.meta.updatedAt,
      mainEntityOfPage: canonical,
      ...(image && { image }),
    }),
    ...(!article && { name: site.title }),
    ...(summary && { description: summary }),
  }).replace(/</g, '\\u003c') : undefined;
  return { active, pageTitle, summary, image, keywords, canonical, structuredData, article, blocked };
}
