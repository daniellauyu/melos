import type { SiteConfig } from '../schema';
import type { ContentRepo, StoredItem } from '../store/repo';
import { publicContentHref } from './admin-content';
import { contentPath } from './permalinks';
import { excerpt } from '../utils/markdown';

export const sections = {
  archives: { title: '归档', module: 'archives' },
  categories: { title: '分类', module: 'taxonomy' },
  tags: { title: '标签', module: 'taxonomy' },
  links: { title: '友情链接', module: 'links' },
  photos: { title: '相册', module: 'photos' },
} as const;

export const MOMENT_PAGE_SIZE = 15;
export const TAG_INDEX_PAGE_SIZE = 12;
export const TAXONOMY_DETAIL_PAGE_SIZE = 20;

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

export function taxonomyPreviews(
  items: readonly StoredItem[],
  type: 'categories' | 'tags',
  site: SiteConfig,
  terms: ReadonlySet<string>,
) {
  const previews = new Map<string, { title: string; href: string }[]>();
  for (const item of items) {
    if (item.kind !== 'post') continue;
    for (const term of new Set(item.meta[type] ?? [])) {
      if (!terms.has(term)) continue;
      const group = previews.get(term) ?? [];
      if (group.length >= 6) continue;
      group.push({ title: item.meta.title!, href: contentPath(item, site) });
      previews.set(term, group);
    }
  }
  return previews;
}

export const escapeXml = (value: string) => value.replace(/[&<>"']/gu, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[char]!));
