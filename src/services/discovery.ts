import type { SiteConfig } from '../schema';
import type { ContentRepo, StoredItem } from '../store/repo';
import { publicContentHref } from './admin-content';
import { excerpt } from '../utils/markdown';

export const sections = {
  archives: { title: '归档', module: 'archives' },
  categories: { title: '分类', module: 'taxonomy' },
  tags: { title: '标签', module: 'taxonomy' },
  search: { title: '站内搜索', module: 'search' },
  links: { title: '友情链接', module: 'links' },
  photos: { title: '相册', module: 'photos' },
} as const;

export function discoverable(repo: ContentRepo, site: SiteConfig, omitNoindex = false) {
  const items = [
    ...(site.modules.posts ? repo.published('post') : []),
    ...(site.modules.moments ? repo.published('moment') : []),
    ...(site.modules.pages ? repo.published('page') : []),
  ];
  return items.filter((item) => !omitNoindex || !item.meta.seo?.noindex)
    .sort((a, b) => Date.parse(b.meta.publishedAt!) - Date.parse(a.meta.publishedAt!) || b.id.localeCompare(a.id));
}

export function discoveryItem(item: StoredItem, site: SiteConfig) {
  return {
    title: item.meta.title || excerpt(item.body, 52) || '动态',
    href: publicContentHref(item, site),
    description: item.meta.description || excerpt(item.body, 120),
    date: item.meta.publishedAt!,
  };
}

export function termCounts(items: StoredItem[], type: 'categories' | 'tags') {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const term of new Set(item.meta[type] ?? [])) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'zh'));
}

export const escapeXml = (value: string) => value.replace(/[&<>"']/gu, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[char]!));
