import type { Kind, StoredItem } from '../store/repo';
import type { SiteConfig } from '../schema';

export const contentLabels = { post: '文章', moment: '动态', page: '页面' };
export const contentModules = { post: 'posts', moment: 'moments', page: 'pages' } as const;

export function contentListHref(kind: Kind) {
  return `/admin/content?type=${kind}`;
}

export function adminReturnTo(raw: string, kind: Kind) {
  if (!raw.startsWith('/admin/content?')) return contentListHref(kind);
  const url = new URL(raw, 'https://melos.invalid');
  if (url.pathname !== '/admin/content' || url.searchParams.get('type') !== kind) return contentListHref(kind);
  url.searchParams.delete('notice');
  return `${url.pathname}${url.search}`;
}

export function publicContentHref(item: StoredItem, site: SiteConfig) {
  if (!site.modules[contentModules[item.kind]] || item.meta.draft || !item.meta.publishedAt || item.meta.trashedAt) return '';
  if (item.kind === 'moment') return `/moments/${item.id}`;
  return item.kind === 'post' ? `/posts/${item.meta.slug}` : `/${item.meta.slug}`;
}
