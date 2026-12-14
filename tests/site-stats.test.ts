import { describe, expect, it } from 'vitest';
import { siteForTheme, siteSchema } from '../src/schema';
import { buildSiteStatsRows } from '../src/services/site-stats';
import { createSiteRuntimeClock } from '../src/utils/site-runtime';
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
        footer: { startDate: '2020-01-01' },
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
    expect(rows[0]).toMatchObject({ label: '文章', value: '2', href: '/posts.html' });
    expect(rows[1]).toMatchObject({ label: '分类', value: '2', href: '/categories.html' });
    expect(rows[2]).toMatchObject({ label: '标签', value: '3', href: '/tags.html' });
    expect(rows[3]?.value).toBe('13');
    expect(rows[4]).toMatchObject({ label: '运行时长', value: '6 年 344 天 10:00:00' });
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
    const input = {
      site,
      publishedPosts: posts,
      publishedMoments: [],
      publishedPages: [],
      now: new Date('2026-12-09T20:00:00+08:00'),
    };
    expect(buildSiteStatsRows(input)).toEqual([{
      key: 'runtime', label: '运行时长', value: '0 年 8 天 20:00:00',
      runtime: { startDate: '2026-12-01', timezone: 'Asia/Shanghai' },
    }]);
    expect(buildSiteStatsRows({ ...input, runtimePrecision: 'day' })).toEqual([{
      key: 'runtime', label: '运行时长', value: '0 年 8 天',
      runtime: { startDate: '2026-12-01', timezone: 'Asia/Shanghai', precision: 'day' },
    }]);
  });
});

it('按站点时区计算周年，到午夜时更新年份并重置天数', () => {
  const clock = createSiteRuntimeClock('2020-01-01', 'Asia/Shanghai')!;
  expect(clock(new Date('2025-12-12T02:14:55Z'))).toBe('5 年 345 天 10:14:55');
  expect(clock(new Date('2025-12-31T15:59:59Z'))).toBe('5 年 364 天 23:59:59');
  expect(clock(new Date('2025-12-31T16:00:00Z'))).toBe('6 年 0 天 00:00:00');
});

it('闰日建站在非闰年按二月最后一天计算周年', () => {
  const clock = createSiteRuntimeClock('2024-02-29', 'UTC')!;
  expect(clock(new Date('2024-02-28T12:00:00Z'))).toBe('0 年 0 天 00:00:00');
  expect(clock(new Date('2025-02-28T00:00:00Z'))).toBe('1 年 0 天 00:00:00');
});

it('按天显示时长时省略时分秒，并按站点时区更新周年', () => {
  const clock = createSiteRuntimeClock('2020-01-01', 'Asia/Shanghai', 'day')!;
  expect(clock(new Date('2019-12-31T15:59:59Z'))).toBe('0 年 0 天');
  expect(clock(new Date('2025-12-31T15:59:59Z'))).toBe('5 年 364 天');
  expect(clock(new Date('2025-12-31T16:00:00Z'))).toBe('6 年 0 天');
});
