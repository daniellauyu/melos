import { contentPath, legacySectionPath, permalinkModules, postListPath, resolvePublicRoute, sectionForPath, sectionPath, taxonomyPath } from './permalinks';
import { idPattern, type SiteConfig } from '../schema';
import { menuHref, type MenuGroup, type MenuIconId } from '../schema/menus';
import { isPubliclyVisible, type ContentRepo, type Kind } from '../store/repo';
import { MODULE_DEFS, enabledModules, commentsEnabled, moduleFlags, moduleForPath } from '../modules/registry';
import type { ModuleId } from '../schema';

export interface NavItem {
  label: string;
  href: string;
}

export function enabledSet(site: SiteConfig): Set<ModuleId> {
  return enabledModules(moduleFlags(site));
}

/**
 * 导航：站点配置覆盖（去掉指向已关闭模块的条目）；未配置时由启用模块自动生成。
 */
export function navFor(site: SiteConfig): NavItem[] {
  const enabled = enabledSet(site);
  const closedPrefixes = MODULE_DEFS.filter((d) => !enabled.has(d.id)).flatMap((d) => d.routePrefixes);
  const isClosed = (href: string) => {
    if (!href.startsWith('/')) return false;
    const pathname = href.split(/[?#]/u)[0] || '/';
    if (closedPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
    const section = sectionForPath(site, pathname);
    if (!section && pathname.replace(/\/$/u, '') === postListPath(site)) return !enabled.has('posts');
    const mod = section ? permalinkModules[section] : moduleForPath(pathname);
    return mod !== null && !enabled.has(mod);
  };
  if (site.nav.length > 0) {
    return site.nav.filter((n) => !isClosed(n.href)).map((n) => ({ ...n, href: linkSection(n.href, site) }));
  }
  const items: NavItem[] = [{ label: '首页', href: '/' }];
  for (const d of MODULE_DEFS) {
    if (enabled.has(d.id) && d.nav) items.push({ ...d.nav, href: linkSection(d.nav.href, site) });
    if (d.id === 'taxonomy' && enabled.has(d.id)) items.push({ label: '标签', href: sectionPath(site, 'tags') });
  }
  return items;
}

function linkSection(href: string, site: SiteConfig): string {
  if (!href.startsWith('/') || !menuHref.safeParse(href).success) return href;
  const url = new URL(href, 'https://melos.invalid');
  if (url.pathname.replace(/\/$/u, '') === '/posts') return `${postListPath(site)}${url.search}${url.hash}`;
  if (url.pathname.replace(/\/$/u, '') === '/browse/search') return `/search${url.search}${url.hash}`;
  const section = sectionForPath(site, url.pathname);
  if (!section || (url.pathname.replace(/\/$/u, '') !== legacySectionPath(section) && url.pathname !== sectionPath(site, section))) return href;
  const term = url.searchParams.get('q')?.trim();
  const target = (section === 'categories' || section === 'tags') && term
    ? taxonomyPath(site, section, term) : sectionPath(site, section);
  if (section === 'categories' || section === 'tags') url.searchParams.delete('q');
  return `${target}${url.search}${url.hash}`;
}

export interface MenuNode {
  label: string;
  href?: string;
  icon?: MenuIconId;
  children: MenuNode[];
}

const kinds = { post: 'posts', moment: 'moments', page: 'pages' } as const;

export function menuTargetHref(target: MenuGroup['items'][number]['target'], site: SiteConfig, repo: ContentRepo): string | undefined {
  if (target.type === 'group') return undefined;
  if (target.type === 'content') {
    const kind = target.value.split('_')[0] as Kind;
    if (!site.modules[kinds[kind]]) return undefined;
    const item = repo.get(kind, target.value);
    if (!item || !isPubliclyVisible(item)) return undefined;
    return contentPath(item, site);
  }

  const href = target.value;
  if (!menuHref.safeParse(href).success) return undefined;
  if (!href.startsWith('/')) return href;
  const url = new URL(href, 'https://melos.invalid');
  const section = sectionForPath(site, url.pathname);
  if (section) return enabledSet(site).has(permalinkModules[section]) ? linkSection(href, site) : undefined;
  const route = resolvePublicRoute(repo, url.pathname);
  if (route) return enabledSet(site).has(route.module) ? `${route.path}${url.search}${url.hash}` : undefined;
  const segments = url.pathname.split('/').filter(Boolean);
  const [first, second] = segments;
  const extension = MODULE_DEFS.find((entry) => entry.routePrefixes.includes(url.pathname.replace(/\/$/u, '')) && !['posts', 'moments', 'comments'].includes(entry.id));
  if (extension) return enabledSet(site).has(extension.id) ? linkSection(href, site) : undefined;
  if (!first) return href;
  if (url.pathname.replace(/\/$/u, '') === '/comments/guestbook') return commentsEnabled(site) ? href : undefined;
  if (first === 'posts' || first === 'moments') {
    if (!site.modules[first] || segments.length > 2) return undefined;
    if (!second) return href;
    const item = first === 'posts' ? repo.findBySlug('post', second)?.item
      : idPattern('moment').test(second) ? repo.get('moment', second) : undefined;
    return item && isPubliclyVisible(item) ? `${contentPath(item, site)}${url.search}${url.hash}` : undefined;
  }
  const item = site.modules.pages && segments.length === 1 ? repo.findBySlug('page', first)?.item : undefined;
  return item && isPubliclyVisible(item) ? `${contentPath(item, site)}${url.search}${url.hash}` : undefined;
}

export function menuFor(site: SiteConfig, repo: ContentRepo): MenuNode[] {
  const group = site.menus.groups.find((entry) => entry.id === site.menus.defaultId);
  if (!group) return navFor(site).flatMap(({ href, label }) =>
    menuHref.safeParse(href).success ? [{ href, label, children: [] }] : []);

  const childrenOf = (parent: string | null): MenuNode[] => group.items.flatMap((item) => {
    if (item.parent !== parent) return [];
    const children = childrenOf(item.id);
    const href = menuTargetHref(item.target, site, repo);
    return href || children.length ? [{ label: item.label, href, icon: item.icon, children }] : [];
  });
  return childrenOf(null);
}

export function formatDate(iso: string | null, timezone: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}
