import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { categoriesSchema, normalizeCategorySlug } from '../src/schema/categories';
import {
  allCategoryOptions,
  categorySubtreeHeight,
  categorySubtreeIds,
  flattenCategoryTree,
  orderedCategoryTerms,
  renameCategoryInPosts,
  reorderCategory,
  syncPostCategories,
  unmanagedPostCategories,
} from '../src/services/categories';
import { ContentRepo } from '../src/store/repo';

describe('分类目录 Schema 与树形管理', () => {
  it('校验唯一名称、别名（大小写不敏感）与最多三级防循环', () => {
    const valid = categoriesSchema.parse([
      { id: 'c1', name: '技术', slug: 'tech', parent: null, cover: '', description: '' },
      { id: 'c2', name: '前端', slug: 'frontend', parent: 'c1', cover: 'https://example.test/a.webp', description: '前端开发' },
      { id: 'c3', name: 'Astro', slug: 'astro', parent: 'c2', cover: '', description: '' },
    ]);
    expect(valid).toHaveLength(3);

    expect(() =>
      categoriesSchema.parse([
        { id: 'c1', name: '随笔', slug: 'essay', parent: null, cover: '', description: '' },
        { id: 'c2', name: '随笔', slug: 'essay-2', parent: null, cover: '', description: '' },
      ]),
    ).toThrow('已存在');

    expect(() =>
      categoriesSchema.parse([
        { id: 'c1', name: 'Python', slug: 'Python', parent: null, cover: '', description: '' },
        { id: 'c2', name: '蟒蛇', slug: 'python', parent: null, cover: '', description: '' },
      ]),
    ).toThrow('已存在');

    expect(() =>
      categoriesSchema.parse([
        { id: 'c1', name: 'A', slug: 'a', parent: 'c2', cover: '', description: '' },
        { id: 'c2', name: 'B', slug: 'b', parent: 'c1', cover: '', description: '' },
      ]),
    ).toThrow('循环');

    expect(() =>
      categoriesSchema.parse([
        { id: 'c1', name: 'L1', slug: 'l1', parent: null, cover: '', description: '' },
        { id: 'c2', name: 'L2', slug: 'l2', parent: 'c1', cover: '', description: '' },
        { id: 'c3', name: 'L3', slug: 'l3', parent: 'c2', cover: '', description: '' },
        { id: 'c4', name: 'L4', slug: 'l4', parent: 'c3', cover: '', description: '' },
      ]),
    ).toThrow('三级');

    expect(() =>
      categoriesSchema.parse([
        { id: 'c1', name: 'Bad', slug: 'bad', parent: null, cover: 'javascript:alert(1)', description: '' },
      ]),
    ).toThrow();
  });

  it('规范化分类别名并支持中英文与安全清理', () => {
    expect(normalizeCategorySlug('  AI Agent  ', '分享')).toBe('ai-agent');
    expect(normalizeCategorySlug('', '随笔')).toBe('随笔');
    expect(normalizeCategorySlug('../evil/path', '测试')).toBe('..-evil-path');
    expect(normalizeCategorySlug('..', '..')).toBe('category');
  });

  it('按层级展开、计算子树并在同级兄弟间重排', () => {
    const items = categoriesSchema.parse([
      { id: 'a', name: '笔记', slug: 'notes', parent: null, cover: '', description: '' },
      { id: 'b', name: '分享', slug: 'share', parent: null, cover: '', description: '' },
      { id: 'a1', name: 'Python', slug: 'python', parent: 'a', cover: '', description: '' },
      { id: 'a2', name: 'Hexo', slug: 'hexo', parent: 'a', cover: '', description: '' },
    ]);

    const tree = flattenCategoryTree(items);
    expect(tree.map((n) => [n.item.id, n.depth, n.hasPrevSibling, n.hasNextSibling])).toEqual([
      ['a', 0, false, true],
      ['a1', 1, false, true],
      ['a2', 1, true, false],
      ['b', 0, true, false],
    ]);

    expect([...categorySubtreeIds(items, 'a')].sort()).toEqual(['a', 'a1', 'a2']);
    expect(categorySubtreeHeight(items, 'a')).toBe(1);
    expect(categorySubtreeHeight(items, 'b')).toBe(0);

    const moved = reorderCategory(items, 'b', -1);
    expect(flattenCategoryTree(moved).map((n) => n.item.id)).toEqual(['b', 'a', 'a1', 'a2']);

    const movedChild = reorderCategory(items, 'a2', -1);
    expect(flattenCategoryTree(movedChild).map((n) => n.item.id)).toEqual(['a', 'a2', 'a1', 'b']);
  });

  it('从文章同步未建档分类、排序前台分类并支持批量同步改名', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-categories-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      await repo.create('post', { title: '第一篇', slug: 'first', body: 'a', draft: false, categories: ['分享', '笔记'] });
      await repo.create('post', { title: '第二篇', slug: 'second', body: 'b', draft: false, categories: ['随笔', '分享'] });

      const missing = unmanagedPostCategories(repo.site(), repo.all('post'));
      expect(missing).toEqual([
        { name: '分享', count: 2 },
        { name: '笔记', count: 1 },
        { name: '随笔', count: 1 },
      ]);

      const synced = syncPostCategories(repo.site().categories, missing.map((m) => m.name));
      await repo.updateSite({ categories: synced });
      expect(unmanagedPostCategories(repo.site(), repo.all('post'))).toEqual([]);

      // 按目录顺序返回下拉项与前台分类计数
      const reordered = reorderCategory(repo.site().categories, synced[2]!.id, -1);
      await repo.updateSite({ categories: reordered });
      expect(allCategoryOptions(repo.site(), repo.all('post')).map((o) => o.name)).toEqual(['分享', '随笔', '笔记']);
      expect(orderedCategoryTerms(repo.site(), repo.published('post'))).toEqual([
        ['分享', 2],
        ['随笔', 1],
        ['笔记', 1],
      ]);

      // 分类重命名同步更新文章 frontmatter
      const renamedCount = await renameCategoryInPosts(repo, '分享', '精选分享');
      expect(renamedCount).toBe(2);
      expect(repo.all('post').every((p) => p.meta.categories?.includes('精选分享'))).toBe(true);
      expect(repo.all('post').some((p) => p.meta.categories?.includes('分享'))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
