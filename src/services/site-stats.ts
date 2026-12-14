import { postListPath, sectionPath } from './permalinks';
import type { SiteStatsKey } from '../schema';
import type { ThemeSite } from './theme-view';
import type { StoredItem } from '../store/repo';
import { wordCount } from '../utils/markdown';
import { createSiteRuntimeClock, type SiteRuntimePrecision } from '../utils/site-runtime';

export interface SiteStatsOptionMeta {
  key: SiteStatsKey;
  label: string;
  desc: string;
}

export const SITE_STATS_OPTIONS: readonly SiteStatsOptionMeta[] = [
  { key: 'posts', label: '文章', desc: '已发布文章总数' },
  { key: 'categories', label: '分类', desc: '已使用分类总数' },
  { key: 'tags', label: '标签', desc: '已使用标签总数' },
  { key: 'words', label: '总字数', desc: '全站已发布内容累计字数' },
  { key: 'runtime', label: '运行时长', desc: '按建站日期计算完整周年、天数和时分秒' },
  { key: 'lastActivity', label: '最后活动', desc: '距离最近一次发布或更新的时长' },
  { key: 'moments', label: '动态', desc: '已发布微动态总数' },
  { key: 'visits', label: '历史访问', desc: '本站累计访问次数（需开启访问统计）' },
  { key: 'online', label: '当前在线', desc: '近 5 分钟在线访客数（需开启访问统计）' },
] as const;

export interface SiteStatsRow {
  key: SiteStatsKey;
  label: string;
  value: string;
  unit?: string;
  href?: string;
  liveOnline?: boolean;
  runtime?: { startDate: string; timezone: string; precision?: SiteRuntimePrecision };
}

export interface BuildSiteStatsInput {
  site: Pick<ThemeSite, 'aside' | 'modules' | 'permalinks' | 'timezone' | 'footer'>;
  publishedPosts: readonly StoredItem[];
  publishedMoments: readonly StoredItem[];
  publishedPages: readonly StoredItem[];
  footerStats?: { online: number; total: number; today: number; page: number } | null;
  runtimePrecision?: SiteRuntimePrecision;
  now?: Date;
}

function dayKeyInTz(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', dateStyle: 'short' }).format(date);
  }
}

function formatLastActivity(latestMs: number, nowMs: number): { value: string; unit?: string } {
  const diffSec = Math.max(0, Math.floor((nowMs - latestMs) / 1000));
  if (diffSec < 3600) return { value: '刚刚' };
  const hours = Math.floor(diffSec / 3600);
  if (hours < 24) return { value: String(hours), unit: '小时前' };
  const days = Math.floor(diffSec / 86_400);
  return { value: days.toLocaleString('zh-CN'), unit: '天前' };
}

