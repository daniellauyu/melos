import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { formatGeoLabel, lookupGeo } from '../utils/geoip';
import { cleanReferrerHost, parseTelemetryClient, type TelemetryDevice } from '../utils/telemetry-ua';

export type TelemetryKind = 'visit' | 'login';
export type TelemetryVia = 'visitor' | 'login-ok' | 'login-fail';

export interface TelemetryPageVisit {
  id?: string;
  at?: string;
  leftAt?: string;
  exitInferred?: boolean;
  path: string;
  from?: string;
  ref?: string;
  reload?: boolean;
  dwellMs?: number;
  scrollDepth?: number;
  userAgent?: string;
}

export interface TelemetryRecord {
  kind: TelemetryKind;
  at: string;
  sid?: string;
  vid?: string;
  via: TelemetryVia;
  actor?: string;
  ip?: string;
  geo?: string;
  cc?: string;
  device?: TelemetryDevice;
  browser?: string;
  userAgent?: string;
  ref?: string;
  entry?: string;
  dwellMs?: number;
  pageCount?: number;
  pages?: Record<string, number>;
  navigation?: TelemetryPageVisit[];
  gpc?: boolean;
  reason?: string;
}

export interface BeatInput {
  sid: string;
  vid?: string;
  path: string;
  dwellMs?: number;
  scrollDepth?: number;
  end?: boolean;
  ip: string;
  userAgent: string;
  referrer?: string;
  navigation?: boolean;
  pageViewId?: string;
  from?: string;
  reload?: boolean;
  siteHost?: string;
  gpc?: boolean;
  nowMs?: number;
}

export interface LoginEventInput {
  ok: boolean;
  actor: string;
  ip: string;
  userAgent: string;
  reason?: string;
  nowMs?: number;
}

export const SESSION_IDLE_MS = 30 * 60_000;
export const CHECKPOINT_MS = 60_000;
export const MAX_BEAT_MS = 60_000;
export const BEAT_SLACK_MS = 5_000;
export const MAX_SESSION_MS = 4 * 3600_000;
export const MAX_PAGES = 200;
export const MAX_PAGE_LEN = 300;
const MAX_USER_AGENT_LEN = 8192;
export const MAX_LIVE_SESSIONS = 50_000;
export const NEW_PER_HOUR_VISITOR = 30;
export const NEW_PER_HOUR_IP = 3_000;
export const KEEP_DAYS = 180;

interface LiveSession {
  key: string;
  day: string;
  record: TelemetryRecord;
  lastBeatMs: number;
  lastFlushMs: number;
  dirty: boolean;
}

interface HourBucket {
  hourKey: number;
  count: number;
}

export function cleanTelemetryPath(raw: string): string {
  let clean = (raw || '/').trim();
  const q = clean.indexOf('?');
  if (q >= 0) clean = clean.slice(0, q);
  const h = clean.indexOf('#');
  if (h >= 0) clean = clean.slice(0, h);
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // 保留原始文本
  }
  clean = clean.replace(/[\u0000-\u001f\u007f]/gu, '').trim();
  if (!clean.startsWith('/')) clean = '/' + clean;
  // 按 Unicode 码点安全截断，避免拆断代理对
  const chars = [...clean];
  return chars.length > MAX_PAGE_LEN ? chars.slice(0, MAX_PAGE_LEN).join('') : clean;
}

function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function stableAnonId(salt: string, vid: string): string {
  return createHash('sha256').update(`melos-vid-v1:${salt}:${vid}`).digest('hex').slice(0, 16);
}

/**
 * 会话级埋点聚合与 JSONL 快照存储：
 * - 首次创建会话立即落盘（防崩溃丢打开记录），进行中每分钟 checkpoint 追加累计快照；
 * - 读时按 sid 去重仅保留最新快照，低写放大且无整文件重写；
 * - 严格防刷：单跳封顶 60s、单会话封顶 4h、活跃会话上限 50,000、小时新会话限流；
 * - GPC=1 时先离线查地区再清空 IP 与匿名 vid。
 */
