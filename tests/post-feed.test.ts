import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPostFeed, parsePostSort, type PostStats } from '../src/services/post-feed';
import { ContentRepo } from '../src/store/repo';

describe('首页与文章列表排序及分页服务', () => {
  it('parsePostSort 仅接受白名单排序键并安全回退 latest', () => {
    expect(parsePostSort('latest')).toBe('latest');
    expect(parsePostSort('hot')).toBe('hot');
    expect(parsePostSort('updated')).toBe('updated');
    expect(parsePostSort('liked')).toBe('liked');
    expect(parsePostSort('commented')).toBe('commented');
    expect(parsePostSort('unknown')).toBe('latest');
    expect(parsePostSort(null)).toBe('latest');
  });

  it('支持五种排序、分页和模块开关', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-feed-'));
    try {
      await writeFile(
        join(dir, 'site.yml'),
        'title: Feed Test\nurl: https://example.test\ntimezone: Asia/Shanghai\ntheme: aria\nmodules:\n  analytics: true\n  comments: true\n',
      );
      let clock = Date.parse('2026-01-01T08:00:00+08:00');
      const repo = new ContentRepo(dir, () => clock);
      await repo.load();

      const p1 = await repo.create('post', {
        title: '文章一（最早发布、最新更新、最多点赞）',
        slug: 'post-1',
        body: 'body 1',
        draft: false,
        categories: ['笔记'],
        publishedAt: '2026-01-01T08:00:00+08:00',
      });
      clock = Date.parse('2026-02-05T10:00:00+08:00');
      const p2 = await repo.create('post', {
        title: '文章二（最高阅读量）',
        slug: 'post-2',
        body: 'body 2',
        draft: false,
        categories: ['分享'],
        publishedAt: '2026-02-01T08:00:00+08:00',
      });
      clock = Date.parse('2026-03-01T08:00:00+08:00');
      const p3 = await repo.create('post', {
        title: '文章三（最新发布）',
        slug: 'post-3',
        body: 'body 3',
        draft: false,
        categories: ['分享'],
        publishedAt: '2026-03-01T08:00:00+08:00',
      });
      // 在较晚时间编辑文章一，验证「最近更新」排到首位
      clock = Date.parse('2026-05-10T10:00:00+08:00');
      await repo.update('post', p1.id, { body: 'body 1 updated' });
      // 草稿必须不出现在公开列表中
      await repo.create('post', {
        title: '草稿文章',
        slug: 'draft-post',
        body: 'secret',
        draft: true,
      });

      const stats: PostStats = {
        viewsByPath: new Map([
          ['/posts/post-1', 120],
          ['/posts/post-2', 5451],
          ['/posts/post-3', 300],
        ]),
        commentsByTarget: new Map([[p2.id, 4]]),
        likesMap: {
          [p1.id]: 18,
          [p2.id]: 2,
          [p3.id]: 5,
        },
      };

      const site = repo.site();
      const posts = repo.published('post');

      const latest = buildPostFeed({ posts, site, stats, sort: 'latest', page: 1, pageSize: 2 });
      expect(latest.total).toBe(3);
      expect(latest.totalPages).toBe(2);
      expect(latest.hasMore).toBe(true);
      expect(latest.items.map((i) => i.slug)).toEqual(['post-3', 'post-2']);

      const latestPage2 = buildPostFeed({ posts, site, stats, sort: 'latest', page: 2, pageSize: 2 });
      expect(latestPage2.hasMore).toBe(false);
      expect(latestPage2.items.map((i) => i.slug)).toEqual(['post-1']);

      const hot = buildPostFeed({ posts, site, stats, sort: 'hot', page: 1, pageSize: 10 });
      expect(hot.items.map((i) => i.slug)).toEqual(['post-2', 'post-3', 'post-1']);
      expect(hot.items[0]).toMatchObject({ views: 5451, comments: 4, likes: 2, category: '分享', dateText: '2026-02-01' });

      const updated = buildPostFeed({ posts, site, stats, sort: 'updated', page: 1, pageSize: 10 });
      expect(updated.items.map((i) => i.slug)).toEqual(['post-1', 'post-3', 'post-2']);
      expect(updated.items[0]?.dateText).toBe('2026-05-10');

      const liked = buildPostFeed({ posts, site, stats, sort: 'liked', page: 1, pageSize: 10 });
      expect(liked.items.map((i) => i.slug)).toEqual(['post-1', 'post-3', 'post-2']);
      expect(liked.items[0]?.likes).toBe(18);

      const withoutAnalytics = { ...site, modules: { ...site.modules, analytics: false, comments: true } };
      const commented = buildPostFeed({ posts, site: withoutAnalytics, stats, sort: 'commented', page: 1, pageSize: 2 });
      expect(commented.sort).toBe('commented');
      expect(commented.items.map((i) => i.slug)).toEqual(['post-2', 'post-3']);
      expect(commented.hasMore).toBe(true);

      const hiddenPost = { ...p2, meta: { ...p2.meta, comments: 'hide' as const } };
      const hiddenFeed = buildPostFeed({ posts: [hiddenPost, p3], site, stats, sort: 'commented', page: 1, pageSize: 2 });
      expect(hiddenFeed.items.map((item) => item.slug)).toEqual(['post-3', 'post-2']);
      expect(hiddenFeed.items[1]).toMatchObject({ comments: 0, commentsVisible: false });

      const withoutComments = { ...site, modules: { ...site.modules, comments: false } };
      const fallback = buildPostFeed({ posts, site: withoutComments, stats, sort: 'commented', page: 1, pageSize: 2 });
      expect(fallback.sort).toBe('latest');
      expect(fallback.items.map((i) => i.slug)).toEqual(['post-3', 'post-2']);

      // 分类筛选
      const onlyNotes = buildPostFeed({ posts, site, stats, sort: 'latest', page: 1, pageSize: 10, category: '笔记' });
      expect(onlyNotes.items.map((i) => i.slug)).toEqual(['post-1']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
