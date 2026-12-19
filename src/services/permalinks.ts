import { idPattern, slugSchema, type ModuleId, type SiteConfig } from '../schema';
import { defaultPermalinks, isSelfRedirect, normalizeRedirectFrom, pagePathConflict, permalinkPrefixes, type PermalinkSection } from '../schema/permalinks';
import { isPubliclyVisible, type ContentRepo, type ItemMeta, type StoredItem } from '../store/repo';

type LinkSite = Pick<SiteConfig, 'permalinks'>;
export const permalinkModules = {
  archives: 'archives', categories: 'taxonomy', tags: 'taxonomy',
  links: 'links', photos: 'photos', journals: 'moments',
} as const satisfies Record<PermalinkSection, ModuleId>;

export function postListPath({ permalinks }: LinkSite): string {
  const prefixInUse = permalinkPrefixes.some((key) => permalinks[key] === 'posts');
  return `/posts${prefixInUse ? '/list/index' : ''}${permalinks.suffix}`;
}

type LinkContent = Pick<StoredItem, 'kind' | 'id'> & { meta: Pick<ItemMeta, 'slug' | 'publishedAt' | 'createdAt'> };

export function contentPath(item: LinkContent, site: LinkSite = { permalinks: defaultPermalinks }, slug = item.meta.slug ?? ''): string {
  const settings = site.permalinks;
  if (item.kind === 'moment') return `/moments/${item.id}`;
  if (item.kind === 'page') return `${settings.pageStyle === 'nested' || pagePathConflict(slug, settings) ? '/pages' : ''}/${slug}${settings.suffix}`;

  const date = (item.meta.publishedAt ?? item.meta.createdAt).slice(0, 10).replaceAll('-', '/');
  const part = {
    slug,
    year: `${date.slice(0, 4)}/${slug}`,
    month: `${date.slice(0, 7)}/${slug}`,
    day: `${date}/${slug}`,
    id: item.id,
    'id-slug': `${item.id}/${slug}`,
  }[settings.postStyle];
  return `/${settings.archives}/${part}${settings.suffix}`;
}

export function sectionPath(
  site: LinkSite,
  section: PermalinkSection | 'search',
  term = '',
): string {
  if (section === 'search') return '/search';
  const settings = site.permalinks;
  const encodedTerm = encodeURIComponent(term).replace(/[!'()*]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `/${settings[section]}${encodedTerm ? `/${encodedTerm}` : ''}${settings.suffix}`;
}

export function taxonomyPath(site: LinkSite & Pick<SiteConfig, 'categories'>, section: 'categories' | 'tags', term: string) {
  const key = section === 'categories' ? site.categories.find((entry) => entry.name === term)?.slug ?? term : term;
  return sectionPath(site, section, key);
}

export function legacySectionPath(section: PermalinkSection) {
  return section === 'journals' ? '/moments' : `/browse/${section}`;
}

export function sectionForPath(site: LinkSite, pathname: string): PermalinkSection | undefined {
  const path = pathname.replace(/\/$/u, '');
  return permalinkPrefixes.find((key) =>
    path === legacySectionPath(key) || path === sectionPath(site, key)
    || ((key === 'categories' || key === 'tags') && path.startsWith(`/${site.permalinks[key]}/`) && path.endsWith(site.permalinks.suffix)));
}

export function postVisitPaths(item: StoredItem, site: LinkSite): Set<string> {
  return new Set([item.meta.slug ?? '', ...(item.meta.aliases ?? [])].flatMap((slug) =>
    [`/posts/${slug}`, contentPath(item, site, slug)]));
}

interface PublicRoute {
  module: ModuleId;
  path: string;
  internal: string;
  item?: StoredItem;
  term?: string;
  section?: PermalinkSection;
  categoryRedirect?: boolean;
}

function contentRoute(repo: ContentRepo, kind: 'post' | 'page', slug: string, id?: string): PublicRoute | undefined {
  if (id && !idPattern('post').test(id)) return undefined;
  if (!id && !slug) return undefined;
  if (slug && !slugSchema.safeParse(slug).success) return undefined;
  const item = id ? repo.get('post', id) : repo.findBySlug(kind, slug)?.item;
  if (!item || !isPubliclyVisible(item)) return undefined;
  if (id && slug && item.meta.slug !== slug && !item.meta.aliases?.includes(slug)) return undefined;
  return {
    module: kind === 'post' ? 'posts' : 'pages',
    path: contentPath(item, repo.site()),
    internal: kind === 'post' ? `/posts/${item.meta.slug}` : `/${item.meta.slug}`,
    item,
  };
}

function canonicalTagName(repo: ContentRepo, site: SiteConfig, rawTerm: string): string {
  const items = [
    ...(site.modules.posts ? repo.published('post') : []),
    ...(site.modules.moments ? repo.published('moment') : []),
  ];
  const target = rawTerm.toLowerCase();
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of new Set(item.meta.tags ?? [])) {
      if (tag === rawTerm) return rawTerm;
      if (tag.toLowerCase() === target) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'zh'))[0]?.[0] ?? rawTerm;
}