export class TelemetryStore {
  private readonly dir: string;
  private readonly salt: string;
  private readonly live = new Map<string, LiveSession>();
  private readonly visitorHour = new Map<string, HourBucket>();
  private readonly ipHour = new Map<string, HourBucket>();
  private readonly dayCache = new Map<string, { mtimeMs: number; size: number; rows: TelemetryRecord[] }>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(stateDir: string, options?: { startTimers?: boolean; salt?: string }) {
    this.dir = join(stateDir, 'analytics', 'sessions');
    this.salt = options?.salt ?? stateDir;
    if (options?.startTimers !== false && !process.env.VITEST) {
      this.sweepTimer = setInterval(() => this.sweep(), CHECKPOINT_MS);
      this.sweepTimer.unref?.();
      this.pruneTimer = setInterval(() => this.prune(), 6 * 3600_000);
      this.pruneTimer.unref?.();
    }
  }

  private ensureDir(): void {
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    }
  }

  private filePath(day: string): string {
    return join(this.dir, `${day}.jsonl`);
  }

  private appendRecord(day: string, record: TelemetryRecord): void {
    this.ensureDir();
    const file = this.filePath(day);
    const created = !existsSync(file);
    appendFileSync(file, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 });
    if (created) {
      try { chmodSync(file, 0o600); } catch {}
    }
    this.dayCache.delete(day);
  }

  private allowNewSession(visitorKey: string, ipKey: string, nowMs: number): boolean {
    const hourKey = Math.floor(nowMs / 3600_000);
    const vBucket = this.visitorHour.get(visitorKey);
    if (vBucket && vBucket.hourKey === hourKey) {
      if (vBucket.count >= NEW_PER_HOUR_VISITOR) return false;
      vBucket.count += 1;
    } else {
      this.visitorHour.set(visitorKey, { hourKey, count: 1 });
    }
    const iBucket = this.ipHour.get(ipKey);
    if (iBucket && iBucket.hourKey === hourKey) {
      if (iBucket.count >= NEW_PER_HOUR_IP) return false;
      iBucket.count += 1;
    } else {
      this.ipHour.set(ipKey, { hourKey, count: 1 });
    }
    return true;
  }

  /** 接收一次心跳，返回是否被记录（限流/上限溢出时静默忽略并返回 false）。 */
  recordBeat(input: BeatInput): boolean {
    const nowMs = input.nowMs ?? Date.now();
    const gpc = Boolean(input.gpc);
    const page = cleanTelemetryPath(input.path);
    const userAgent = input.userAgent.slice(0, MAX_USER_AGENT_LEN) || undefined;
    const at = new Date(nowMs).toISOString();
    const ref = cleanReferrerHost(input.referrer, input.siteHost) || undefined;
    const reportedDepth = input.scrollDepth;
    const scrollDepth = reportedDepth !== undefined && Number.isInteger(reportedDepth) && reportedDepth >= 0 && reportedDepth <= 100
      ? reportedDepth : undefined;
    const step: TelemetryPageVisit = {
      id: input.pageViewId,
      at,
      path: page,
      from: input.from,
      ref,
      ...(input.reload && { reload: true }),
      dwellMs: 0,
      ...(scrollDepth !== undefined && { scrollDepth }),
    };
    const client = parseTelemetryClient(input.userAgent);
    const anonId = !gpc && input.vid ? stableAnonId(this.salt, input.vid) : '';
    const ipKey = createHash('sha256').update(`ip:${this.salt}:${input.ip}`).digest('hex').slice(0, 16);
    const visitorKey = anonId || ipKey;
    const sessionKey = `${input.sid}:${visitorKey}`;

    const existing = this.live.get(sessionKey);
    if (existing && nowMs - existing.lastBeatMs <= SESSION_IDLE_MS) {
      const elapsed = Math.max(0, nowMs - existing.lastBeatMs);
      const rawDelta = Math.max(0, Math.round(input.dwellMs ?? 0));
      const cappedDelta = Math.min(rawDelta, Math.min(elapsed + BEAT_SLACK_MS, MAX_BEAT_MS));
      const prevDwell = existing.record.dwellMs ?? 0;
      const added = Math.max(0, Math.min(cappedDelta, MAX_SESSION_MS - prevDwell));
      existing.record.dwellMs = prevDwell + added;

      const pages = existing.record.pages ?? {};
      const newPage = !Object.hasOwn(pages, page);
      const trackPage = !newPage || Object.keys(pages).length < MAX_PAGES;
      if (trackPage) {
        pages[page] = (pages[page] ?? 0) + added;
      }
      const navigation = existing.record.navigation ??= [];
      let visit = input.pageViewId
        ? navigation.find(item => item.id === input.pageViewId)
        : (input.navigation ?? newPage) ? undefined : navigation.findLast(item => item.path === page);
      const newStep = !visit && navigation.length < MAX_PAGES;
      let deeperScroll = false;
      if (newStep) {
        const previous = navigation.at(-1);
        if (input.navigation && previous && !previous.leftAt) {
          previous.leftAt = at;
          previous.exitInferred = true;
        }
        if (userAgent !== existing.record.userAgent) step.userAgent = userAgent;
        navigation.push(step);
        visit = step;
      }
      if (visit) {
        visit.dwellMs = (visit.dwellMs ?? 0) + added;
        if (scrollDepth !== undefined && scrollDepth > (visit.scrollDepth ?? -1)) {
          visit.scrollDepth = scrollDepth;
          deeperScroll = true;
        }
        if (input.end) {
          visit.leftAt = at;
          delete visit.exitInferred;
        }
        if (input.navigation) {
          visit.from ??= input.from;
          visit.ref ??= ref;
          if (input.reload) visit.reload = true;
        }
      }
      existing.record.pages = pages;
      existing.record.pageCount = Object.keys(pages).length;
      existing.lastBeatMs = nowMs;
      existing.dirty = true;

      if (input.end || input.navigation || newStep || deeperScroll || (newPage && trackPage) || nowMs - existing.lastFlushMs >= CHECKPOINT_MS) {
        this.appendRecord(existing.day, existing.record);
        existing.dirty = false;
        existing.lastFlushMs = nowMs;
      }
      return true;
    }

    // 旧会话已超时，先结单落盘
    if (existing) {
      if (existing.dirty) this.appendRecord(existing.day, existing.record);
      this.live.delete(sessionKey);
    }

    if (this.live.size >= MAX_LIVE_SESSIONS) return false;
    if (!this.allowNewSession(visitorKey, ipKey, nowMs)) return false;

    // GPC=1 时：先离线查地区，再清空原始 IP 与匿名 vid
    const geoObj = lookupGeo(input.ip);
    const geo = formatGeoLabel(geoObj) || undefined;
    const cc = geoObj?.cc || undefined;
    const storedIp = gpc ? undefined : (input.ip || undefined);
    const initialDwell = Math.min(Math.max(0, Math.round(input.dwellMs ?? 0)), MAX_BEAT_MS, MAX_SESSION_MS);
    const day = localDateKey(nowMs);

    const record: TelemetryRecord = {
      kind: 'visit',
      at,
      sid: input.sid,
      ...(anonId && { vid: anonId }),
      via: 'visitor',
      ...(storedIp && { ip: storedIp }),
      ...(geo && { geo }),
      ...(cc && { cc }),
      device: client.device,
      browser: client.browser,
      userAgent,
      ...(ref && { ref }),
      entry: page,
      dwellMs: initialDwell,
      pageCount: 1,
      pages: { [page]: initialDwell },
      navigation: [{ ...step, dwellMs: initialDwell, ...(input.end && { leftAt: at }) }],
      ...(gpc && { gpc: true }),
    };

    // 首次创建立刻落盘（崩溃不丢「打开过」）
    this.appendRecord(day, record);

    // 页面离开时立即保存快照。同一标签页的下一页仍可接续此会话，直至空闲超时。
    this.live.set(sessionKey, {
      key: sessionKey,
      day,
      record,
      lastBeatMs: nowMs,
      lastFlushMs: nowMs,
      dirty: false,
    });
    return true;
  }

  /** 记录一次后台登录成功或失败明细（用于登录报表与失败 IP 反查）。 */
  recordLogin(input: LoginEventInput): void {
    const nowMs = input.nowMs ?? Date.now();
    const day = localDateKey(nowMs);
    const geoObj = lookupGeo(input.ip);
    const geo = formatGeoLabel(geoObj) || undefined;
    const cc = geoObj?.cc || undefined;
    const client = parseTelemetryClient(input.userAgent);
    const record: TelemetryRecord = {
      kind: 'login',
      at: new Date(nowMs).toISOString(),
      via: input.ok ? 'login-ok' : 'login-fail',
      actor: (input.actor || '').trim().slice(0, 80) || 'unknown',
      ...(input.ip && { ip: input.ip }),
      ...(geo && { geo }),
      ...(cc && { cc }),
      device: client.device,
      browser: client.browser,
      userAgent: input.userAgent.slice(0, MAX_USER_AGENT_LEN) || undefined,
      ...(input.reason && { reason: input.reason.slice(0, 60) }),
    };
    try {
      this.appendRecord(day, record);
    } catch {
      console.warn('[telemetry] Unable to persist a login event.');
    }
  }

  /** 定时清理超时会话、刷写 dirty 快照、清理过期小时限流桶。 */
  sweep(nowMs: number = Date.now()): void {
    for (const [key, sess] of this.live) {
      const idle = nowMs - sess.lastBeatMs > SESSION_IDLE_MS;
      if (idle) {
        if (sess.dirty) this.appendRecord(sess.day, sess.record);
        this.live.delete(key);
      } else if (sess.dirty && nowMs - sess.lastFlushMs >= CHECKPOINT_MS) {
        this.appendRecord(sess.day, sess.record);
        sess.dirty = false;
        sess.lastFlushMs = nowMs;
      }
    }
    const currentHour = Math.floor(nowMs / 3600_000);
    for (const [k, b] of this.visitorHour) {
      if (b.hourKey < currentHour) this.visitorHour.delete(k);
    }
    for (const [k, b] of this.ipHour) {
      if (b.hourKey < currentHour) this.ipHour.delete(k);
    }
  }

  /** 优雅退出时刷写所有未落盘的活跃会话快照。 */
  async flush(): Promise<void> {
    if (this.sweepTimer) { clearInterval(this.sweepTimer); this.sweepTimer = null; }
    if (this.pruneTimer) { clearInterval(this.pruneTimer); this.pruneTimer = null; }
    for (const sess of this.live.values()) {
      if (sess.dirty) {
        this.appendRecord(sess.day, sess.record);
        sess.dirty = false;
      }
    }
  }

  /** 清理超过保留天数（默认 180 天）的明细文件。 */
  prune(keepDays: number = KEEP_DAYS, nowMs: number = Date.now()): number {
    if (!existsSync(this.dir)) return 0;
    const cutoff = localDateKey(nowMs - keepDays * 86_400_000);
    let removed = 0;
    for (const name of readdirSync(this.dir)) {
      const match = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!match || match[1]! >= cutoff) continue;
      try {
        unlinkSync(join(this.dir, name));
        this.dayCache.delete(match[1]!);
        removed += 1;
      } catch {}
    }
    return removed;
  }

  /** 读取单天明细并按 sid 去重（仅保留最新累计快照）。 */
  readDay(day: string): TelemetryRecord[] {
    const file = this.filePath(day);
    if (!existsSync(file)) return [];
    let raw: string;
    try {
      raw = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    const visitsByKey = new Map<string, TelemetryRecord>();
    const logins: TelemetryRecord[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const rec = JSON.parse(trimmed) as TelemetryRecord;
        if (!rec || (rec.kind !== 'visit' && rec.kind !== 'login') || typeof rec.at !== 'string') continue;
        if (rec.kind === 'visit' && rec.sid) {
          visitsByKey.set(`${rec.sid}:${rec.at}`, rec);
        } else {
          logins.push(rec);
        }
      } catch {
        // 坏行安全跳过
      }
    }
    return [...visitsByKey.values(), ...logins];
  }

  /** 读取 [fromMs, toMs] 时间范围内的所有去重明细，按时间倒序返回。 */
  readRange(fromMs: number, toMs: number): TelemetryRecord[] {
    if (!existsSync(this.dir)) return [];
    // 扩读前后各 1 天以兼容不同时区切天
    const startKey = localDateKey(fromMs - 86_400_000);
    const endKey = localDateKey(toMs + 86_400_000);
    const rows: TelemetryRecord[] = [];
    for (const name of readdirSync(this.dir).sort()) {
      const match = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!match) continue;
      const day = match[1]!;
      if (day < startKey || day > endKey) continue;
      for (const rec of this.readDay(day)) {
        const ts = Date.parse(rec.at);
        if (Number.isFinite(ts) && ts >= fromMs && ts <= toMs) {
          rows.push(rec);
        }
      }
    }
    // 合并内存中尚未 checkpoint 的最新活跃会话
    const byKey = new Map<string, TelemetryRecord>();
    const out: TelemetryRecord[] = [];
    for (const rec of rows) {
      if (rec.kind === 'visit' && rec.sid) byKey.set(`${rec.sid}:${rec.at}`, rec);
      else out.push(rec);
    }
    for (const sess of this.live.values()) {
      const ts = Date.parse(sess.record.at);
      if (Number.isFinite(ts) && ts >= fromMs && ts <= toMs && sess.record.sid) {
        byKey.set(`${sess.record.sid}:${sess.record.at}`, { ...sess.record });
      }
    }
    out.push(...byKey.values());
    return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  liveCount(): number {
    return this.live.size;
  }
}

