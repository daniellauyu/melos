import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  accessLogDayFormat, accessLogRow, redactAccessLog, shiftAccessLogDay, type AccessLogFilters, type AccessLogRow,
} from '../schema/access-logs';
import { WindowLimiter } from '../utils/security';
import { normalizeIp } from '../services/traffic-policy';
import { assertNotSymlink, atomicWrite, removeFile } from './fs';

export const ACCESS_LOG_DAILY_LIMIT = 20_000;
const dayMs = 86_400_000;
const dayFile = /^(\d{4}-\d{2}-\d{2})\.json$/u;
const rowsSchema = z.array(accessLogRow).max(ACCESS_LOG_DAILY_LIMIT);
const policyFile = /^(\d{4}-\d{2}-\d{2})\.traffic\.json$/u;
const policyBucket = z.object({
  at: z.iso.datetime(),
  action: z.enum(['observe', 'limit', 'block']),
  rule: z.string().max(130),
  total: z.int().positive(),
});
type PolicyBucket = z.infer<typeof policyBucket>;
const bucketKey = (bucket: PolicyBucket) => JSON.stringify([bucket.at, bucket.action, bucket.rule]);
function addBucket(buckets: Map<string, PolicyBucket>, bucket: PolicyBucket) {
  const key = bucketKey(bucket);
  const previous = buckets.get(key);
  if (previous) previous.total += bucket.total;
  else buckets.set(key, { ...bucket });
}
function countPolicy(row: AccessLogRow): PolicyBucket | undefined {
  return row.policy && { at: row.at.slice(0, 16) + ':00Z', action: row.policy, rule: row.policyRule ?? '', total: 1 };
}
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * Trim daily access logs to the retention cap, dropping redundant block/limit policy
 * records first so normal visitor/page logs are preserved under crawler bursts.
 */
export function trimDailyRows(rows: AccessLogRow[], limit = ACCESS_LOG_DAILY_LIMIT): AccessLogRow[] {
  if (rows.length <= limit) return rows;
  let toDrop = rows.length - limit;
  const drop = new Uint8Array(rows.length);
  for (let i = 0; i < rows.length && toDrop > 0; i++) {
    const policy = rows[i]!.policy;
    if (policy === 'block' || policy === 'limit') {
      drop[i] = 1;
      toDrop--;
    }
  }
  for (let i = 0; i < rows.length && toDrop > 0; i++) {
    if (!drop[i]) {
      drop[i] = 1;
      toDrop--;
    }
  }
  return rows.filter((_, i) => !drop[i]);
}

interface AdminLogOptions {
  timeZone?: string;
  ipView?: { timeZone?: string; ip?: string; countedOnly?: boolean };
  source?: string;
}

