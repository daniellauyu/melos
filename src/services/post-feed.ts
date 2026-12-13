import { contentPath, postListPath, postVisitPaths, taxonomyPath } from './permalinks';
import type { SiteConfig } from '../schema';
import type { ContentRepo, StoredItem } from '../store/repo';
import type { Runtime } from './runtime';
import { excerpt, readingMinutes } from '../utils/markdown';
import { commentVisibility } from './comments';

export type PostSort = 'latest' | 'hot' | 'updated' | 'liked' | 'commented';

export const POST_SORT_TABS: readonly { key: PostSort; label: string }[] = [
  { key: 'latest', label: '最新文章' },
  { key: 'hot', label: '热门文章' },
  { key: 'updated', label: '最近更新' },
  { key: 'liked', label: '最多点赞' },
  { key: 'commented', label: '最多评论' },
] as const;

export function parsePostSort(value: string | null | undefined): PostSort {
  return POST_SORT_TABS.find((tab) => tab.key === value)?.key ?? 'latest';
}

export function postSortAvailable(sort: PostSort, site: Pick<SiteConfig, 'modules' | 'comment'>): boolean {
  if (sort === 'commented') return commentVisibility(site) !== 'hidden';
  if (sort === 'hot' || sort === 'liked') return site.modules.analytics === true;
  return true;
}

export interface PostFeedItem {
  id: string;
  slug: string;
  href: string;
  title: string;
  excerpt: string;
  cover: string;
  pinned: boolean;
  dateText: string;
  category: string;
  categoryHref: string;
  views: number;
  comments: number;
  commentsVisible: boolean;
  likes: number;
  readingMinutes: number;
  tags: string[];
}

export interface PostFeedPage {
  sort: PostSort;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  items: PostFeedItem[];
}

export interface PostStats {
  viewsByPath: Map<string, number>;
  baseViewsById?: Record<string, number>;
  commentsByTarget: Map<string, number>;
  likesMap: Record<string, number>;
}

/** 仅输出 YYYY-MM-DD 短日期，匹配文章列表卡片展示。 */
export function formatShortDate(iso: string | null | undefined, timezone: string): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** 聚合文章阅读量、已通过评论数与点赞数。 */
export async function collectPostStats(rt: Pick<Runtime, 'operations' | 'comments'>, site: SiteConfig): Promise<PostStats> {
  const [visits, baseViewsById, likesMap, commentData] = await Promise.all([
    site.modules.analytics ? rt.operations.visits().catch(() => ({})) : Promise.resolve({}),
    site.modules.analytics ? rt.operations.postBaseViews().catch(() => ({} as Record<string, number>)) : Promise.resolve({} as Record<string, number>),
    rt.operations.likes().catch(() => ({} as Record<string, number>)),
    commentVisibility(site) !== 'hidden' ? rt.comments.collect().catch(() => ({ entries: [], skipped: 0 })) : Promise.resolve({ entries: [], skipped: 0 }),
  ]);

  const viewsByPath = new Map<string, number>();
  for (const day of Object.values(visits)) {
    if (!day || typeof day !== 'object' || !('paths' in day)) continue;
    const paths = (day as { paths?: Record<string, number> }).paths ?? {};
    for (const [p, count] of Object.entries(paths)) {
      viewsByPath.set(p, (viewsByPath.get(p) ?? 0) + count);
    }
  }

  const commentsByTarget = new Map<string, number>();
  for (const entry of commentData.entries) {
    if (entry.status !== 'approved') continue;
    commentsByTarget.set(entry.target, (commentsByTarget.get(entry.target) ?? 0) + 1);
  }

  return { viewsByPath, baseViewsById, commentsByTarget, likesMap };
}

export function viewsOf(post: StoredItem, stats: PostStats, site: Pick<SiteConfig, 'permalinks'>): number {
  let total = stats.baseViewsById?.[post.id] ?? 0;
  for (const path of postVisitPaths(post, site)) total += stats.viewsByPath.get(path) ?? 0;
  return total;
}

export function buildPopularPosts(posts: StoredItem[], count: number, stats: PostStats, site: SiteConfig) {
  return sortPosts(posts, 'hot', stats, site).slice(0, count).map((post) => ({
    title: post.meta.title ?? post.id,
    href: contentPath(post, site),
    views: viewsOf(post, stats, site),
  })).filter(({ views }) => views > 0);
}

