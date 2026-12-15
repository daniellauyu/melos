import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { SiteConfig } from '../schema';
import { atomicWrite } from '../store/fs';
import type { StoredItem } from '../store/repo';
import { contentPath } from './permalinks';
import type { Runtime } from './runtime';

export type SeoPushEngine = 'baidu' | 'indexnow';

export interface BaiduPushResult {
  ok: boolean;
  success?: number;
  remain?: number;
  notSameSite?: string[];
  notValid?: string[];
  error?: string;
}

export interface IndexNowPushResult {
  ok: boolean;
  status?: number;
  count?: number;
  error?: string;
}

export interface SeoPushRecord {
  at: string;
  trigger: 'auto' | 'manual' | 'cli';
  urlCount: number;
  sampleUrls: string[];
  baidu?: BaiduPushResult;
  indexnow?: IndexNowPushResult;
}

export interface SeoPushUrlStatus {
  baidu?: string;
  indexnow?: string;
}

export type SeoPushStatusMap = Record<string, SeoPushUrlStatus>;

export interface SeoPushCoverage {
  total: number;
  baiduPushed: number;
  baiduUnpushed: number;
  indexnowPushed: number;
  indexnowUnpushed: number;
}

const HISTORY_FILE = 'seo-push-history.json';
const STATUS_FILE = 'seo-pushed-urls.json';
const MAX_HISTORY = 20;

export function generateIndexNowKey(): string {
  return randomUUID().replace(/-/gu, '');
}

function historyPath(rt: Pick<Runtime, 'paths'>): string {
  return path.join(rt.paths.stateDir, HISTORY_FILE);
}

function statusPath(rt: Pick<Runtime, 'paths'>): string {
  return path.join(rt.paths.stateDir, STATUS_FILE);
}

export async function readSeoPushStatus(rt: Pick<Runtime, 'paths'>): Promise<SeoPushStatusMap> {
  try {
    const raw = await readFile(statusPath(rt), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as SeoPushStatusMap) : {};
  } catch {
    return {};
  }
}

async function markUrlsPushed(
  rt: Pick<Runtime, 'paths'>,
  urls: string[],
  engine: SeoPushEngine,
  at: string,
): Promise<SeoPushStatusMap> {
  const existing = await readSeoPushStatus(rt);
  if (!urls.length) return existing;
  const next: SeoPushStatusMap = { ...existing };
  for (const url of urls) {
    next[url] = { ...next[url], [engine]: at };
  }
  await atomicWrite(statusPath(rt), JSON.stringify(next));
  return next;
}

export async function filterUnpushedUrls(
  rt: Pick<Runtime, 'paths'>,
  urls: string[],
  engines: SeoPushEngine[],
  limit?: number,
): Promise<string[]> {
  const status = await readSeoPushStatus(rt);
  const filtered = urls.filter((url) => {
    const entry = status[url];
    if (!entry) return true;
    return engines.some((engine) => !entry[engine]);
  });
  return limit !== undefined && limit > 0 ? filtered.slice(0, limit) : filtered;
}

export async function summarizePushCoverage(
  rt: Pick<Runtime, 'repo' | 'paths'>,
  statusMap?: SeoPushStatusMap,
): Promise<SeoPushCoverage> {
  const urls = collectPushUrls(rt, { all: true });
  const status = statusMap ?? await readSeoPushStatus(rt);
  let baiduPushed = 0;
  let indexnowPushed = 0;
  for (const url of urls) {
    if (status[url]?.baidu) baiduPushed++;
    if (status[url]?.indexnow) indexnowPushed++;
  }
  return {
    total: urls.length,
    baiduPushed,
    baiduUnpushed: urls.length - baiduPushed,
    indexnowPushed,
    indexnowUnpushed: urls.length - indexnowPushed,
  };
}

export async function readSeoPushHistory(rt: Pick<Runtime, 'paths'>): Promise<SeoPushRecord[]> {
  try {
    const raw = await readFile(historyPath(rt), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SeoPushRecord[]) : [];
  } catch {
    return [];
  }
}

async function appendSeoPushHistory(rt: Pick<Runtime, 'paths'>, record: SeoPushRecord): Promise<SeoPushRecord[]> {
  const existing = await readSeoPushHistory(rt);
  const next = [record, ...existing].slice(0, MAX_HISTORY);
  await atomicWrite(historyPath(rt), JSON.stringify(next, null, 2));
  return next;
}

export function resolveItemPublicUrl(site: SiteConfig, item: StoredItem): string | null {
  if (item.meta.draft || item.meta.seo?.noindex) return null;
  if (item.meta.publishedAt && Date.parse(item.meta.publishedAt) > Date.now()) return null;
  try {
    return new URL(contentPath(item, site), site.url).href;
  } catch {
    return null;
  }
}

export function collectPushUrls(
  rt: Pick<Runtime, 'repo'>,
  opts: { ids?: string[]; urls?: string[]; all?: boolean } = {},
): string[] {
  const site = rt.repo.site();
  const collected = new Set<string>();
  const siteOrigin = new URL(site.url).origin;

  if (opts.urls?.length) {
    for (const raw of opts.urls) {
      try {
        const u = new URL(raw, site.url);
        if (u.origin === siteOrigin && (u.protocol === 'http:' || u.protocol === 'https:')) {
          collected.add(u.href);
        }
      } catch {}
    }
  }

  if (opts.ids?.length) {
    for (const id of opts.ids) {
      const item = rt.repo.get('post', id) ?? rt.repo.get('page', id) ?? rt.repo.get('moment', id);
      if (!item) continue;
      const url = resolveItemPublicUrl(site, item);
      if (url) collected.add(url);
    }
  }

  if (opts.all) {
    for (const kind of ['post', 'page', 'moment'] as const) {
      for (const item of rt.repo.published(kind)) {
        const url = resolveItemPublicUrl(site, item);
        if (url) collected.add(url);
      }
    }
  }

  return [...collected];
}

