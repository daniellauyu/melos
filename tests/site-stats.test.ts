import { describe, expect, it } from 'vitest';
import { siteForTheme, siteSchema } from '../src/schema';
import { buildSiteStatsRows } from '../src/services/site-stats';
import type { StoredItem } from '../src/store/repo';

function makeItem(
  kind: 'post' | 'moment' | 'page',
  id: string,
  body: string,
  extra: Partial<StoredItem['meta']> = {},
): StoredItem {
  return {
    kind,
    id,
    file: `/tmp/${id}.md`,
    etag: '"test"',
    body,
    meta: {
      id,
      createdAt: '2026-01-01T00:00:00+08:00',
      updatedAt: '2026-01-01T00:00:00+08:00',
      publishedAt: '2026-01-01T00:00:00+08:00',
      draft: false,
      ...extra,
    },
  };
}

describe('侧边栏站点统计卡片', () => {
  it('默认输出文章、分类、标签、总字数、运行时长、最后活动 6 项指标', () => {
    const site = siteForTheme(
      siteSchema.parse({
        title: '测试站',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: { taxonomy: true },
      }),
    );

    const posts = [
      makeItem('post', 'post_01M9A43SXZWY0K2ZANBK1KXV01', '你好世界 Hello World', {
        categories: ['技术', '随笔'],
        tags: ['Astro', 'Melos'],
        updatedAt: '2026-03-10T10:00:00+08:00',
      }),
      makeItem('post', 'post_01M9A43SXZWY0K2ZANBK1KXV02', '第二篇文章内容', {
        categories: ['技术'],
        tags: ['Melos', 'TypeScript'],
        updatedAt: '2026-03-12T10:00:00+08:00',
      }),
    ];

    const rows = buildSiteStatsRows({
      site,
      publishedPosts: posts,
      publishedMoments: [],
      publishedPages: [],
      runtimeDays: 300,
      now: new Date('2026-12-11T10:00:00+08:00'),
    });

    expect(rows.map((r) => r.key)).toEqual([
      'posts',
      'categories',
      'tags',
      'words',
      'runtime',
      'lastActivity',
    ]);
    expect(rows[0]).toMatchObject({ label: '文章', value: '2', href: '/posts' });
    expect(rows[1]).toMatchObject({ label: '分类', value: '2', href: '/browse/categories' });
    expect(rows[2]).toMatchObject({ label: '标签', value: '3', href: '/browse/tags' });
    expect(rows[3]?.value).toBe('13');
    expect(rows[4]).toMatchObject({ label: '运行时长', value: '300', unit: '天' });
    expect(rows[5]).toMatchObject({ label: '最后活动', value: '274', unit: '天前' });
  });

  it('支持在主题设置里自定义勾选显示项、关闭卡片及模块隔离', () => {
    const customSite = siteForTheme(
      siteSchema.parse({
        title: '测试站',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: { posts: true, moments: false, analytics: true, taxonomy: false },
        aside: {
          showSiteStatsCard: true,
          siteStatsItems: ['posts', 'moments', 'visits', 'online', 'lastActivity'],
        },
      }),
    );

    const posts = [
      makeItem('post', 'post_01M9A43SXZWY0K2ZANBK1KXV01', '内容', {
        updatedAt: '2026-12-09T19:30:00+08:00',
      }),
    ];
    const rows = buildSiteStatsRows({
      site: customSite,
      publishedPosts: posts,
      publishedMoments: [makeItem('moment', 'moment_01M9A43SXZWY0K2ZANBK1KXV01', '动态')],
      publishedPages: [],
      runtimeDays: null,
      footerStats: { online: 3, total: 12345, today: 20, page: 5 },
      now: new Date('2026-12-09T20:00:00+08:00'),
    });

    // moments 模块关闭时不展示动态；analytics 开启时展示历史访问与当前在线
    expect(rows.map((r) => r.key)).toEqual(['posts', 'visits', 'online', 'lastActivity']);
    expect(rows[1]).toMatchObject({ label: '历史访问', value: '12,345' });
    expect(rows[2]).toMatchObject({ label: '当前在线', value: '3', unit: '人', liveOnline: true });
    expect(rows[3]).toMatchObject({ label: '最后活动', value: '刚刚' });

    const disabledSite = siteForTheme(
      siteSchema.parse({
        title: '测试站',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: {},
        aside: { showSiteStatsCard: false },
      }),
    );
    expect(
      buildSiteStatsRows({
        site: disabledSite,
        publishedPosts: posts,
        publishedMoments: [],
        publishedPages: [],
        runtimeDays: 10,
      }),
    ).toEqual([]);
  });

  it('未填写建站日期时，运行时长自动按最早发布内容日期回退计算', () => {
    const site = siteForTheme(
      siteSchema.parse({
        title: '测试站',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: {},
        aside: { showSiteStatsCard: true, siteStatsItems: ['runtime'] },
      }),
    );
    const posts = [
      makeItem('post', 'post_01M9A43SXZWY0K2ZANBK1KXV01', '第一篇', {
        publishedAt: '2026-12-01T08:00:00+08:00',
      }),
    ];
    const rows = buildSiteStatsRows({
      site,
      publishedPosts: posts,
      publishedMoments: [],
      publishedPages: [],
      runtimeDays: null,
      now: new Date('2026-12-09T20:00:00+08:00'),
    });
    expect(rows).toEqual([{ key: 'runtime', label: '运行时长', value: '9', unit: '天' }]);
  });
});