function timestampOf(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/** 按指定维度对已发布文章排序（不修改原数组）。 */
export function sortPosts(posts: StoredItem[], sort: PostSort, stats: PostStats, site: Pick<SiteConfig, 'permalinks'>): StoredItem[] {
  const copy = [...posts];
  if (sort === 'latest') {
    return copy.sort((a, b) => {
      const pinDiff = Number(Boolean(b.meta.pinned)) - Number(Boolean(a.meta.pinned));
      if (pinDiff !== 0) return pinDiff;
      const pubDiff = timestampOf(b.meta.publishedAt) - timestampOf(a.meta.publishedAt);
      return pubDiff !== 0 ? pubDiff : b.id.localeCompare(a.id);
    });
  }
  if (sort === 'hot') {
    return copy.sort((a, b) => {
      const vDiff = viewsOf(b, stats, site) - viewsOf(a, stats, site);
      if (vDiff !== 0) return vDiff;
      const lDiff = (stats.likesMap[b.id] ?? 0) - (stats.likesMap[a.id] ?? 0);
      if (lDiff !== 0) return lDiff;
      return timestampOf(b.meta.publishedAt) - timestampOf(a.meta.publishedAt);
    });
  }
  if (sort === 'updated') {
    return copy.sort((a, b) => {
      const uDiff =
        timestampOf(b.meta.updatedAt ?? b.meta.publishedAt) -
        timestampOf(a.meta.updatedAt ?? a.meta.publishedAt);
      if (uDiff !== 0) return uDiff;
      return timestampOf(b.meta.publishedAt) - timestampOf(a.meta.publishedAt);
    });
  }
  if (sort === 'commented') {
    return copy.sort((a, b) =>
      (stats.commentsByTarget.get(b.id) ?? 0) - (stats.commentsByTarget.get(a.id) ?? 0)
      || timestampOf(b.meta.publishedAt) - timestampOf(a.meta.publishedAt)
      || b.id.localeCompare(a.id),
    );
  }
  // liked
  return copy.sort((a, b) => {
    const lDiff = (stats.likesMap[b.id] ?? 0) - (stats.likesMap[a.id] ?? 0);
    if (lDiff !== 0) return lDiff;
    const vDiff = viewsOf(b, stats, site) - viewsOf(a, stats, site);
    if (vDiff !== 0) return vDiff;
    return timestampOf(b.meta.publishedAt) - timestampOf(a.meta.publishedAt);
  });
}

export function buildPostFeed(input: {
  posts: StoredItem[];
  site: Pick<SiteConfig, 'timezone' | 'home' | 'post' | 'modules' | 'comment' | 'permalinks' | 'categories'>;
  stats: PostStats;
  sort: PostSort;
  page: number;
  pageSize: number;
  tag?: string;
  category?: string;
}): PostFeedPage {
  const sort = postSortAvailable(input.sort, input.site) ? input.sort : 'latest';
  const activeTag = (input.tag ?? '').trim();
  const activeCategory = (input.category ?? '').trim();
  const filtered = input.posts.filter((p) => {
    if (activeTag && !(p.meta.tags ?? []).includes(activeTag)) return false;
    if (activeCategory && !(p.meta.categories ?? []).includes(activeCategory)) return false;
    return true;
  });

  const commentVisibilityById = new Map(filtered.map((post) => [post.id, commentVisibility(input.site, post.meta.comments) !== 'hidden']));
  const commentsByTarget = new Map([...input.stats.commentsByTarget].filter(([id]) => commentVisibilityById.get(id)));
  const sorted = sortPosts(filtered, sort, { ...input.stats, commentsByTarget }, input.site);
  const pageSize = Math.max(1, Math.min(50, Math.floor(input.pageSize)));
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const requestedPage = Number.isFinite(input.page) ? Math.max(1, Math.floor(input.page)) : 1;
  const slice = requestedPage > totalPages
    ? []
    : sorted.slice((requestedPage - 1) * pageSize, requestedPage * pageSize);
  const page = requestedPage;

  const items: PostFeedItem[] = slice.map((p) => {
    const slug = p.meta.slug ?? p.id;
    const category = p.meta.categories?.[0] ?? '';
    return {
      id: p.id,
      slug,
      href: contentPath(p, input.site),
      title: p.meta.title ?? slug,
      excerpt: p.meta.description || excerpt(p.body, input.site.post.excerptLength),
      cover: p.meta.cover || input.site.home.defaultThumb || '',
      pinned: Boolean(p.meta.pinned),
      dateText: formatShortDate(
        sort === 'updated' ? (p.meta.updatedAt ?? p.meta.publishedAt) : p.meta.publishedAt,
        input.site.timezone,
      ),
      category,
      categoryHref: category
        ? input.site.modules.taxonomy ? taxonomyPath(input.site, 'categories', category) : `${postListPath(input.site)}?category=${encodeURIComponent(category)}`
        : '',
      views: viewsOf(p, input.stats, input.site),
      comments: commentsByTarget.get(p.id) ?? 0,
      commentsVisible: commentVisibilityById.get(p.id) === true,
      likes: input.stats.likesMap[p.id] ?? 0,
      readingMinutes: readingMinutes(p.body),
      tags: p.meta.tags ?? [],
    };
  });

  return {
    sort,
    page,
    pageSize,
    total,
    totalPages,
    hasMore: page < totalPages,
    items,
  };
}

export async function queryPostFeed(
  rt: Pick<Runtime, 'repo' | 'operations' | 'comments'>,
  site: SiteConfig,
  options: { sort: PostSort; page: number; pageSize: number; tag?: string; category?: string },
): Promise<PostFeedPage> {
  const posts = site.modules.posts ? (rt.repo as ContentRepo).published('post') : [];
  const stats = await collectPostStats(rt, site);
  return buildPostFeed({ posts, site, stats, ...options });
}
