import { watch, type FSWatcher } from 'node:fs';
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

/**
 * 监听内容目录变更：优先使用操作系统文件事件 + 防抖触发增量校对，
 * 辅以低频完整校验兜底，避免大站点空闲时每秒全量扫描。
 */
export async function watchContent(repo: ContentRepo, root: string, onError: () => void, interval = 1000) {
  let revision: string | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let pending = false;
  let stopped = false;
  let failed = false;
  const watchers: FSWatcher[] = [];

  const debounceMs = Math.min(120, Math.max(15, Math.floor(interval / 4)));
  const scheduleReconcile = () => {
    if (stopped) return;
    clearTimeout(pollTimer);
    // 故障重试保持原间隔；正常空闲且文件事件可用时降频至低频兜底（保留测试短间隔行为）
    const delay = failed || watchers.length === 0 || interval < 1000 ? interval : Math.max(interval, 15_000);
    pollTimer = setTimeout(() => { void poll(); }, delay);
    pollTimer.unref();
  };

  const poll = async () => {
    if (stopped) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      const next = await contentRevision(root);
      if ((revision !== undefined && revision !== next) || failed) {
        await repo.withLock(() => repo.load());
      }
      revision = next;
      failed = false;
    } catch {
      if (!failed) onError();
      failed = true;
    } finally {
      running = false;
      if (pending && !stopped) {
        pending = false;
        scheduleDebounce();
      } else {
        scheduleReconcile();
      }
    }
  };

  const scheduleDebounce = () => {
    if (stopped) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      void poll();
    }, debounceMs);
    debounceTimer.unref();
  };

  for (const target of [root, join(root, 'posts'), join(root, 'moments'), join(root, 'pages')]) {
    try {
      const w = watch(target, { persistent: false }, () => scheduleDebounce());
      w.on('error', () => { /* 降级由低频校验兜底 */ });
      watchers.push(w);
    } catch {
      // 目录不存在或系统不支持 watch 时自动回退到定时校验
    }
  }

  await poll();
  return () => {
    stopped = true;
    clearTimeout(pollTimer);
    clearTimeout(debounceTimer);
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
  };
}
