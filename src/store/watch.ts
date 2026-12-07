import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ContentRepo } from './repo';
import { assertNotSymlink } from './fs';

async function contentRevision(root: string) {
  await assertNotSymlink(root);
  const files = [join(root, 'site.yml')];
  for (const name of ['posts', 'moments', 'pages']) {
    const directory = join(root, name);
    await assertNotSymlink(directory);
    const entries = await readdir(directory);
    files.push(...entries.filter((entry) => entry.endsWith('.md')).sort().map((entry) => join(directory, entry)));
  }

  const revision: string[] = [];
  // Only inspect metadata here. Some filesystems do not report in-place writes through directory watchers.
  for (const file of files) {
    try {
      const stat = await lstat(file, { bigint: true });
      revision.push(`${file}:${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}:${stat.size}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return JSON.stringify(revision);
}

export async function watchContent(repo: ContentRepo, root: string, onError: () => void, interval = 1000) {
  let revision: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failed = false;

  const poll = async () => {
    try {
      const next = await contentRevision(root);
      const previous = revision;
      revision = next;
      if (previous !== undefined && previous !== next) await repo.withLock(() => repo.load());
      failed = false;
    } catch {
      if (!failed) onError();
      failed = true;
    } finally {
      if (!stopped) {
        timer = setTimeout(() => { void poll(); }, interval);
        timer.unref();
      }
    }
  };

  await poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
