import type { SeoMeta, SiteConfig } from '../schema';
import type { StoredItem } from '../store/repo';
import { excerpt, markdownReferences } from '../utils/markdown';

function shareImageUrl(source: string, base: string): string | undefined {
  if (!source || !URL.canParse(source, base)) return undefined;
  const url = new URL(source, base);
  if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href;
}

export function resolvePublishShareSeo(
  site: SiteConfig,
  input: { description?: string; cover?: string; body?: string; seo?: Partial<SeoMeta> | null },
  current?: StoredItem,
): Partial<SeoMeta> {
  const baseSeo: Partial<SeoMeta> = {
    ...(input.seo === null ? {} : current?.meta.seo),
    ...(input.seo && typeof input.seo === 'object' ? input.seo : {}),
  };
  const effectiveDescription = (input.description ?? current?.meta.description ?? '').trim();
  const effectiveBody = input.body ?? current?.body ?? '';
  const effectiveCover = (input.cover ?? current?.meta.cover ?? '').trim();

  if (!baseSeo.description?.trim()) {
    const fallbackDesc = (effectiveDescription || excerpt(effectiveBody, site.post.excerptLength)).slice(0, 300).trim();
    if (fallbackDesc) baseSeo.description = fallbackDesc;
  }

  if (!baseSeo.ogImage?.trim()) {
    const fallbackImage =
      shareImageUrl(effectiveCover, site.url)
      || shareImageUrl(site.siteLogo || site.logo || site.logoDark || site.seo.defaultOgImage, site.url)
      || new URL('/melos-brand/offbeat-day-mark.svg', site.url).href;
    if (fallbackImage) baseSeo.ogImage = fallbackImage;
  }

  return baseSeo;
}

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
  const url = new URL(pathname, site.url).href;
  const article = content?.kind === 'post' && content.meta.publishedAt;
  let image = shareImageUrl(override?.ogImage || ogImage || content?.meta.cover || '', url);
  if (active && article && !image) {
    for (const ref of markdownReferences(content.body)) {
      if (ref.type !== 'image') continue;
      image = shareImageUrl(ref.url, url);
      if (image) break;
    }
  }
  image ||= shareImageUrl(site.seo.defaultOgImage, url);
  if (!image && article) image = shareImageUrl(site.siteLogo || site.logo || site.logoDark, url);
  const keywords = [override?.keywords, content?.meta.tags, site.seo.keywords].find((list) => list?.length)?.join(',');
  const canonical = active && !blocked ? override?.canonical || url : undefined;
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
  const shareUrl = canonical ?? (article ? url : undefined);
  return { active, pageTitle, summary, image, keywords, canonical, shareUrl, structuredData, article, blocked };
}
