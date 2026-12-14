import { contentPath, postListPath, postVisitPaths, sectionPath } from './permalinks';
import { permalinkPrefixes } from '../schema/permalinks';
import { siteForTheme } from '../schema';
import type { Runtime } from './runtime';
import { ANALYTICS_EVENTS, ANALYTICS_EVENT_LABELS, type AnalyticsEventName } from '../schema/analytics';
import type { EventsData, Traffic } from '../store/operations';
import type { ContentRepo } from '../store/repo';

export type AnalyticsRange = 7 | 30 | 90 | 365;

export interface AnalyticsSummary {
  range: AnalyticsRange;
  online: number;
  lifetimeVisits: number;
  todayPv: number;
  todayUv: number;
  yesterdayPv: number;
  rangePv: number;
  rangeUv: number;
  totalEvents: number;
  readCompletes: number;
  postPagePv: number;
  readCompletionRate: number;
  totalLikes: number;
  daily: { date: string; short: string; pv: number; uv: number; rssRequests: number; sitemapRequests: number }[];
  rssRequests: number;
  sitemapRequests: number;
  maxDailyPv: number;
  topPages: { path: string; title: string; editHref: string; pv: number; reads: number; likes: number; share: number }[];
  eventBreakdown: { name: AnalyticsEventName; label: string; count: number; share: number }[];
  referrers: { host: string; count: number; share: number }[];
  devices: { label: string; count: number; share: number }[];
  browsers: { label: string; count: number; share: number }[];
  searchTerms: { term: string; count: number }[];
  outboundHosts: { host: string; count: number }[];
  recentEvents: { at: string; name: AnalyticsEventName; labelText: string; path: string; detail: string }[];
}

const deviceLabels: Record<string, string> = {
  desktop: '桌面端',
  mobile: '移动端',
  tablet: '平板',
  bot: '爬虫/工具',
};

function dayKeys(range: number, timezone: string, nowMs = Date.now()): string[] {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' });
  const today = fmt.format(nowMs);
  const [y, m, d] = today.split('-').map(Number);
  const endUtc = Date.UTC(y!, m! - 1, d!);
  const out: string[] = [];
  for (let i = range - 1; i >= 0; i--) {
    const dt = new Date(endUtc - i * 86_400_000);
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    out.push(`${yy}-${mm}-${dd}`);
  }
  return out;
}

function topEntries(map: Map<string, number>, limit: number): { key: string; count: number; share: number }[] {
  let sum = 0;
  for (const v of map.values()) sum += v;
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key, count]) => ({ key, count, share: sum > 0 ? Math.round((count / sum) * 100) : 0 }));
}

