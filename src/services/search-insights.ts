import type { SiteConfig } from '../schema';
import { referrerLabel } from '../utils/telemetry-ua';
import { resolvePublicRoute } from './permalinks';
import type { Runtime } from './runtime';

export interface SearchLandingRow {
  path: string;
  title: string;
  sessions: number;
  engines: Record<string, number>;
  keywords: string[];
}

export interface BingQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
}

export interface SearchKeywordInsights {
  days: number;
  totalSearchSessions: number;
  engines: Record<string, number>;
  landings: SearchLandingRow[];
  bing: {
    configured: boolean;
    error?: string;
    queries: BingQueryRow[];
  };
}

function normalizeEngineName(host: string): string {
  const h = host.toLowerCase();
  if (h.includes('google.')) return 'Google';
  if (h.includes('bing.com')) return 'Bing';
  if (h.includes('baidu.com')) return '百度';
  if (h.includes('duckduckgo.com')) return 'DuckDuckGo';
  if (h.includes('sogou.com')) return '搜狗';
  if (h.includes('so.com')) return '360搜索';
  if (h.includes('yandex.')) return 'Yandex';
  return host;
}

export function summarizeSearchLandings(
  rt: Pick<Runtime, 'repo' | 'telemetry'>,
  days = 30,
  nowMs = Date.now(),
): { totalSearchSessions: number; engines: Record<string, number>; landings: SearchLandingRow[] } {
  const safeDays = Math.min(365, Math.max(1, Math.floor(days)));
  const fromMs = nowMs - safeDays * 86_400_000;
  const rows = rt.telemetry.readRange(fromMs, nowMs);

  const engineTotals: Record<string, number> = {};
  const byPath = new Map<string, { sessions: number; engines: Record<string, number> }>();
  let totalSearchSessions = 0;

  for (const r of rows) {
    if (r.kind !== 'visit' || !r.ref || referrerLabel(r.ref) !== '搜索引擎') continue;
    totalSearchSessions++;
    const engine = normalizeEngineName(r.ref);
    engineTotals[engine] = (engineTotals[engine] ?? 0) + 1;

    const entry = r.entry || '/';
    const slot = byPath.get(entry) ?? { sessions: 0, engines: {} };
    slot.sessions++;
    slot.engines[engine] = (slot.engines[engine] ?? 0) + 1;
    byPath.set(entry, slot);
  }

  const landings: SearchLandingRow[] = [...byPath.entries()]
    .sort((a, b) => b[1].sessions - a[1].sessions)
    .slice(0, 20)
    .map(([pathname, info]) => {
      const route = resolvePublicRoute(rt.repo, pathname);
      const item = route?.item;
      const keywords = item
        ? (item.meta.seo?.keywords?.length ? item.meta.seo.keywords : item.meta.tags ?? []).slice(0, 6)
        : [];
      const title = item?.meta.title ?? (pathname === '/' ? '首页' : pathname);
      return {
        path: pathname,
        title,
        sessions: info.sessions,
        engines: info.engines,
        keywords,
      };
    });

  return { totalSearchSessions, engines: engineTotals, landings };
}

export async function fetchBingQueryStats(
  site: SiteConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ configured: boolean; error?: string; queries: BingQueryRow[] }> {
  const apiKey = site.seo.bingWebmasterApiKey.trim();
  if (!apiKey) return { configured: false, queries: [] };

  try {
    const siteOrigin = new URL(site.url).origin;
    const endpoint = `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?siteUrl=${encodeURIComponent(siteOrigin)}&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetchImpl(endpoint, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { configured: true, error: `HTTP ${res.status}`, queries: [] };
    }
    const payload = await res.json() as { d?: Array<Record<string, unknown>> };
    const list = Array.isArray(payload?.d) ? payload.d : [];
    const grouped = new Map<string, { clicks: number; impressions: number; posSum: number; posWeight: number }>();

    for (const row of list) {
      const query = typeof row.Query === 'string' ? row.Query.trim() : '';
      if (!query) continue;
      const clicks = Number(row.Clicks ?? 0) || 0;
      const impressions = Number(row.Impressions ?? 0) || 0;
      const pos = Number(row.AvgImpressionPosition ?? row.AvgClickPosition ?? 0) || 0;
      const weight = impressions > 0 ? impressions : 1;
      const prev = grouped.get(query) ?? { clicks: 0, impressions: 0, posSum: 0, posWeight: 0 };
      prev.clicks += clicks;
      prev.impressions += impressions;
      if (pos > 0) {
        prev.posSum += pos * weight;
        prev.posWeight += weight;
      }
      grouped.set(query, prev);
    }

    const queries: BingQueryRow[] = [...grouped.entries()]
      .map(([query, stats]) => ({
        query,
        clicks: stats.clicks,
        impressions: stats.impressions,
        avgPosition: stats.posWeight > 0 ? Number((stats.posSum / stats.posWeight).toFixed(1)) : 0,
      }))
      .sort((a, b) => (b.clicks - a.clicks) || (b.impressions - a.impressions))
      .slice(0, 30);

    return { configured: true, queries };
  } catch (err) {
    return {
      configured: true,
      error: err instanceof Error ? err.message : 'Bing API 请求失败',
      queries: [],
    };
  }
}

export async function getSearchKeywordInsights(
  rt: Pick<Runtime, 'repo' | 'telemetry'>,
  days = 30,
  fetchImpl?: typeof fetch,
): Promise<SearchKeywordInsights> {
  const landingSummary = summarizeSearchLandings(rt, days);
  const bing = await fetchBingQueryStats(rt.repo.site(), fetchImpl);
  return {
    days: Math.min(365, Math.max(1, Math.floor(days))),
    ...landingSummary,
    bing,
  };
}
