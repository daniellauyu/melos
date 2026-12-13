import type { SiteConfig } from '../schema';
import { contentPath } from './permalinks';
import type { StoredItem } from '../store/repo';

/** 动态的 API 输出形状（不含任何内部路径）。 */
export function toMomentJson(item: StoredItem) {
  return {
    id: item.id,
    url: `/moments/${item.id}`,
    etag: item.etag,
    createdAt: item.meta.createdAt,
    updatedAt: item.meta.updatedAt,
    publishedAt: item.meta.publishedAt,
    draft: item.meta.draft,
    tags: item.meta.tags ?? [],
    content: item.body,
  };
}

/** 文章的 API 输出形状。 */
export function toPostJson(item: StoredItem, site: Pick<SiteConfig, 'permalinks'>) {
  return {
    id: item.id,
    url: contentPath(item, site),
    etag: item.etag,
    title: item.meta.title ?? '',
    slug: item.meta.slug ?? '',
    aliases: item.meta.aliases ?? [],
    description: item.meta.description ?? '',
    categories: item.meta.categories ?? [],
    tags: item.meta.tags ?? [],
    cover: item.meta.cover ?? null,
    ...(item.kind === 'post' && {
      banner: item.meta.banner ?? 'auto', toc: item.meta.toc, copyright: item.meta.copyright,
      pinned: item.meta.pinned, comments: item.meta.comments, template: item.meta.template ?? 'default',
      metadata: item.meta.metadata ?? [],
    }),
    ...(item.meta.seo && { seo: item.meta.seo }),
    createdAt: item.meta.createdAt,
    updatedAt: item.meta.updatedAt,
    publishedAt: item.meta.publishedAt,
    draft: item.meta.draft,
    body: item.body,
  };
}

/** 动态正文：文本 + 图片数组（转为 Markdown 图片语法）。 */
export function composeMomentBody(content: string, images: string[]): string {
  const imageLines = images.map((url) => `![图片](${url})`);
  return [content.trim(), ...imageLines].filter(Boolean).join('\n\n');
}

export function toPageJson(item: StoredItem, site: Pick<SiteConfig, 'permalinks'>) {
  const { categories, tags, ...page } = toPostJson(item, site);
  return { ...page, banner: item.meta.banner ?? 'auto', comments: item.meta.comments, toc: item.meta.toc };
}
