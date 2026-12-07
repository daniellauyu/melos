import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertNotSymlink, atomicWrite } from './fs';

const Event = z.enum(['startup', 'content-save', 'comment-moderation', 'settings-save', 'theme-change', 'login', 'reload-failed', 'request-failed', 'mail-failed']);
const Journal = z.array(z.object({ at: z.iso.datetime(), level: z.enum(['info', 'warn', 'error']), event: Event, status: z.number().int().optional() })).max(500);
const Visits = z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), z.object({ total: z.number().int().nonnegative(), paths: z.record(z.string(), z.number().int().nonnegative()) }));
type Log = z.infer<typeof Journal>[number];
type Traffic = z.infer<typeof Visits>;

export class Operations {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly stateDir: string) {}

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

  logs() { return this.read('journal.json', Journal, []); }

  log(event: Log['event'], level: Log['level'] = 'info', status?: number) {
    return this.write(async () => {
      const records = await this.logs();
      const entry = { at: new Date().toISOString(), level, event, status };
      await this.save('journal.json', [...records.slice(-499), entry]);
    });
  }

  async visits(): Promise<Traffic> {
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(join(this.stateDir, 'analytics'));
    return this.read('analytics/views.json', Visits, {});
  }

  visit(path: string, timezone: string) {
    return this.write(async () => {
      if (!/^\/[a-zA-Z0-9/_-]{0,160}$/u.test(path)) return;
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(Date.now());
      const all = await this.visits();
      const entry = all[day] ?? { total: 0, paths: {} };
      entry.total++;
      if (Object.hasOwn(entry.paths, path) || Object.keys(entry.paths).length < 500) {
        entry.paths[path] = (entry.paths[path] ?? 0) + 1;
      }
      all[day] = entry;
      const dir = join(this.stateDir, 'analytics');
      await assertNotSymlink(dir);
      await mkdir(dir, { recursive: true });
      const retained = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)).slice(-90));
      await this.save('analytics/views.json', retained);
    });
  }
}
