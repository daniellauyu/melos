import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { accessLogRow, type AccessLogFilters, type AccessLogRow } from '../schema/access-logs';
import { assertNotSymlink, atomicWrite, removeFile } from './fs';

const dailyLimit = 5000;
const dayMs = 86_400_000;
const dayFile = /^(\d{4}-\d{2}-\d{2})\.json$/u;
const rowsSchema = z.array(accessLogRow).max(dailyLimit);
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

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

  async *matching(filters: AccessLogFilters): AsyncGenerator<AccessLogRow> {
    await this.flush();
    const earliest = this.earliestDay();
    for (const name of await this.dateFiles()) {
      const date = name.slice(0, 10);
      if (date < earliest || (filters.from && date < filters.from) || (filters.to && date > filters.to)) continue;
      for (const row of (await this.readDay(name)).reverse()) {
        if (filters.kind && row.kind !== filters.kind) continue;
        if (filters.policy && row.policy !== filters.policy) continue;
        if (filters.path && !row.path.startsWith(filters.path)) continue;
        if (filters.status && row.status !== filters.status) continue;
        if (filters.minMs !== undefined && row.durationMs < filters.minMs) continue;
        yield row;
      }
    }
  }

  async query(filters: AccessLogFilters) {
    const { page, limit } = filters;
    const offset = (page - 1) * limit;
    const items: AccessLogRow[] = [];
    let total = 0;
    for await (const row of this.matching(filters)) {
      if (total >= offset && items.length < limit) items.push(row);
      total++;
    }
    return { items, total, page, limit };
  }

  export(filters: AccessLogFilters) {
    const iterator = this.matching(filters);
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
      },
      async cancel() {
        await iterator.return(undefined);
      },
    });
  }
}
