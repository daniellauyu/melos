import { describe, expect, it } from 'vitest';
import { buildActivityHeatmap } from '../src/services/heatmap';
import type { StoredItem } from '../src/store/repo';

function makeItem(
  kind: 'post' | 'moment',
  id: string,
  publishedAt: string | null,
  opts: { draft?: boolean; trashedAt?: string } = {},
): StoredItem {
  return {
    kind,
    id,
    file: '',
    etag: '',
    body: 'body',
    meta: {
      id,
      title: kind === 'post' ? id : undefined,
      slug: kind === 'post' ? id : undefined,
      createdAt: publishedAt ?? '2026-06-01T00:00:00Z',
      updatedAt: publishedAt ?? '2026-06-01T00:00:00Z',
      publishedAt,
      draft: opts.draft ?? false,
      trashedAt: opts.trashedAt,
    },
  };
}

describe('博客更新与访问热力图聚合', () => {
  it('按站点时区聚合近 52 周已发布文章与动态，严格排除草稿与回收站', () => {
    const now = new Date('2026-12-08T08:00:00+08:00');
    const posts: StoredItem[] = [
      makeItem('post', 'p1', '2026-12-08T09:00:00+08:00'),
      makeItem('post', 'p2', '2026-12-07T23:30:00+08:00'),
      makeItem('post', 'p3', '2026-12-07T10:00:00+08:00'),
      makeItem('post', 'p4-draft', '2026-12-06T10:00:00+08:00', { draft: true }),
      makeItem('post', 'p5-trashed', '2026-12-06T10:00:00+08:00', { trashedAt: '2026-12-07T00:00:00Z' }),
      makeItem('post', 'p6-old', '2024-01-01T10:00:00+08:00'),
    ];
    const moments: StoredItem[] = [
      makeItem('moment', 'm1', '2026-12-08T12:00:00+08:00'),
      makeItem('moment', 'm2', '2026-12-06T12:00:00+08:00'),
    ];

    const data = buildActivityHeatmap({
      posts,
      moments,
      visits: {
        '2026-12-08': { total: 100 },
        '2026-12-07': { total: 25 },
      },
      timezone: 'Asia/Shanghai',
      now,
    });

    expect(data.weeks).toHaveLength(52);
    expect(data.endDate).toBe('2026-12-08');
    expect(data.updates).toMatchObject({
      total: 5,
      posts: 3,
      moments: 2,
      activeDays: 3,
      longestStreak: 3,
      max: 2,
    });
    expect(data.visits).toEqual({
      total: 125,
      activeDays: 2,
      max: 100,
    });

    const flat = data.weeks.flatMap((w) => w.days);
    const dec8 = flat.find((d) => d.date === '2026-12-08');
    const dec7 = flat.find((d) => d.date === '2026-12-07');
    const dec6 = flat.find((d) => d.date === '2026-12-06');
    expect(dec8).toMatchObject({ posts: 1, moments: 1, updates: 2, updateLevel: 2, visits: 100, visitLevel: 4 });
    expect(dec7).toMatchObject({ posts: 2, moments: 0, updates: 2, updateLevel: 2, visits: 25, visitLevel: 1 });
    expect(dec6).toMatchObject({ posts: 0, moments: 1, updates: 1, updateLevel: 1, visits: 0, visitLevel: 0 });
  });

  it('不传入 visits 时不输出访问热力图数据', () => {
    const data = buildActivityHeatmap({
      posts: [],
      moments: [],
      visits: null,
      timezone: 'UTC',
      now: new Date('2026-12-08T00:00:00Z'),
    });
    expect(data.visits).toBeNull();
    expect(data.updates.total).toBe(0);
    expect(data.weeks.every((w) => w.days.length === 7)).toBe(true);
  });
});
