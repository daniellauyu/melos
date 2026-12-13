import { idPattern, slugSchema, type ModuleId, type SiteConfig } from '../schema';
import { defaultPermalinks, pagePathConflict, permalinkPrefixes, type PermalinkSection } from '../schema/permalinks';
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
      return { module: 'taxonomy', path: sectionPath(site, section, category?.slug ?? term),
        internal: legacySectionPath(section), term: category?.name ?? term, section, categoryRedirect };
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