function appendQuery(base: string, search: string, key?: string, value?: string): string {
  if (!key || !value) return `${base}${search}`;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  params.set(key, value);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

function normalizeLegacySlug(raw: string): string | undefined {
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { return undefined; }
  const normalized = decoded.trim().toLowerCase().replace(/[_\s]+/gu, '-').replace(/^-+|-+$/gu, '');
  if (!normalized || !slugSchema.safeParse(normalized).success) return undefined;
  return normalized;
}

export function legacyPublicRedirect(repo: ContentRepo, pathname: string, search = ''): string | undefined {
  const site = repo.site();
  const location = pathname.replace(/\/$/u, '') || '/';
  const suffix = site.permalinks.suffix;

  // 1. 后台自定义 301 重定向规则（精确匹配优先）
  const customRule = site.permalinks.redirects?.find((rule) => normalizeRedirectFrom(rule.from) === location);
  if (customRule && !isSelfRedirect(location, customRule.to)) {
    return customRule.to.includes('?') || !search ? customRule.to : `${customRule.to}${search}`;
  }

  if (site.modules.posts) {
    const pageMatch = /^\/page\/([1-9]\d*)(?:\.html|\.htm)?$/u.exec(location);
    if (pageMatch) {
      const page = Number(pageMatch[1]);
      if (Number.isSafeInteger(page)) {
        const listBase = postListPath(site);
        return page === 1 ? `${listBase}${search}` : appendQuery(listBase, search, 'page', String(page));
      }
    }
  }

  for (const section of ['archives', 'categories', 'tags', 'journals', 'links'] as const) {
    if (location === `/${section}` && site.modules[permalinkModules[section]]) {
      const target = sectionPath(site, section);
      if (target !== location) return `${target}${search}`;
    }
  }

  if (site.modules.taxonomy) {
    const taxMatch = /^\/(tags|categories)\/([^/]+?)(?:\/page\/([1-9]\d*))?(?:\.html|\.htm)?$/u.exec(location);
    if (taxMatch) {
      const section = taxMatch[1] as 'tags' | 'categories';
      const rawSeg = taxMatch[2]!;
      const pageNum = taxMatch[3] ? Number(taxMatch[3]) : undefined;
      let term: string;
      try { term = decodeURIComponent(rawSeg); } catch { return undefined; }
      if (!term || term.length > 100) return undefined;
      const isPlainSuffixless = !taxMatch[3] && !suffix;
      if (isPlainSuffixless) return undefined;
      let resolved = term;
      if (section === 'categories') {
        const category = site.categories.find(entry => entry.slug.toLowerCase() === term.toLowerCase() || entry.name === term)
          ?? (() => {
            const redirects = site.categoryRedirects ?? {};
            const oldSlug = Object.keys(redirects).find(k => k.toLowerCase() === term.toLowerCase());
            return oldSlug ? site.categories.find(entry => entry.slug === redirects[oldSlug]) : undefined;
          })();
        if (category) resolved = category.slug;
      } else {
        resolved = canonicalTagName(repo, site, term);
      }
      const base = taxonomyPath(site, section, resolved);
      if (base === location && !pageNum) return undefined;
      return pageNum && pageNum > 1 ? appendQuery(base, search, 'p', String(pageNum)) : `${base}${search}`;
    }
  }

  // 2. 自动兼容旧站文章与页面链接（后台可开关，默认开启）
  if (site.permalinks.legacySlugRedirect) {
    if (site.modules.seo && (location === '/sitemap.html' || location === '/sitemap.htm')) {
      return `/sitemap.xml${search}`;
    }

    const segments = location.slice(1).split('/').filter(Boolean);
    const stripExt = (seg: string) => seg.replace(/\.(?:html|htm)$/iu, '');

    if (site.modules.posts) {
      let rawPostSlug: string | undefined;
      if (segments.length === 2 && (segments[0] === site.permalinks.archives || segments[0] === 'archives')) {
        rawPostSlug = stripExt(segments[1]!);
      } else if (segments.length === 1 && /\.(?:html|htm)$/iu.test(segments[0]!)) {
        rawPostSlug = stripExt(segments[0]!);
      }
      if (rawPostSlug) {
        const normalized = normalizeLegacySlug(rawPostSlug);
        if (normalized) {
          const post = repo.findBySlug('post', normalized)?.item;
          if (post && isPubliclyVisible(post)) {
            const target = contentPath(post, site);
            if (target !== location) return `${target}${search}`;
          }
        }
      }
    }

    if (site.modules.pages && segments.length === 1) {
      const normalized = normalizeLegacySlug(stripExt(segments[0]!));
      if (normalized) {
        const page = repo.findBySlug('page', normalized)?.item;
        if (page && isPubliclyVisible(page)) {
          const target = contentPath(page, site);
          if (target !== location) return `${target}${search}`;
        }
      }
    }
  }

  return undefined;
}

export function resolvePublicRoute(repo: ContentRepo, pathname: string): PublicRoute | undefined {
  const site = repo.site();
  const settings = site.permalinks;
  const location = pathname.replace(/\/$/u, '') || '/';
  for (const section of permalinkPrefixes) {
    const legacy = legacySectionPath(section);
    const base = sectionPath(site, section);
    if (location === base) return { module: permalinkModules[section], path: base, internal: legacy, section };
  }
  const postList = postListPath(site);
  if (location === '/posts' || location === postList) {
    return { module: 'posts', path: postList, internal: '/posts' };
  }

  if (location.endsWith(settings.suffix)) {
    const segments = location.slice(1, -settings.suffix.length).split('/');
    const [segment, ...rest] = segments;
    const section = permalinkPrefixes.find((key) => settings[key] === segment);
    if ((section === 'categories' || section === 'tags') && rest.length === 1 && rest[0]) {
      let term: string;
      try { term = decodeURIComponent(rest[0]); } catch { return undefined; }
      if (term.length > 100) return undefined;
      let category = section === 'categories'
        ? site.categories.find((entry) => entry.slug.toLowerCase() === term.toLowerCase() || entry.name === term)
        : undefined;
      let categoryRedirect = false;
      if (section === 'categories' && !category) {
        const redirects = site.categoryRedirects ?? {};
        const oldSlug = Object.keys(redirects).find(key => key.toLowerCase() === term.toLowerCase());
        if (oldSlug) {
          category = site.categories.find(entry => entry.slug === redirects[oldSlug]);
          categoryRedirect = Boolean(category);
        }
      }
      const canonicalTag = section === 'tags' ? canonicalTagName(repo, site, term) : term;
      if (section === 'tags' && canonicalTag !== term) categoryRedirect = true;
      return { module: 'taxonomy', path: sectionPath(site, section, category?.slug ?? canonicalTag),
        internal: legacySectionPath(section), term: category?.name ?? canonicalTag, section, categoryRedirect };
    }
    if (section === 'archives' && rest.length) {
      const style = settings.postStyle;
      const route = style === 'id' && rest.length === 1 ? contentRoute(repo, 'post', '', rest[0])
        : style === 'id-slug' && rest.length === 2 ? contentRoute(repo, 'post', rest[1]!, rest[0])
        : style !== 'id' && style !== 'id-slug' ? contentRoute(repo, 'post', rest.at(-1)!) : undefined;
      if (!route?.item) return undefined;
      const requested = contentPath(route.item, site, rest.at(-1));
      return location === route.path || location === requested ? route : undefined;
    }
    if ((settings.pageStyle === 'root' && segments.length === 1) ||
        (segment === 'pages' && rest.length === 1 && (settings.pageStyle === 'nested' || pagePathConflict(rest[0]!, settings)))) {
      return contentRoute(repo, 'page', segments.at(-1)!);
    }
  }
  return undefined;
}