export class AccessLogs {
  private readonly dir: string;
  private pending: AccessLogRow[] = [];
  private pendingPolicy = new Map<string, PolicyBucket>();
  private readonly observedDetails: WindowLimiter;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly stateDir: string, private readonly retentionDays: () => number, private readonly now = Date.now) {
    this.dir = join(stateDir, 'access-logs');
    this.observedDetails = new WindowLimiter(1, 60_000, now);
  }

  start() {
    const expire = () => { void this.prune().catch(() => undefined); };
    expire();
    setInterval(expire, 60 * 60 * 1000).unref();
  }

  private serial<T>(work: () => Promise<T>) {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async dateFiles(pattern = dayFile) {
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(this.dir);
    try {
      return (await readdir(this.dir)).filter(name => pattern.test(name)).sort().reverse();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private earliestDay() {
    return utcDay(this.now() - dayMs * (this.retentionDays() - 1));
  }

  prune() {
    return this.serial(async () => {
      const earliest = this.earliestDay();
      for (const name of [...await this.dateFiles(), ...await this.dateFiles(policyFile)]) {
        if (name.slice(0, 10) < earliest) await removeFile(join(this.dir, name));
      }
    });
  }

  private async readDay(name: string) {
    const target = join(this.dir, name);
    await assertNotSymlink(this.dir);
    await assertNotSymlink(target);
    try {
      return rowsSchema.parse(JSON.parse(await readFile(target, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      console.error(`[access-logs] Ignoring corrupted log file: ${name}`);
      return [];
    }
  }

  record(input: Omit<AccessLogRow, 'at'>) {
    const row = accessLogRow.safeParse({ ...input, at: new Date(this.now()).toISOString() });
    if (!row.success) return;
    const bucket = countPolicy(row.data);
    if (bucket) {
      addBucket(this.pendingPolicy, bucket);
      if (bucket.action === 'observe' && !this.observedDetails.take(JSON.stringify([bucket.rule, row.data.ip]))) {
        this.schedule();
        return;
      }
    }
    this.pending.push(row.data);
    if (this.pending.length > ACCESS_LOG_DAILY_LIMIT) this.pending = trimDailyRows(this.pending);
    this.schedule();
  }

  private schedule() {
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush().catch(() => { if (this.pending.length || this.pendingPolicy.size) this.schedule(); });
      }, 2000);
      this.timer.unref();
    }
  }

  flush() {
    return this.serial(async () => {
      if (!this.pending.length && !this.pendingPolicy.size) return;
      await assertNotSymlink(this.stateDir);
      await assertNotSymlink(this.dir);
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const batches = Map.groupBy(this.pending, row => row.at.slice(0, 10));
      const countBatches = Map.groupBy(this.pendingPolicy.values(), bucket => bucket.at.slice(0, 10));
      this.pending = [];
      this.pendingPolicy = new Map();
      try {
        for (const [day, additions] of countBatches) {
          if (day >= this.earliestDay()) {
            const buckets = new Map<string, PolicyBucket>();
            for (const bucket of await this.readPolicyDay(day)) addBucket(buckets, bucket);
            for (const bucket of additions) addBucket(buckets, bucket);
            await atomicWrite(join(this.dir, day + '.traffic.json'), JSON.stringify([...buckets.values()]), 0o600);
          }
          countBatches.delete(day);
        }
        for (const [day, additions] of batches) {
          const name = day + '.json';
          if (day >= this.earliestDay()) {
            const rows = await this.readDay(name);
            await atomicWrite(join(this.dir, name), JSON.stringify(trimDailyRows([...rows, ...additions])), 0o600);
          }
          batches.delete(day);
        }
      } catch (error) {
        for (const additions of countBatches.values()) {
          for (const bucket of additions) addBucket(this.pendingPolicy, bucket);
        }
        this.pending = trimDailyRows([...batches.values()].flat().concat(this.pending));
        this.schedule();
        throw error;
      }
    });
  }

  private async *matching(filters: AccessLogFilters, options?: AdminLogOptions): AsyncGenerator<AccessLogRow> {
    await this.flush();
    const earliest = this.earliestDay();
    const ipView = options?.ipView;
    const timeZone = options?.timeZone ?? ipView?.timeZone;
    const localDay = timeZone && (filters.from || filters.to) ? accessLogDayFormat(timeZone) : undefined;
    const from = localDay && filters.from ? shiftAccessLogDay(filters.from, -1) : filters.from;
    const to = localDay && filters.to ? shiftAccessLogDay(filters.to, 1) : filters.to;
    for (const name of await this.dateFiles()) {
      const date = name.slice(0, 10);
      if (date < earliest || (from && date < from) || (to && date > to)) continue;
      for (const row of (await this.readDay(name)).reverse()) {
        if (ipView && (!row.ip || (ipView.ip && row.ip !== ipView.ip) ||
          (ipView.countedOnly && (row.kind !== 'visitor' || row.countedIp === false)))) continue;
        if (options?.source) {
          const host = row.referer && URL.parse(row.referer)?.hostname.toLowerCase();
          if (!host || (host !== options.source && !host.endsWith('.' + options.source))) continue;
        }
        if (localDay) {
          const day = localDay.format(new Date(row.at));
          if ((filters.from && day < filters.from) || (filters.to && day > filters.to)) continue;
        }
        if (filters.kind && row.kind !== filters.kind) continue;
        if (filters.policy && row.policy !== filters.policy) continue;
        if (filters.policyRule && row.policyRule !== filters.policyRule) continue;
        if (filters.ip && (!row.ip || normalizeIp(row.ip) !== normalizeIp(filters.ip))) continue;
        if (filters.path && !row.path.startsWith(filters.path)) continue;
        if (filters.status && row.status !== filters.status) continue;
        if (filters.minMs !== undefined && row.durationMs < filters.minMs) continue;
        yield row;
      }
    }
  }

  async visitorIpCounts({ from, to }: { from: string; to: string }, timeZone: string) {
    const addresses = new Set<string>();
    const today = new Set<string>();
    const dayFormat = accessLogDayFormat(timeZone);
    const rows = this.matching({ from, to, page: 1, limit: 1 }, { ipView: { timeZone, countedOnly: true } });
    for await (const row of rows) {
      if (!row.ip) continue;
      addresses.add(row.ip);
      if (dayFormat.format(new Date(row.at)) === to) today.add(row.ip);
    }
    return { today: today.size, range: addresses.size };
  }

  private async readPolicyDay(day: string) {
    const target = join(this.dir, day + '.traffic.json');
    await assertNotSymlink(this.dir);
    await assertNotSymlink(target);
    try {
      return z.array(policyBucket).parse(JSON.parse(await readFile(target, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return (await this.readDay(day + '.json')).flatMap(row => {
        const bucket = countPolicy(row);
        return bucket ? [bucket] : [];
      });
    }
  }

  async policyCounts(filters: AccessLogFilters, timeZone: string) {
    await this.flush();
    const counts = { observe: 0, limit: 0, block: 0 };
    const rules = new Set<string>();
    const byRule: Record<string, { observe: number; limit: number; block: number; total: number }> = {};
    const formatDay = accessLogDayFormat(timeZone);
    const earliest = this.earliestDay();
    const from = filters.from && shiftAccessLogDay(filters.from, -1);
    const to = filters.to && shiftAccessLogDay(filters.to, 1);
    const days = new Set([...await this.dateFiles(policyFile), ...await this.dateFiles()].map(name => name.slice(0, 10)));
    for (const day of days) {
      if (day < earliest || (from && day < from) || (to && day > to)) continue;
      for (const bucket of await this.readPolicyDay(day)) {
        const localDay = formatDay.format(new Date(bucket.at));
        if ((filters.from && localDay < filters.from) || (filters.to && localDay > filters.to)) continue;
        if (bucket.rule) rules.add(bucket.rule);
        if (filters.policy && bucket.action !== filters.policy) continue;
        if (!filters.policyRule || filters.policyRule === bucket.rule) {
          counts[bucket.action] += bucket.total;
          const ruleKey = bucket.rule || 'unknown';
          const entry = byRule[ruleKey] ?? (byRule[ruleKey] = { observe: 0, limit: 0, block: 0, total: 0 });
          entry[bucket.action] += bucket.total;
          entry.total += bucket.total;
        }
      }
    }
    return { counts, rules: [...rules].sort(), byRule };
  }

  async query(filters: AccessLogFilters, adminOptions?: AdminLogOptions) {
    const { page, limit } = filters;
    const offset = (page - 1) * limit;
    const items: AccessLogRow[] = [];
    let total = 0;
    for await (const row of this.matching(filters, adminOptions)) {
      if (total >= offset && items.length < limit) items.push(adminOptions ? row : redactAccessLog(row));
      total++;
    }
    return { items, total, page, limit };
  }

  export(filters: AccessLogFilters, adminOptions?: AdminLogOptions) {
    const iterator = this.matching(filters, adminOptions);
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(JSON.stringify(redactAccessLog(value)) + '\n'));
      },
      async cancel() {
        await iterator.return(undefined);
      },
    });
  }
}