export async function pushToBaidu(
  site: SiteConfig,
  urls: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<BaiduPushResult> {
  const token = site.seo.baiduPushToken.trim();
  if (!token) return { ok: false, error: '未配置百度推送 Token' };
  if (!urls.length) return { ok: false, error: '没有可推送的 URL' };

  const siteOrigin = new URL(site.url).origin;
  let totalSuccess = 0;
  let lastRemain: number | undefined;
  const notSameSite: string[] = [];
  const notValid: string[] = [];

  for (let i = 0; i < urls.length; i += 2000) {
    const chunk = urls.slice(i, i + 2000);
    // 百度 data.zz.baidu.com 接口要求 site 参数保留原始协议与斜杠（不进行百分号编码）。
    const endpoint = `http://data.zz.baidu.com/urls?site=${siteOrigin}&token=${encodeURIComponent(token)}`;
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: chunk.join('\n'),
        signal: AbortSignal.timeout(10_000),
      });
      const data = await res.json().catch(() => ({})) as Record<string, unknown>;
      if (!res.ok || typeof data.error === 'number') {
        return {
          ok: false,
          error: typeof data.message === 'string' ? `${data.message} (${data.error ?? res.status})` : `HTTP ${res.status}`,
        };
      }
      if (typeof data.success === 'number') totalSuccess += data.success;
      if (typeof data.remain === 'number') lastRemain = data.remain;
      if (Array.isArray(data.not_same_site)) notSameSite.push(...data.not_same_site.map(String));
      if (Array.isArray(data.not_valid)) notValid.push(...data.not_valid.map(String));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '百度推送请求失败' };
    }
  }

  return {
    ok: true,
    success: totalSuccess,
    ...(lastRemain !== undefined && { remain: lastRemain }),
    ...(notSameSite.length && { notSameSite }),
    ...(notValid.length && { notValid }),
  };
}

export async function pushToIndexNow(
  site: SiteConfig,
  urls: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<IndexNowPushResult> {
  const key = site.seo.indexnowKey.trim();
  if (!key) return { ok: false, error: '未配置 IndexNow Key' };
  if (!urls.length) return { ok: false, error: '没有可推送的 URL' };

  const siteUrl = new URL(site.url);
  const keyLocation = `${siteUrl.origin}/${key}.txt`;

  let lastStatus = 200;
  let pushedCount = 0;
  for (let i = 0; i < urls.length; i += 10_000) {
    const urlList = urls.slice(i, i + 10_000);
    try {
      const res = await fetchImpl('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host: siteUrl.host,
          key,
          keyLocation,
          urlList,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      lastStatus = res.status;
      if (res.status !== 200 && res.status !== 202) {
        const text = await res.text().catch(() => '');
        return { ok: false, status: res.status, error: text.slice(0, 160) || `HTTP ${res.status}` };
      }
      pushedCount += urlList.length;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'IndexNow 请求失败' };
    }
  }

  return { ok: true, status: lastStatus, count: pushedCount };
}

export async function pushUrlsToSearchEngines(
  rt: Pick<Runtime, 'repo' | 'paths'>,
  opts: {
    urls: string[];
    engines?: SeoPushEngine[];
    trigger: 'auto' | 'manual' | 'cli';
    fetchImpl?: typeof fetch;
  },
): Promise<{ record: SeoPushRecord; history: SeoPushRecord[] }> {
  const site = rt.repo.site();
  const requested = opts.engines?.length
    ? new Set<SeoPushEngine>(opts.engines)
    : new Set<SeoPushEngine>([
        ...(site.seo.baiduPushEnabled && site.seo.baiduPushToken ? (['baidu'] as const) : []),
        ...(site.seo.indexnowEnabled && site.seo.indexnowKey ? (['indexnow'] as const) : []),
      ]);

  const record: SeoPushRecord = {
    at: new Date().toISOString(),
    trigger: opts.trigger,
    urlCount: opts.urls.length,
    sampleUrls: opts.urls.slice(0, 5),
  };

  if (requested.has('baidu')) {
    record.baidu = await pushToBaidu(site, opts.urls, opts.fetchImpl);
    if (record.baidu.ok) {
      const rejected = new Set([...(record.baidu.notSameSite ?? []), ...(record.baidu.notValid ?? [])]);
      const accepted = opts.urls.filter((u) => !rejected.has(u));
      await markUrlsPushed(rt, accepted, 'baidu', record.at);
    }
  }
  if (requested.has('indexnow')) {
    record.indexnow = await pushToIndexNow(site, opts.urls, opts.fetchImpl);
    if (record.indexnow.ok) {
      await markUrlsPushed(rt, opts.urls, 'indexnow', record.at);
    }
  }

  const history = await appendSeoPushHistory(rt, record);
  return { record, history };
}

export function triggerAutoPushForItem(
  rt: Pick<Runtime, 'repo' | 'paths'>,
  item: StoredItem,
  fetchImpl?: typeof fetch,
): void {
  const site = rt.repo.site();
  if (!site.allowIndexing || !site.seo.autoPushOnPublish) return;
  const hasEngine = (site.seo.baiduPushEnabled && Boolean(site.seo.baiduPushToken))
    || (site.seo.indexnowEnabled && Boolean(site.seo.indexnowKey));
  if (!hasEngine) return;
  const url = resolveItemPublicUrl(site, item);
  if (!url) return;
  void pushUrlsToSearchEngines(rt, { urls: [url], trigger: 'auto', fetchImpl }).catch(() => {});
}
