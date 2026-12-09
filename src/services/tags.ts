import type { ContentRepo, StoredItem } from '../store/repo';

export interface TagSummary {
  name: string;
  posts: number;
  moments: number;
  total: number;
}

/** 统计全部未入回收站的文章与动态中的标签分布。 */
export function listTagsWithCounts(posts: readonly StoredItem[], moments: readonly StoredItem[]): TagSummary[] {
  const map = new Map<string, TagSummary>();
  const bump = (name: string, kind: 'posts' | 'moments') => {
    const entry = map.get(name) ?? { name, posts: 0, moments: 0, total: 0 };
    entry[kind] += 1;
    entry.total += 1;
    map.set(name, entry);
  };
  for (const post of posts) {
    for (const tag of new Set(post.meta.tags ?? [])) bump(tag, 'posts');
  }
  for (const moment of moments) {
    for (const tag of new Set(moment.meta.tags ?? [])) bump(tag, 'moments');
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh'));
}

/** 重命名或合并标签（如果目标标签已存在于同一篇内容中会自动去重）。 */
export async function renameTagAcrossContent(repo: ContentRepo, oldName: string, newName: string): Promise<number> {
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || !to || from === to) return 0;
  let updated = 0;
  for (const kind of ['post', 'moment'] as const) {
    for (const item of repo.all(kind)) {
      const tags = item.meta.tags ?? [];
      if (!tags.includes(from)) continue;
      const next = [...new Set(tags.map((t) => (t === from ? to : t)))];
      await repo.update(kind, item.id, { tags: next });
      updated += 1;
    }
  }
  return updated;
}

/** 从所有文章与动态中移除指定标签。 */
export async function deleteTagAcrossContent(repo: ContentRepo, tagName: string): Promise<number> {
  const target = tagName.trim();
  if (!target) return 0;
  let updated = 0;
  for (const kind of ['post', 'moment'] as const) {
    for (const item of repo.all(kind)) {
      const tags = item.meta.tags ?? [];
      if (!tags.includes(target)) continue;
      await repo.update(kind, item.id, { tags: tags.filter((t) => t !== target) });
      updated += 1;
    }
  }
  return updated;
}
