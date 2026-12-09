import type { StoredItem } from '../store/repo';

/** 按共同标签（×3）与共同分类（×2）计算站内相关文章推荐。 */
export function relatedPosts(current: StoredItem, publishedPosts: readonly StoredItem[], limit = 4): StoredItem[] {
  const tags = new Set(current.meta.tags ?? []);
  const cats = new Set(current.meta.categories ?? []);
  if (!tags.size && !cats.size) return [];

  const scored: { item: StoredItem; score: number; time: number }[] = [];
  for (const candidate of publishedPosts) {
    if (candidate.id === current.id) continue;
    let score = 0;
    for (const t of candidate.meta.tags ?? []) {
      if (tags.has(t)) score += 3;
    }
    for (const c of candidate.meta.categories ?? []) {
      if (cats.has(c)) score += 2;
    }
    if (score > 0) {
      scored.push({
        item: candidate,
        score,
        time: candidate.meta.publishedAt ? Date.parse(candidate.meta.publishedAt) : 0,
      });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || b.time - a.time)
    .slice(0, limit)
    .map((entry) => entry.item);
}
