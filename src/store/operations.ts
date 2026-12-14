import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  ANALYTICS_EVENTS,
  classifyBrowser,
  classifyDevice,
  classifyReferrer,
  type AnalyticsEventName,
  type TrackEventInput,
} from '../schema/analytics';
import { assertNotSymlink, atomicWrite } from './fs';
import { commentIdSchema, commentTargetSchema } from '../schema/comments';
import { COMMENT_OWNER_LIKE, commentLikeProof } from '../utils/comment-ownership';
import { momentLikeProof } from '../utils/moment-like';
import { idSchema } from '../schema';
import { discoveryRequestSchema, searchCrawlerOf } from '../schema/discovery';
import { reportEvents } from '../schema/analytics-report';
import type { AnalyticsHistory } from '../schema/analytics-history';
import { analyticsHistoryLedger, analyticsHistoryState, mergeAnalyticsDays, planAnalyticsImport } from './analytics-history';

const Event = z.enum(['startup', 'content-save', 'comment-moderation', 'settings-save', 'theme-change', 'login',
  'login-success', 'login-failed', 'login-locked', 'logout', 'device-authorization', 'token-create', 'token-revoke',
  'admin-access', 'admin-change', 'api-change', 'reload-failed', 'request-failed', 'mail-failed']);
const Entry = z.object({
  at: z.iso.datetime(), level: z.enum(['info', 'warn', 'error']), event: Event, status: z.number().int().optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OTHER']).optional(),
  route: z.string().regex(/^\/[A-Za-z0-9_./*\[\]-]{0,160}$/u).optional(),
  actor: z.string().regex(/^[A-Za-z0-9_.-]{3,32}$/u).optional(),
  source: z.string().regex(/^[a-f0-9]{16}$/u).optional(),
  operation: z.string().regex(/^[a-z-]{1,32}$/u).optional(),
  detail: z.enum(['cross-origin', 'session-required', 'not-installed', 'exception', 'form-error']).optional(),
});
const Journal = z.array(Entry).max(500);
const archiveName = /^\d{4}-\d{2}-\d{2}T[0-9.-]+Z-[a-f0-9]{64}\.json$/u;
const archiveDir = 'journal-archive';

const DayTraffic = z.object({
  total: z.number().int().nonnegative(),
  uv: z.number().int().nonnegative().default(0),
  paths: z.record(z.string(), z.number().int().nonnegative()),
  referrers: z.record(z.string(), z.number().int().nonnegative()).default({}),
  devices: z.record(z.string(), z.number().int().nonnegative()).default({}),
  browsers: z.record(z.string(), z.number().int().nonnegative()).default({}),
});
const Visits = z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), DayTraffic);
const Totals = z.object({ lifetimeVisits: z.number().int().nonnegative() });
const LikeTarget = z.string().regex(/^(?:post|moment)_[0-9A-HJKMNP-TV-Z]{26}$/u);
const Likes = z.record(LikeTarget, z.number().int().nonnegative());
const MomentId = idSchema('moment');
const MomentVotes = z.record(MomentId, z.array(z.string().regex(/^[a-f0-9]{64}$/u)));
const CommentLikes = z.record(commentIdSchema, z.array(
  z.union([z.literal(COMMENT_OWNER_LIKE), z.string().regex(/^[a-f0-9]{64}$/u)]),
));
const PostBaseViews = z.record(z.string().regex(/^post_[0-9A-HJKMNP-TV-Z]{26}$/u), z.number().int().nonnegative());

const DayEvents = z.object({
  counts: z.record(z.string(), z.number().int().nonnegative()).default({}),
  searchTerms: z.record(z.string(), z.number().int().nonnegative()).default({}),
  outboundHosts: z.record(z.string(), z.number().int().nonnegative()).default({}),
  readPaths: z.record(z.string(), z.number().int().nonnegative()).default({}),
  rssRequests: z.number().int().nonnegative().optional(),
  sitemapRequests: z.number().int().nonnegative().optional(),
  dimensions: z.record(z.string(), z.int().nonnegative()).optional(),
  droppedDimensions: z.int().nonnegative().optional(),
});
const RecentEvent = z.object({
  at: z.iso.datetime(),
  name: z.enum(ANALYTICS_EVENTS),
  path: z.string().max(180),
  label: z.string().max(80).default(''),
});
const RecentSearch = RecentEvent.pick({ at: true, label: true });
const EventsStore = z.object({
  days: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), DayEvents).default({}),
  recent: z.array(RecentEvent).max(60).default([]),
  recentSearches: z.array(RecentSearch).max(100).optional(),
  recentDiscovery: z.array(discoveryRequestSchema).max(200).optional(),
});

type Log = z.infer<typeof Journal>[number];
export type OperationDetails = Pick<Log, 'method' | 'route' | 'actor' | 'source' | 'operation' | 'detail'>;

export function formatOperationLog({ at, level, event, status, method, route, actor, source, operation, detail }: Log) {
  return [at, level.toUpperCase(), event, status, method, route, operation, actor && `user=${actor}`, source && `source=${source}`, detail]
    .filter((part) => part !== undefined && part !== '').join('  ');
}
export type Traffic = z.infer<typeof Visits>;
export type EventsData = z.infer<typeof EventsStore>;
type LikeMap = z.infer<typeof Likes>;

export interface VisitContext {
  ip?: string;
  userAgent?: string;
  referer?: string;
  siteHost?: string;
  dimensionPath?: string;
}

function bumpMap(map: Record<string, number>, key: string, maxKeys: number) {
  if (!key) return;
  if (Object.hasOwn(map, key)) {
    map[key] = (map[key] ?? 0) + 1;
  } else if (Object.keys(map).length < maxKeys) {
    Object.defineProperty(map, key, { value: 1, writable: true, enumerable: true, configurable: true });
  }
}

function emptyDayEvents(): z.infer<typeof DayEvents> {
  return { counts: {}, searchTerms: {}, outboundHosts: {}, readPaths: {} };
}

function addDimension(day: z.infer<typeof DayEvents>, event: z.infer<typeof reportEvents>, path: string, ctx: VisitContext) {
  if (path.length > 220 || /[\s?#]/u.test(path)) return;
  const source = classifyReferrer(ctx.referer ?? '', ctx.siteHost ?? '');
  const agent = ctx.userAgent ?? '';
  const device = searchCrawlerOf(agent) ? 'crawler' : classifyDevice(agent);
  const key = [event, path, source, device].join('\t');
  day.dimensions ??= {};
  if (!Object.hasOwn(day.dimensions, key) && Object.keys(day.dimensions).length >= 1200) {
    day.droppedDimensions = (day.droppedDimensions ?? 0) + 1;
    return;
  }
  day.dimensions[key] = (day.dimensions[key] ?? 0) + 1;
}

export class Operations {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly uvSalt = randomBytes(16).toString('hex');
  private readonly dailyVisitors = new Map<string, Set<string>>();
  private readonly contentLikers = new Map<string, Set<string>>();
  private readonly flushIntervalMs: number;
  private visitsCache: Traffic | null = null;
  private totalsCache: number | null = null;
  private eventsCache: EventsData | null = null;
  private likesCache: LikeMap | null = null;
  private momentVotesCache: z.infer<typeof MomentVotes> | null = null;
  private baseViewsCache: Record<string, number> | null = null;
  private historyCache: ReturnType<typeof analyticsHistoryState> | null = null;
  private dirty = { visits: false, totals: false, events: false };
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly stateDir: string, options: { flushIntervalMs?: number } = {}) {
    this.flushIntervalMs = Math.max(0, options.flushIntervalMs ?? 0);
  }

  private async read<T>(file: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
    await assertNotSymlink(this.stateDir);
    const target = join(this.stateDir, file);
    await assertNotSymlink(target);
    try { return schema.parse(JSON.parse(await readFile(target, 'utf8'))); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw error;
    }
  }

  private write<T>(task: () => Promise<T>) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async save(file: string, data: unknown, mode?: number) {
    await assertNotSymlink(this.stateDir);
    await mkdir(this.stateDir, { recursive: true });
    await atomicWrite(join(this.stateDir, file), JSON.stringify(data), mode);
  }

  private scheduleFlush(): Promise<void> {
    if (this.flushIntervalMs === 0) return this.flushDirtyUnlocked();
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush().catch(() => undefined);
      }, this.flushIntervalMs);
      this.flushTimer.unref();
    }
    return Promise.resolve();
  }

  private async flushDirtyUnlocked(): Promise<void> {
    if (!this.dirty.visits && !this.dirty.totals && !this.dirty.events) return;
    const dir = join(this.stateDir, 'analytics');
    await assertNotSymlink(dir);
    await mkdir(dir, { recursive: true });
    if (this.dirty.visits && this.visitsCache) {
      const retained = Object.fromEntries(
        Object.entries(this.visitsCache).sort(([a], [b]) => a.localeCompare(b)).slice(-365),
      );
      this.visitsCache = retained;
      await this.save('analytics/views.json', retained);
      this.dirty.visits = false;
    }
    if (this.dirty.totals && this.totalsCache !== null) {
      await this.save('analytics/totals.json', { lifetimeVisits: this.totalsCache });
      this.dirty.totals = false;
    }
    if (this.dirty.events && this.eventsCache) {
      const days = Object.entries(this.eventsCache.days).sort(([a], [b]) => a.localeCompare(b)).slice(-365);
      const cutoff = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
      const retainedDays = Object.fromEntries(days.map(([day, value]) => {
        if (day >= cutoff || !value.dimensions) return [day, value];
        const { dimensions: _discarded, droppedDimensions: _dropped, ...retained } = value;
        return [day, retained];
      }));
      this.eventsCache = { ...this.eventsCache, days: retainedDays, recent: this.eventsCache.recent.slice(-50) };
      await this.save('analytics/events.json', this.eventsCache);
      this.dirty.events = false;
    }
  }

  /** 将内存中尚未落盘的统计增量立即原子写入磁盘。 */
  flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    return this.write(() => this.flushDirtyUnlocked());
  }

  /** 按 IP（加盐内存哈希，不落盘原始 IP）判断当日是否为新访客，防止轮换 UA 刷高 UV。 */
  private isNewDailyVisitor(day: string, ip: string): boolean {
    if (!ip) return false;
    if (this.dailyVisitors.size > 2) {
      for (const oldDay of this.dailyVisitors.keys()) {
        if (oldDay !== day) this.dailyVisitors.delete(oldDay);
      }
    }
    let set = this.dailyVisitors.get(day);
    if (!set) {
      set = new Set<string>();
      this.dailyVisitors.set(day, set);
    }
    const token = createHash('sha256')
      .update(`${this.uvSalt}\0${day}\0${ip}`)
      .digest('hex')
      .slice(0, 20);
    if (set.has(token) || set.size >= 50_000) return false;
    set.add(token);
    return true;
  }

  private async journalSnapshot() {
    const records = await this.read('journal.json', Journal, []);
    const folder = join(this.stateDir, archiveDir);
    await assertNotSymlink(folder);
    const files = (await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    })).filter((file) => archiveName.test(file)).sort();
    // An interruption after writing the archive can leave the same completed batch in the active file.
    return { records, archives: records.length === 500 ? files.filter((file) => file !== this.journalArchive(records)) : files };
  }

  private journalArchive(records: Log[]): string {
    const time = records.at(-1)!.at.replaceAll(':', '-');
    return `${time}-${createHash('sha256').update(JSON.stringify(records)).digest('hex')}.json`;
  }

  async logs(): Promise<Log[]> {
    const { records, archives } = await this.write(() => this.journalSnapshot());
    const latest = archives.at(-1);
    const prior = records.length < 500 && latest ? await this.read(join(archiveDir, latest), Journal, []) : [];
    return [...prior, ...records].slice(-500);
  }

  async *allLogs(): AsyncGenerator<Log> {
    const { records, archives } = await this.write(() => this.journalSnapshot());
    for (const file of archives) yield* await this.read(join(archiveDir, file), Journal, []);
    yield* records;
  }

  log(event: Log['event'], level: Log['level'] = 'info', status?: number, details: OperationDetails = {}) {
    return this.write(async () => {
      const records = await this.read('journal.json', Journal, []);
      const entry = Entry.parse({ at: new Date().toISOString(), level, event, status, ...details });
      if (records.length === 500) {
        const dir = join(this.stateDir, archiveDir);
        await assertNotSymlink(dir);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await this.save(join(archiveDir, this.journalArchive(records)), records, 0o600);
      }
      await this.save('journal.json', records.length === 500 ? [entry] : [...records, entry], 0o600);
    });
  }

  private async loadVisitsUnlocked(): Promise<Traffic> {
    if (this.visitsCache) return this.visitsCache;
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    const loaded = await this.read('analytics/views.json', Visits, {});
    this.visitsCache ??= loaded;
    return this.visitsCache;
  }

  async visits(): Promise<Traffic> {
    const [native, history] = await Promise.all([this.loadVisitsUnlocked(), this.loadHistory()]);
    return history.entries.length ? mergeAnalyticsDays(history.days, native) : native;
  }

  private async loadHistory() {
    if (this.historyCache) return this.historyCache;
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    const entries = await this.read('analytics/history-imports.json', analyticsHistoryLedger, []);
    this.historyCache ??= analyticsHistoryState(entries);
    return this.historyCache;
  }

  importAnalytics(snapshot: AnalyticsHistory, dryRun: boolean, footerOffset: number) {
    return this.write(async () => {
      const [native, history] = await Promise.all([this.loadVisitsUnlocked(), this.loadHistory()]);
      const total = await this.loadTotalsUnlocked(native);
      const plan = planAnalyticsImport(snapshot, history.entries, native, total, history.lifetimeVisits, footerOffset);
      if (dryRun || plan.duplicate || !plan.canApply || !Number.isSafeInteger(plan.total)) return { ...plan, applied: false };
      const next = analyticsHistoryState([...history.entries, { digest: plan.digest, snapshot }]);
      const dir = join(this.stateDir, 'analytics');
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      await this.save('analytics/history-imports.json', next.entries, 0o600);
      this.historyCache = next;
      return { ...plan, applied: true };
    });
  }

  private async loadTotalsUnlocked(views?: Traffic): Promise<number> {
    if (this.totalsCache === null) {
      await assertNotSymlink(this.stateDir);
      await assertNotSymlink(join(this.stateDir, 'analytics'));
      const stored = (await this.read('analytics/totals.json', Totals, { lifetimeVisits: 0 })).lifetimeVisits;
      const loadedViews = views ?? (await this.loadVisitsUnlocked());
      const windowSum = Object.values(loadedViews).reduce((sum, day) => sum + day.total, 0);
      this.totalsCache ??= Math.max(stored, windowSum);
    }
    return this.totalsCache;
  }

  async lifetimeVisits(): Promise<number> {
    const [native, history] = await Promise.all([this.loadTotalsUnlocked(), this.loadHistory()]);
    return native + history.lifetimeVisits;
  }

  visit(path: string, timezone: string, ctx: VisitContext = {}) {
    return this.write(async () => {
      if (!/^\/[a-zA-Z0-9/_.%-]{0,220}$/u.test(path)) return;
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(Date.now());
      const all = await this.loadVisitsUnlocked();
      const prevLifetime = await this.loadTotalsUnlocked(all);
      const entry = all[day] ?? { total: 0, uv: 0, paths: {}, referrers: {}, devices: {}, browsers: {} };
      entry.total++;
      if (this.isNewDailyVisitor(day, ctx.ip ?? '')) {
        entry.uv++;
      }
      bumpMap(entry.paths, path, 500);
      if (ctx.userAgent !== undefined) {
        bumpMap(entry.devices, classifyDevice(ctx.userAgent), 10);
        bumpMap(entry.browsers, classifyBrowser(ctx.userAgent), 20);
      }
      if (ctx.referer !== undefined) {
        bumpMap(entry.referrers, classifyReferrer(ctx.referer, ctx.siteHost ?? ''), 100);
      }
      all[day] = entry;
      this.totalsCache = prevLifetime + 1;
      this.dirty.visits = true;
      this.dirty.totals = true;
      const events = await this.loadEventsUnlocked().catch(() => undefined);
      if (events) {
        const dimensions = events.days[day] ?? emptyDayEvents();
        addDimension(dimensions, 'page_view', ctx.dimensionPath ?? path, ctx);
        events.days[day] = dimensions;
        this.dirty.events = true;
      }
      await this.scheduleFlush();
    });
  }

  private async loadEventsUnlocked(): Promise<EventsData> {
    if (this.eventsCache) return this.eventsCache;
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    const loaded = await this.read('analytics/events.json', EventsStore, { days: {}, recent: [] });
    this.eventsCache ??= loaded;
    return this.eventsCache;
  }

  async events(): Promise<EventsData> {
    return this.loadEventsUnlocked();
  }

  recordDiscovery(input: Omit<z.input<typeof discoveryRequestSchema>, 'at'>, timezone: string) {
    const now = new Date();
    const parsed = discoveryRequestSchema.safeParse({ ...input, at: now.toISOString() });
    if (!parsed.success) return Promise.resolve();
    const item = parsed.data;
    return this.write(async () => {
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(now);
      const store = await this.loadEventsUnlocked();
      if (item.path === '/rss.xml' || item.path === '/sitemap.xml') {
        const entry = store.days[day] ?? emptyDayEvents();
        const field = item.path === '/rss.xml' ? 'rssRequests' : 'sitemapRequests';
        entry[field] = (entry[field] ?? 0) + 1;
        store.days[day] = entry;
      }
      if (item.path === '/sitemap.xml' || item.crawler) {
        store.recentDiscovery = [...(store.recentDiscovery ?? []).slice(-199), item];
      }
      this.dirty.events = true;
      await this.scheduleFlush();
    });
  }

  trackEvent(input: TrackEventInput, timezone: string, ctx?: VisitContext) {
    return this.write(async () => {
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(Date.now());
      const store = await this.loadEventsUnlocked();
      const entry = store.days[day] ?? emptyDayEvents();
      const name: AnalyticsEventName = input.name;
      const at = new Date().toISOString();
      bumpMap(entry.counts, name, 30);
      if (ctx) addDimension(entry, name, input.path, ctx);
      if (name === 'search' && input.label) {
        bumpMap(entry.searchTerms, input.label.toLowerCase(), 100);
        const recent = store.recentSearches ?? store.recent
          .filter((event) => event.name === 'search' && event.label)
          .map(({ at, label }) => ({ at, label }));
        store.recentSearches = [...recent.slice(-99), { at, label: input.label }];
      } else if (name === 'outbound_click' && input.label) {
        bumpMap(entry.outboundHosts, input.label.toLowerCase().slice(0, 60), 100);
      } else if (name === 'read_complete') {
        bumpMap(entry.readPaths, input.path, 200);
      }
      store.days[day] = entry;
      store.recent = [
        ...store.recent.slice(-49),
        { at, name, path: input.path, label: input.label },
      ];
      this.dirty.events = true;
      await this.scheduleFlush();
    });
  }

  private async loadLikesUnlocked(): Promise<LikeMap> {
    if (this.likesCache) return this.likesCache;
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    this.likesCache = await this.read('analytics/likes.json', Likes, {});
    return this.likesCache;
  }

  async likes(): Promise<LikeMap> {
    const [base, votes] = await Promise.all([this.loadLikesUnlocked(), this.loadMomentVotes()]);
    const combined = { ...base };
    for (const [id, proofs] of Object.entries(votes)) combined[id] = (base[id] ?? 0) + proofs.length;
    return combined;
  }

  private async loadMomentVotes() {
    if (this.momentVotesCache) return this.momentVotesCache;
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    const loaded = await this.read('analytics/moment-likes.json', MomentVotes, {});
    this.momentVotesCache ??= loaded;
    return this.momentVotesCache;
  }

  async momentLikeStates(ids: string[], token?: string) {
    const [base, votes] = await Promise.all([this.loadLikesUnlocked(), this.loadMomentVotes()]);
    return new Map(ids.map((id) => {
      const proofs = votes[id] ?? [];
      return [id, { count: (base[id] ?? 0) + proofs.length, liked: Boolean(token && proofs.includes(momentLikeProof(token, id))) }];
    }));
  }

  setMomentLike(id: string, token: string, liked: boolean) {
    MomentId.parse(id);
    return this.write(async () => {
      const [base, votes] = await Promise.all([this.loadLikesUnlocked(), this.loadMomentVotes()]);
      const proofs = new Set(votes[id] ?? []);
      const proof = momentLikeProof(token, id);
      const changed = proofs.has(proof) !== liked;
      if (changed) {
        if (liked) proofs.add(proof);
        else proofs.delete(proof);
        const next = { ...votes };
        if (proofs.size) next[id] = [...proofs];
        else delete next[id];
        const dir = join(this.stateDir, 'analytics');
        await assertNotSymlink(dir);
        await mkdir(dir, { recursive: true });
        await this.save('analytics/moment-likes.json', next, 0o600);
        this.momentVotesCache = next;
      }
      return { count: (base[id] ?? 0) + proofs.size, liked, added: changed && liked };
    });
  }

  async commentLikes(target: string) {
    const id = commentTargetSchema.parse(target);
    await assertNotSymlink(join(this.stateDir, 'comment-likes'));
    return this.read(`comment-likes/${id}.json`, CommentLikes, {});
  }

  setCommentLike(target: string, id: string, browserToken: string, liked: boolean, asOwner = false) {
    commentIdSchema.parse(id);
    return this.write(async () => {
      const all = await this.commentLikes(target);
      const voters = new Set(all[id] ?? []);
      const browserProof = commentLikeProof(browserToken, id);
      const proof = asOwner ? COMMENT_OWNER_LIKE : browserProof;
      const result = () => ({ liked, count: voters.size, ownerLiked: voters.has(COMMENT_OWNER_LIKE) });
      if (voters.has(proof) === liked) return result();
      if (liked) {
        if (asOwner) voters.delete(browserProof);
        voters.add(proof);
      } else {
        voters.delete(proof);
      }
      if (voters.size > 0) all[id] = [...voters];
      else delete all[id];

      const dir = join(this.stateDir, 'comment-likes');
      await assertNotSymlink(this.stateDir);
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      await this.save(`comment-likes/${target}.json`, all, 0o600);
      return result();
    });
  }

  /** 读取从历史站点迁入的文章永久基准阅读量（不受 365 天日粒度滚动窗口裁剪影响）。 */
  async postBaseViews(): Promise<Record<string, number>> {
    if (!this.baseViewsCache) {
      await assertNotSymlink(join(this.stateDir, 'analytics'));
      this.baseViewsCache ??= await this.read('analytics/post-views.json', PostBaseViews, {});
    }
    const history = await this.loadHistory();
    if (!history.entries.length) return this.baseViewsCache;
    const combined = { ...this.baseViewsCache };
    for (const [id, count] of Object.entries(history.postBaseViews)) {
      combined[id] = (combined[id] ?? 0) + count;
    }
    return combined;
  }

  async like(postId: string): Promise<number> {
    if (!/^post_[0-9A-HJKMNP-TV-Z]{26}$/u.test(postId)) throw new Error('无效的文章 ID');
    let nextCount = 0;
    await this.write(async () => {
      const all = await this.loadLikesUnlocked();
      nextCount = (all[postId] ?? 0) + 1;
      all[postId] = nextCount;
      const dir = join(this.stateDir, 'analytics');
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      await this.save('analytics/likes.json', all);
    });
    return nextCount;
  }

  /** 同一 IP 通过进程内加盐哈希去重，不落盘原始 IP。 */
  likeOnce(id: string, ip: string): Promise<{ count: number; added: boolean }> {
    if (!LikeTarget.safeParse(id).success) return Promise.reject(new Error('无效的点赞目标 ID'));
    return this.write(async () => {
      const all = await this.loadLikesUnlocked();
      const current = all[id] ?? 0;
      const token = createHash('sha256')
        .update(`${this.uvSalt}\0like\0${id}\0${ip}`)
        .digest('hex')
        .slice(0, 20);
      let set = this.contentLikers.get(id);
      if (set?.has(token)) return { count: current, added: false };

      const count = current + 1;
      const next = { ...all, [id]: count };
      const dir = join(this.stateDir, 'analytics');
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      await this.save('analytics/likes.json', next);
      this.likesCache = next;

      if (!set) {
        if (this.contentLikers.size >= 2000) {
          const oldest = this.contentLikers.keys().next().value;
          if (oldest) this.contentLikers.delete(oldest);
        }
        set = new Set<string>();
        this.contentLikers.set(id, set);
      }
      if (set.size < 10_000) set.add(token);
      return { count, added: true };
    });
  }
}