/** 根据主题配置与站点公开内容生成侧边栏「站点统计」展示行，严格遵循模块隔离。 */
export function buildSiteStatsRows(input: BuildSiteStatsInput): SiteStatsRow[] {
  const { site, publishedPosts, publishedMoments, publishedPages, footerStats } = input;
  if (!site.aside.showSiteStatsCard) return [];

  const selected = [...new Set(site.aside.siteStatsItems)];
  if (!selected.length) return [];

  const posts = site.modules.posts ? publishedPosts : [];
  const moments = site.modules.moments ? publishedMoments : [];
  const pages = site.modules.pages ? publishedPages : [];

  const categorySet = new Set<string>();
  const tagSet = new Set<string>();
  for (const p of posts) {
    for (const c of p.meta.categories ?? []) categorySet.add(c);
    for (const t of p.meta.tags ?? []) tagSet.add(t);
  }
  for (const m of moments) {
    for (const t of m.meta.tags ?? []) tagSet.add(t);
  }

  let totalWords: number | null = null;
  const getTotalWords = (): number => {
    if (totalWords !== null) return totalWords;
    let sum = 0;
    for (const item of posts) sum += wordCount(item.body);
    for (const item of moments) sum += wordCount(item.body);
    for (const item of pages) sum += wordCount(item.body);
    totalWords = sum;
    return sum;
  };

  let latestMs: number | null | undefined;
  const getLatestMs = (): number | null => {
    if (latestMs !== undefined) return latestMs;
    let best = 0;
    for (const item of [...posts, ...moments, ...pages]) {
      const iso = item.meta.updatedAt || item.meta.publishedAt;
      if (!iso) continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms > best) best = ms;
    }
    latestMs = best > 0 ? best : null;
    return latestMs;
  };

  let earliestMs: number | null | undefined;
  const getEarliestMs = (): number | null => {
    if (earliestMs !== undefined) return earliestMs;
    let earliest = Infinity;
    for (const item of [...posts, ...moments, ...pages]) {
      const iso = item.meta.publishedAt || item.meta.createdAt;
      if (!iso) continue;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms) && ms < earliest) earliest = ms;
    }
    earliestMs = Number.isFinite(earliest) ? earliest : null;
    return earliestMs;
  };

  const nowDate = input.now ?? new Date();
  const nowMs = nowDate.getTime();
  const rows: SiteStatsRow[] = [];

  for (const key of selected) {
    switch (key) {
      case 'posts': {
        if (!site.modules.posts) break;
        rows.push({
          key,
          label: '文章',
          value: posts.length.toLocaleString('zh-CN'),
          href: postListPath(site),
        });
        break;
      }
      case 'categories': {
        if (!site.modules.posts) break;
        rows.push({
          key,
          label: '分类',
          value: categorySet.size.toLocaleString('zh-CN'),
          href: site.modules.taxonomy ? sectionPath(site, 'categories') : undefined,
        });
        break;
      }
      case 'tags': {
        if (!site.modules.posts && !site.modules.moments) break;
        rows.push({
          key,
          label: '标签',
          value: tagSet.size.toLocaleString('zh-CN'),
          href: site.modules.taxonomy ? sectionPath(site, 'tags') : undefined,
        });
        break;
      }
      case 'words': {
        if (!site.modules.posts && !site.modules.moments && !site.modules.pages) break;
        rows.push({
          key,
          label: '总字数',
          value: getTotalWords().toLocaleString('zh-CN'),
        });
        break;
      }
      case 'runtime': {
        let startDate = site.footer.startDate;
        if (!startDate) {
          const earliest = getEarliestMs();
          if (earliest !== null) startDate = dayKeyInTz(new Date(earliest), site.timezone);
        }
        const precision = input.runtimePrecision;
        const clock = createSiteRuntimeClock(startDate, site.timezone, precision);
        if (!clock) break;
        rows.push({
          key,
          label: '运行时长',
          value: clock(nowDate),
          runtime: { startDate, timezone: site.timezone, ...(precision && { precision }) },
        });
        break;
      }
      case 'lastActivity': {
        const last = getLatestMs();
        if (last === null) break;
        const formatted = formatLastActivity(last, nowMs);
        rows.push({
          key,
          label: '最后活动',
          value: formatted.value,
          unit: formatted.unit,
        });
        break;
      }
      case 'moments': {
        if (!site.modules.moments) break;
        rows.push({
          key,
          label: '动态',
          value: moments.length.toLocaleString('zh-CN'),
          href: sectionPath(site, 'journals'),
        });
        break;
      }
      case 'visits': {
        if (!site.modules.analytics || !footerStats) break;
        rows.push({
          key,
          label: '历史访问',
          value: footerStats.total.toLocaleString('zh-CN'),
        });
        break;
      }
      case 'online': {
        if (!site.modules.analytics || !footerStats) break;
        rows.push({
          key,
          label: '当前在线',
          value: footerStats.online.toLocaleString('zh-CN'),
          unit: '人',
          liveOnline: true,
        });
        break;
      }
    }
  }

  return rows;
}
