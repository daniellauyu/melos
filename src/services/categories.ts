import { randomUUID } from 'node:crypto';
import type { SiteConfig } from '../schema';
import { categoriesSchema, normalizeCategorySlug, type CategoryItem } from '../schema/categories';
import { isPubliclyVisible, type ContentRepo, type StoredItem } from '../store/repo';

export interface CategoryTreeNode {
  item: CategoryItem;
  depth: number;
  hasPrevSibling: boolean;
  hasNextSibling: boolean;
}

/** 按父子层级展开分类目录，保持同级原始排序。 */
export function flattenCategoryTree(categories: readonly CategoryItem[]): CategoryTreeNode[] {
  const byParent = new Map<string | null, CategoryItem[]>();
  const validIds = new Set(categories.map((c) => c.id));
  for (const item of categories) {
    const key = item.parent && validIds.has(item.parent) ? item.parent : null;
    const list = byParent.get(key) ?? [];
    list.push(item);
    byParent.set(key, list);
  }
  const out: CategoryTreeNode[] = [];
  const visited = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    const siblings = byParent.get(parent) ?? [];
    siblings.forEach((item, index) => {
      if (visited.has(item.id)) return;
      visited.add(item.id);
      out.push({
        item,
        depth,
        hasPrevSibling: index > 0,
        hasNextSibling: index < siblings.length - 1,
      });
      if (depth < 2) walk(item.id, depth + 1);
    });
  };
  walk(null, 0);
  return out;
}

/** 返回指定分类及其全部后代 ID（编辑上级目录时用于排除非法父级）。 */
export function categorySubtreeIds(categories: readonly CategoryItem[], rootId: string): Set<string> {
  const blocked = new Set<string>([rootId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const item of categories) {
      if (item.parent && blocked.has(item.parent) && !blocked.has(item.id)) {
        blocked.add(item.id);
        expanded = true;
      }
    }
  }
  return blocked;
}

/** 计算某个分类子树最大深度（自身为 0，有一层子分类为 1），具备循环引用保护。 */
export function categorySubtreeHeight(
  categories: readonly CategoryItem[],
  id: string,
  visited = new Set<string>(),
): number {
  if (visited.has(id)) return 0;
  visited.add(id);
  const children = categories.filter((c) => c.parent === id && !visited.has(c.id));
  if (!children.length) return 0;
  return 1 + Math.max(...children.map((child) => categorySubtreeHeight(categories, child.id, new Set(visited))));
}

/** 在同级兄弟中上移或下移指定分类。 */
export function reorderCategory(categories: readonly CategoryItem[], id: string, direction: -1 | 1): CategoryItem[] {
  const current = categories.find((item) => item.id === id);
  if (!current) return [...categories];
  const siblingIndexes: number[] = [];
  categories.forEach((item, index) => {
    if (item.parent === current.parent) siblingIndexes.push(index);
  });
  const pos = siblingIndexes.findIndex((idx) => categories[idx]?.id === id);
  const targetPos = pos + direction;
  if (pos < 0 || targetPos < 0 || targetPos >= siblingIndexes.length) return [...categories];
  const next = [...categories];
  const a = siblingIndexes[pos]!;
  const b = siblingIndexes[targetPos]!;
  [next[a], next[b]] = [next[b]!, next[a]!];
  return next;
}

/** 统计文章中各分类的使用次数（含总计与已发布数）。 */
export function categoryPostCounts(posts: readonly StoredItem[]): Map<string, { total: number; published: number }> {
  const counts = new Map<string, { total: number; published: number }>();
  for (const post of posts) {
    for (const name of new Set(post.meta.categories ?? [])) {
      const entry = counts.get(name) ?? { total: 0, published: 0 };
      entry.total += 1;
      if (isPubliclyVisible(post)) entry.published += 1;
      counts.set(name, entry);
    }
  }
  return counts;
}

/** 找出文章里已使用、但尚未收录到 site.categories 的分类名。 */
export function unmanagedPostCategories(site: Pick<SiteConfig, 'categories'>, posts: readonly StoredItem[]): { name: string; count: number }[] {
  const managed = new Set(site.categories.map((c) => c.name));
  const counts = categoryPostCounts(posts);
  return [...counts.entries()]
    .filter(([name]) => !managed.has(name))
    .map(([name, stat]) => ({ name, count: stat.total }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
}

/** 为一批未建档的分类名生成唯一别名并追加到分类目录。 */
export function syncPostCategories(existing: readonly CategoryItem[], names: readonly string[]): CategoryItem[] {
  const next = [...existing];
  const usedNames = new Set(next.map((c) => c.name));
  const usedSlugs = new Set(next.map((c) => c.slug.toLowerCase()));

  for (const rawName of names) {
    const name = rawName.trim();
    if (!name || usedNames.has(name)) continue;
    const base = normalizeCategorySlug('', name);
    let slug = base;
    let suffix = 2;
    while (usedSlugs.has(slug.toLowerCase())) {
      const tail = `-${suffix++}`;
      slug = `${base.slice(0, 64 - tail.length)}${tail}`;
    }
    next.push({
      id: `cat_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      name,
      slug,
      parent: null,
      cover: '',
      description: '',
    });
    usedNames.add(name);
    usedSlugs.add(slug.toLowerCase());
  }
  return categoriesSchema.parse(next);
}

/** 获取全部可用分类名称（优先按后台分类目录树顺序，再补充文章里已有分类）。 */
export function allCategoryOptions(site: Pick<SiteConfig, 'categories'>, posts: readonly StoredItem[]): { name: string; depth: number; managed: boolean }[] {
  const tree = flattenCategoryTree(site.categories);
  const managed = new Set<string>();
  const out: { name: string; depth: number; managed: boolean }[] = [];
  for (const node of tree) {
    managed.add(node.item.name);
    out.push({ name: node.item.name, depth: node.depth, managed: true });
  }
  const extra = [...new Set(posts.flatMap((p) => p.meta.categories ?? []))]
    .filter((name) => !managed.has(name))
    .sort((a, b) => a.localeCompare(b, 'zh'));
  for (const name of extra) out.push({ name, depth: 0, managed: false });
  return out;
}

/** 前台分类页按后台目录顺序排列，再附加仅存在于文章中的分类。 */
export function orderedCategoryTerms(site: Pick<SiteConfig, 'categories'>, items: readonly StoredItem[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const term of new Set(item.meta.categories ?? [])) {
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }
  }
  const out: [string, number][] = [];
  const seen = new Set<string>();
  for (const node of flattenCategoryTree(site.categories)) {
    const count = counts.get(node.item.name) ?? 0;
    if (count > 0) {
      out.push([node.item.name, count]);
      seen.add(node.item.name);
    }
  }
  const rest = [...counts.entries()]
    .filter(([name]) => !seen.has(name))
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'zh'));
  return [...out, ...rest];
}

/** 同步更新文章中的旧分类名称。 */
export async function renameCategoryInPosts(repo: ContentRepo, oldName: string, newName: string): Promise<number> {
  if (!oldName || !newName || oldName === newName) return 0;
  let updated = 0;
  for (const post of repo.all('post')) {
    const list = post.meta.categories ?? [];
    if (!list.includes(oldName)) continue;
    const next = [...new Set(list.map((c) => (c === oldName ? newName : c)))];
    await repo.update('post', post.id, { categories: next });
    updated += 1;
  }
  return updated;
}
