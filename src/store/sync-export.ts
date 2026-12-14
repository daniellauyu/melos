import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { accessLogRow, redactAccessLogIp } from '../schema/access-logs';
import { canSyncStateFile, SYNC_MAX_BYTES, SYNC_MAX_FILES, type SyncFileEntry, type SyncSnapshot } from '../schema/sync';
import { collectBackupFiles } from './backup';
import { assertInside, assertNotSymlink } from './fs';

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const accessLogDay = z.array(accessLogRow);

function redactSyncAccessLog(text: string) {
  try {
    const rows = accessLogDay.safeParse(JSON.parse(text));
    return rows.success ? JSON.stringify(rows.data.map(redactAccessLogIp)) : undefined;
  } catch {
    return undefined;
  }
}

async function safeReadDir(dir: string) {
  await assertNotSymlink(dir);
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function collectSyncStateFiles(
  stateDir: string,
  opts: { includeLogs?: boolean } = {},
): Promise<SyncFileEntry[]> {
  const includeLogs = opts.includeLogs !== false;
  await assertNotSymlink(stateDir);
  const files: SyncFileEntry[] = [];
  let bytes = 0;

  const add = async (relative: string) => {
    if (!canSyncStateFile(relative)) return;
    const full = join(stateDir, relative);
    assertInside(stateDir, full);
    await assertNotSymlink(full);
    let st;
    try {
      st = await lstat(full);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    if (!st.isFile()) return;
    if (st.size > SYNC_MAX_BYTES - bytes || files.length >= SYNC_MAX_FILES) {
      throw new Error('运行态同步数据大小或文件数量超过上限。');
    }
    const source = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(full));
    const text = relative.startsWith('access-logs/') ? redactSyncAccessLog(source) : source;
    if (text === undefined) return;
    bytes += Buffer.byteLength(text);
    if (bytes > SYNC_MAX_BYTES) throw new Error('运行态同步数据大小超过上限。');
    files.push({ path: relative, text, sha256: sha256(text) });
  };

  await add('friend-visits.json');
  for (const entry of await safeReadDir(join(stateDir, 'analytics'))) {
    if (entry.isFile()) await add(`analytics/${entry.name}`);
  }
  for (const entry of await safeReadDir(join(stateDir, 'comment-likes'))) {
    if (entry.isFile()) await add(`comment-likes/${entry.name}`);
  }
  if (includeLogs) {
    for (const entry of await safeReadDir(join(stateDir, 'access-logs'))) {
      if (entry.isFile()) await add(`access-logs/${entry.name}`);
    }
  }
  return files;
}

export async function exportSyncSnapshot(
  contentDir: string,
  stateDir: string,
  site: { title: string; url: string },
  opts: { includeLogs?: boolean } = {},
): Promise<{ buffer: Buffer; snapshot: SyncSnapshot }> {
  const content = await collectBackupFiles(contentDir);
  const state = await collectSyncStateFiles(stateDir, opts);
  const snapshot: SyncSnapshot = {
    format: 1,
    createdAt: new Date().toISOString(),
    site: { title: site.title, url: site.url },
    content,
    state,
  };
  const raw = Buffer.from(JSON.stringify(snapshot), 'utf8');
  if (raw.length > SYNC_MAX_BYTES * 2) throw new Error('同步快照超过大小上限。');
  return { buffer: gzipSync(raw), snapshot };
}