/**
 * Compute UTC epoch ms for midnight (00:00:00) of the current local day in `timeZone`.
 */
export function startOfDayInTimeZone(nowMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(nowMs));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value ?? '0');
  const hour = get('hour') % 24;
  const localAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  const nowSec = Math.floor(nowMs / 1000) * 1000;
  const offsetMs = localAsUtc - nowSec;
  const midnightLocalAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), 0, 0, 0);
  return midnightLocalAsUtc - offsetMs;
}

export type TelemetryRangeKey = 'today' | '1' | '7' | '30' | '90' | '180';

/**
 * Resolve telemetry events query range; defaults to the current site-timezone day ('today').
 */
export function resolveTelemetryRange(
  rawRange: string | null | undefined,
  nowMs: number,
  timeZone: string,
): { key: TelemetryRangeKey; fromMs: number; label: string; exportSuffix: string } {
  const trimmed = (rawRange ?? '').trim();
  if (trimmed === '1' || trimmed === '7' || trimmed === '30' || trimmed === '90' || trimmed === '180') {
    const days = Number(trimmed);
    return {
      key: trimmed,
      fromMs: nowMs - days * 86_400_000,
      label: days === 1 ? '近 24 小时' : `近 ${days} 天`,
      exportSuffix: `${days}d`,
    };
  }
  return {
    key: 'today',
    fromMs: startOfDayInTimeZone(nowMs, timeZone),
    label: '今天',
    exportSuffix: 'today',
  };
}
