import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteForTheme, siteSchema } from '../src/schema';
import { resolveFeaturedCategories } from '../src/services/featured-categories';
import { ContentRepo } from '../src/store/repo';

describe('首页推荐分类 / 专题介绍区域', () => {
  it('按专属 Banner → 分类目录封面 → 最新文章封面顺序回退，并统计文章数', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-fc-'));
    try {
      await writeFile(
        join(dir, 'site.yml'),
        'title: FC Test\nurl: https://example.test\ntimezone: Asia/Shanghai\ntheme: aria\nmodules:\n  posts: true\n  taxonomy: true\n',
      );
      const repo = new ContentRepo(dir);
      await repo.load();

      await repo.create('post', {
        title: '笔记一',
        slug: 'note-1',
        body: 'a',
        draft: false,
        categories: ['笔记'],
        cover: 'https://img.example.test/post-cover.jpg',
      });
      await repo.create('post', {
        title: '分享一',
        slug: 'share-1',
        body: 'b',
        draft: false,
        categories: ['分享'],
      });
      await repo.create('post', {
        title: '分享二',
        slug: 'share-2',
        body: 'c',
        draft: false,
        categories: ['分享'],
      });
      await repo.create('post', {
        title: '随笔草稿（不计入）',
        slug: 'essay-draft',
        body: 'd',
        draft: true,
        categories: ['分享'],
      });

      const site = siteForTheme(
        siteSchema.parse({
          title: 'FC Test',
          url: 'https://example.test',
          timezone: 'Asia/Shanghai',
          theme: 'aria',
          modules: { posts: true, taxonomy: true },
          categories: [
            { id: 'cat-1', parent: null, name: '分享', slug: 'share', description: '', cover: 'https://img.example.test/cat-cover.jpg' },
          ],
          home: {
            showFeaturedCategories: true,
            featuredTitle: '专题介绍',
            featuredColumns: '3',
            featuredBadgeStyle: 'temp',
            featuredItems: [
              { name: 'Docker', title: 'Docker 系列', banner: 'https://img.example.test/custom-banner.jpg', href: '' },
              { name: '分享', title: '', banner: '', href: '' },
              { name: '笔记', title: '', banner: '', href: '/posts?category=笔记' },
              { name: '无图分类', title: '', banner: '', href: '' },
            ],
          },
        }),
      );

      const resolved = resolveFeaturedCategories(site, repo.published('post'));
      expect(resolved).toHaveLength(4);
      expect(resolved[0]).toMatchObject({
        name: 'Docker',
        title: 'Docker 系列',
        banner: 'https://img.example.test/custom-banner.jpg',
        href: '/browse/categories?q=Docker',
        count: 0,
      });
      expect(resolved[1]).toMatchObject({
        name: '分享',
        title: '分享',
        banner: 'https://img.example.test/cat-cover.jpg',
        count: 2,
      });
      expect(resolved[2]).toMatchObject({
        name: '笔记',
        banner: 'https://img.example.test/post-cover.jpg',
        href: '/posts?category=笔记',
        count: 1,
      });
      expect(resolved[3]).toMatchObject({
        name: '无图分类',
        banner: '',
        count: 0,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('关闭推荐分类开关时不渲染，且拒绝非法跳转协议', () => {
    const req = { title: 'Test', url: 'https://example.test', timezone: 'UTC', theme: 'aria' as const, modules: { posts: true } };
    const off = siteForTheme(
      siteSchema.parse({
        ...req,
        home: {
          showFeaturedCategories: false,
          featuredItems: [{ name: '分享', title: '', banner: '', href: '' }],
        },
      }),
    );
    expect(resolveFeaturedCategories(off, [])).toEqual([]);

    expect(() =>
      siteSchema.parse({
        ...req,
        home: {
          showFeaturedCategories: true,
          featuredItems: [{ name: '分享', title: '', banner: '', href: 'javascript:alert(1)' }],
        },
      }),
    ).toThrow();
  });
});