export function buildAnalyticsSummary(input: {
  range: AnalyticsRange;
  timezone: string;
  online: number;
  lifetimeVisits: number;
  visits: Traffic;
  events: EventsData;
  likes: Record<string, number>;
  repo: ContentRepo;
  nowMs?: number;
}): AnalyticsSummary {
  const keys = dayKeys(input.range, input.timezone, input.nowMs);
  const todayKey = keys[keys.length - 1]!;
  const yesterdayKey = keys[keys.length - 2] ?? '';

  const pageMap = new Map<string, number>();
  const refMap = new Map<string, number>();
  const devMap = new Map<string, number>();
  const brMap = new Map<string, number>();
  const eventMap = new Map<AnalyticsEventName, number>();
  const searchMap = new Map<string, number>();
  const outMap = new Map<string, number>();
  const readMap = new Map<string, number>();

  let rangePv = 0;
  let rangeUv = 0;
  let postPagePv = 0;

  // 路径 → 内容标题与点赞映射
  const site = input.repo.site();
  const postByPath = new Map<string, { id: string; title: string }>();
  for (const post of input.repo.all('post')) {
    const entry = { id: post.id, title: post.meta.title ?? post.meta.slug ?? post.id };
    for (const path of postVisitPaths(post, site)) postByPath.set(path, entry);
  }
  const pageByPath = new Map<string, { id: string; title: string }>();
  for (const pg of input.repo.all('page')) {
    if (!pg.meta.slug) continue;
    const entry = { id: pg.id, title: pg.meta.title ?? pg.meta.slug };
    pageByPath.set(`/${pg.meta.slug}`, entry);
    pageByPath.set(contentPath(pg, site), entry);
  }
  const daily = keys.map((date) => {
    const v = input.visits[date];
    const pv = v?.total ?? 0;
    const uv = v?.uv ?? 0;
    rangePv += pv;
    rangeUv += uv;
    if (v) {
      for (const [p, c] of Object.entries(v.paths)) {
        pageMap.set(p, (pageMap.get(p) ?? 0) + c);
        if (postByPath.has(p) || p.startsWith('/posts/')) postPagePv += c;
      }
      for (const [r, c] of Object.entries(v.referrers ?? {})) refMap.set(r, (refMap.get(r) ?? 0) + c);
      for (const [dv, c] of Object.entries(v.devices ?? {})) devMap.set(dv, (devMap.get(dv) ?? 0) + c);
      for (const [br, c] of Object.entries(v.browsers ?? {})) brMap.set(br, (brMap.get(br) ?? 0) + c);
    }
    const ev = input.events.days[date];
    if (ev) {
      for (const name of ANALYTICS_EVENTS) {
        const c = ev.counts[name] ?? 0;
        if (c > 0) eventMap.set(name, (eventMap.get(name) ?? 0) + c);
      }
      for (const [term, c] of Object.entries(ev.searchTerms)) searchMap.set(term, (searchMap.get(term) ?? 0) + c);
      for (const [host, c] of Object.entries(ev.outboundHosts)) outMap.set(host, (outMap.get(host) ?? 0) + c);
      for (const [p, c] of Object.entries(ev.readPaths)) readMap.set(p, (readMap.get(p) ?? 0) + c);
    }
    return { date, short: date.slice(5), pv, uv, rssRequests: ev?.rssRequests ?? 0, sitemapRequests: ev?.sitemapRequests ?? 0 };
  });

  const fixedTitles: Record<string, string> = {
    '/': '博客首页',
    '/posts': '文章列表',
    [postListPath(site)]: '文章列表',
    '/moments': '动态时间线',
    '/browse/archives': '归档',
    '/browse/categories': '分类目录',
    '/browse/tags': '标签索引',
    '/search': '站内搜索',
    '/browse/search': '站内搜索',
    '/browse/links': '友情链接',
    '/browse/photos': '相册',
    '/comments/guestbook': '留言板',
  };

  const labels = { archives: '归档', categories: '分类目录', tags: '标签索引', links: '友情链接', photos: '相册', journals: '动态时间线' };
  for (const section of permalinkPrefixes) fixedTitles[sectionPath(site, section)] = labels[section];

  const topPages = topEntries(pageMap, 15).map(({ key: path, count: pv, share }) => {
    const post = postByPath.get(path);
    const pg = pageByPath.get(path);
    return {
      path,
      title: post?.title ?? pg?.title ?? fixedTitles[path] ?? path,
      editHref: post ? `/admin/edit?type=post&id=${post.id}` : pg ? `/admin/edit?type=page&id=${pg.id}` : '',
      pv,
      reads: readMap.get(path) ?? 0,
      likes: post ? (input.likes[post.id] ?? 0) : 0,
      share,
    };
  });

  let totalEvents = 0;
  for (const v of eventMap.values()) totalEvents += v;
  const eventBreakdown = ANALYTICS_EVENTS.map((name) => {
    const count = eventMap.get(name) ?? 0;
    return {
      name,
      label: ANALYTICS_EVENT_LABELS[name],
      count,
      share: totalEvents > 0 ? Math.round((count / totalEvents) * 100) : 0,
    };
  }).sort((a, b) => b.count - a.count);

  const readCompletes = eventMap.get('read_complete') ?? 0;
  const readCompletionRate = postPagePv > 0 ? Math.min(100, Math.round((readCompletes / postPagePv) * 100)) : 0;
  const totalLikes = Object.values(input.likes).reduce((sum, n) => sum + n, 0);
  const maxDailyPv = daily.reduce((m, item) => Math.max(m, item.pv), 0);

  return {
    range: input.range,
    online: input.online,
    lifetimeVisits: input.lifetimeVisits,
    todayPv: input.visits[todayKey]?.total ?? 0,
    todayUv: input.visits[todayKey]?.uv ?? 0,
    yesterdayPv: input.visits[yesterdayKey]?.total ?? 0,
    rangePv,
    rangeUv,
    totalEvents,
    readCompletes,
    postPagePv,
    readCompletionRate,
    totalLikes,
    daily,
    rssRequests: daily.reduce((sum, day) => sum + day.rssRequests, 0),
    sitemapRequests: daily.reduce((sum, day) => sum + day.sitemapRequests, 0),
    maxDailyPv,
    topPages,
    eventBreakdown,
    referrers: topEntries(refMap, 10).map(({ key: host, count, share }) => ({ host, count, share })),
    devices: topEntries(devMap, 6).map(({ key, count, share }) => ({ label: deviceLabels[key] ?? key, count, share })),
    browsers: topEntries(brMap, 8).map(({ key: label, count, share }) => ({ label, count, share })),
    searchTerms: topEntries(searchMap, 12).map(({ key: term, count }) => ({ term, count })),
    outboundHosts: topEntries(outMap, 12).map(({ key: host, count }) => ({ host, count })),
    recentEvents: [...input.events.recent]
      .reverse()
      .slice(0, 30)
      .map((item) => ({
        at: item.at,
        name: item.name,
        labelText: ANALYTICS_EVENT_LABELS[item.name],
        path: item.path,
        detail: item.label,
      })),
  };
}

export async function readAnalyticsSummary(rt: Runtime, range: AnalyticsRange) {
  const site = siteForTheme(rt.repo.site());
  const [visits, events, likes] = await Promise.all([
    rt.operations.visits().catch(() => ({})),
    rt.operations.events().catch(() => ({ days: {}, recent: [] })),
    rt.operations.likes().catch(() => ({})),
  ]);
  const lifetime = (await rt.operations.lifetimeVisits().catch(() => 0)) + site.footer.visitOffset;
  return buildAnalyticsSummary({
    range,
    timezone: site.timezone,
    online: rt.presence.count(),
    lifetimeVisits: lifetime,
    visits,
    events,
    likes,
    repo: rt.repo,
  });
}
