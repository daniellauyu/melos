import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  accessLogDayFormat, accessLogRow, redactAccessLog, shiftAccessLogDay, type AccessLogFilters, type AccessLogRow,
} from '../schema/access-logs';
import { assertNotSymlink, atomicWrite, removeFile } from './fs';

const dailyLimit = 5000;
const dayMs = 86_400_000;
const dayFile = /^(\d{4}-\d{2}-\d{2})\.json$/u;
const rowsSchema = z.array(accessLogRow).max(dailyLimit);
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

interface AdminLogOptions {
  timeZone?: string;
  ipView?: { timeZone?: string; ip?: string; countedOnly?: boolean };
  source?: string;
}

export class AccessLogs {
  private readonly dir: string;
  private pending: AccessLogRow[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly stateDir: string, private readonly retentionDays: () => number, private readonly now = Date.now) {
    this.dir = join(stateDir, 'access-logs');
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

  private async dateFiles() {
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(this.dir);
    try {
      return (await readdir(this.dir)).filter(name => dayFile.test(name)).sort().reverse();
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
      for (const name of await this.dateFiles()) {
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
    if (this.pending.length === dailyLimit) this.pending.shift();
    this.pending.push(row.data);
    this.schedule();
  }

  private schedule() {
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush().catch(() => { if (this.pending.length) this.schedule(); });
      }, 2000);
      this.timer.unref();
    }
  }

  flush() {
    return this.serial(async () => {
      if (!this.pending.length) return;
      await assertNotSymlink(this.stateDir);
      await assertNotSymlink(this.dir);
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const batches = Map.groupBy(this.pending, row => row.at.slice(0, 10));
      this.pending = [];
      try {
        for (const [day, additions] of batches) {
          const name = day + '.json';
          if (day >= this.earliestDay()) {
            const rows = await this.readDay(name);
            await atomicWrite(join(this.dir, name), JSON.stringify([...rows, ...additions].slice(-dailyLimit)), 0o600);
          }
          batches.delete(day);
        }
      } catch (error) {
        this.pending = [...batches.values()].flat().concat(this.pending).slice(-dailyLimit);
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
