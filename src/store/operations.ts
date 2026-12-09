import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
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

const Event = z.enum(['startup', 'content-save', 'comment-moderation', 'settings-save', 'theme-change', 'login', 'reload-failed', 'request-failed', 'mail-failed']);
const Journal = z.array(z.object({ at: z.iso.datetime(), level: z.enum(['info', 'warn', 'error']), event: Event, status: z.number().int().optional() })).max(500);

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
const Likes = z.record(z.string().regex(/^post_[0-9A-HJKMNP-TV-Z]{26}$/u), z.number().int().nonnegative());

const DayEvents = z.object({
  counts: z.record(z.string(), z.number().int().nonnegative()).default({}),
  searchTerms: z.record(z.string(), z.number().int().nonnegative()).default({}),
  outboundHosts: z.record(z.string(), z.number().int().nonnegative()).default({}),
  readPaths: z.record(z.string(), z.number().int().nonnegative()).default({}),
});
const RecentEvent = z.object({
  at: z.iso.datetime(),
  name: z.enum(ANALYTICS_EVENTS),
  path: z.string().max(180),
  label: z.string().max(80).default(''),
});
const EventsStore = z.object({
  days: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), DayEvents).default({}),
  recent: z.array(RecentEvent).max(60).default([]),
});

type Log = z.infer<typeof Journal>[number];
export type Traffic = z.infer<typeof Visits>;
export type EventsData = z.infer<typeof EventsStore>;
type LikeMap = z.infer<typeof Likes>;

export interface VisitContext {
  ip?: string;
  userAgent?: string;
  referer?: string;
  siteHost?: string;
}

function bumpMap(map: Record<string, number>, key: string, maxKeys: number) {
  if (!key) return;
  if (Object.hasOwn(map, key) || Object.keys(map).length < maxKeys) {
    map[key] = (map[key] ?? 0) + 1;
  }
}

export class Operations {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly uvSalt = randomBytes(16).toString('hex');
  private readonly dailyVisitors = new Map<string, Set<string>>();
  private readonly postLikers = new Map<string, Set<string>>();
  private readonly flushIntervalMs: number;
  private visitsCache: Traffic | null = null;
  private totalsCache: number | null = null;
  private eventsCache: EventsData | null = null;
  private likesCache: LikeMap | null = null;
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

  private write(task: () => Promise<void>) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async save(file: string, data: unknown) {
    await assertNotSymlink(this.stateDir);
    await mkdir(this.stateDir, { recursive: true });
    await atomicWrite(join(this.stateDir, file), JSON.stringify(data));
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
      const retainedDays = Object.fromEntries(
        Object.entries(this.eventsCache.days).sort(([a], [b]) => a.localeCompare(b)).slice(-365),
      );
      this.eventsCache = { days: retainedDays, recent: this.eventsCache.recent.slice(-50) };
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

  logs() { return this.read('journal.json', Journal, []); }

  log(event: Log['event'], level: Log['level'] = 'info', status?: number) {
    return this.write(async () => {
      const records = await this.logs();
      const entry = { at: new Date().toISOString(), level, event, status };
      await this.save('journal.json', [...records.slice(-499), entry]);
    });
  }

  private async loadVisitsUnlocked(): Promise<Traffic> {
    if (this.visitsCache) return this.visitsCache;
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    this.visitsCache = await this.read('analytics/views.json', Visits, {});
    return this.visitsCache;
  }

  async visits(): Promise<Traffic> {
    return this.loadVisitsUnlocked();
  }

  private async loadTotalsUnlocked(views?: Traffic): Promise<number> {
    if (this.totalsCache === null) {
      await assertNotSymlink(this.stateDir);
      await assertNotSymlink(join(this.stateDir, 'analytics'));
      const stored = (await this.read('analytics/totals.json', Totals, { lifetimeVisits: 0 })).lifetimeVisits;
      const loadedViews = views ?? (await this.loadVisitsUnlocked());
      const windowSum = Object.values(loadedViews).reduce((sum, day) => sum + day.total, 0);
      this.totalsCache = Math.max(stored, windowSum);
    }
    return this.totalsCache;
  }

  async lifetimeVisits(cachedViews?: Traffic): Promise<number> {
    return this.loadTotalsUnlocked(cachedViews);
  }

  visit(path: string, timezone: string, ctx: VisitContext = {}) {
    return this.write(async () => {
      if (!/^\/[a-zA-Z0-9/_.%-]{0,160}$/u.test(path)) return;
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
      await this.scheduleFlush();
    });
  }

  private async loadEventsUnlocked(): Promise<EventsData> {
    if (this.eventsCache) return this.eventsCache;
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    this.eventsCache = await this.read('analytics/events.json', EventsStore, { days: {}, recent: [] });
    return this.eventsCache;
  }

  async events(): Promise<EventsData> {
    return this.loadEventsUnlocked();
  }

  trackEvent(input: TrackEventInput, timezone: string) {
    return this.write(async () => {
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(Date.now());
      const store = await this.loadEventsUnlocked();
      const entry = store.days[day] ?? { counts: {}, searchTerms: {}, outboundHosts: {}, readPaths: {} };
      const name: AnalyticsEventName = input.name;
      bumpMap(entry.counts, name, 30);
      if (name === 'search' && input.label) {
        bumpMap(entry.searchTerms, input.label.toLowerCase().slice(0, 40), 100);
      } else if (name === 'outbound_click' && input.label) {
        bumpMap(entry.outboundHosts, input.label.toLowerCase().slice(0, 60), 100);
      } else if (name === 'read_complete') {
        bumpMap(entry.readPaths, input.path, 200);
      }
      store.days[day] = entry;
      store.recent = [
        ...store.recent.slice(-49),
        { at: new Date().toISOString(), name, path: input.path, label: input.label },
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
    return this.loadLikesUnlocked();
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

  /** 同一 IP（内存加盐哈希去重，不落盘原始 IP）对同一篇文章仅计一次 +1，防止轮换 UA 刷赞。 */
  async likeOnce(postId: string, ip: string): Promise<{ count: number; added: boolean }> {
    if (!/^post_[0-9A-HJKMNP-TV-Z]{26}$/u.test(postId)) throw new Error('无效的文章 ID');
    let count = 0;
    let added = false;
    await this.write(async () => {
      const all = await this.loadLikesUnlocked();
      const current = all[postId] ?? 0;
      const token = createHash('sha256')
        .update(`${this.uvSalt}\0like\0${postId}\0${ip}`)
        .digest('hex')
        .slice(0, 20);
      let set = this.postLikers.get(postId);
      if (!set) {
        if (this.postLikers.size >= 2000) {
          const oldest = this.postLikers.keys().next().value;
          if (oldest) this.postLikers.delete(oldest);
        }
        set = new Set<string>();
        this.postLikers.set(postId, set);
      }
      if (set.has(token)) {
        count = current;
        added = false;
        return;
      }
      if (set.size < 10_000) set.add(token);
      count = current + 1;
      added = true;
      all[postId] = count;
      const dir = join(this.stateDir, 'analytics');
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      await this.save('analytics/likes.json', all);
    });
    return { count, added };
  }
}
