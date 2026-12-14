import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  canSyncContentFile,
  canSyncStateFile,
  SYNC_MAX_BYTES,
  syncSnapshotSchema,
  type SyncFileEntry,
  type SyncSnapshot,
} from '../src/schema/sync';
import { assertInside, assertNotSymlink, atomicWrite } from '../src/store/fs';
import { CliError, connection, type Options } from './client';
import type { CommandResult } from './posts';

export interface SyncPullOptions extends Options {
  to?: string;
  archive?: string;
  noLogs?: boolean;
  yes?: boolean;
  dryRun?: boolean;
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

async function safeDirEntries(dir: string) {
  await assertNotSymlink(dir);
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

function validateEntries(entries: SyncFileEntry[], checkPath: (p: string) => boolean, isContent: boolean): Set<string> {
  const seen = new Set<string>();
  for (const entry of entries) {
    const isBranding = isContent && entry.path.startsWith('branding/');
    if (!checkPath(entry.path) || seen.has(entry.path) || sha256(entry.text) !== entry.sha256) {
      throw new CliError(`同步快照包含非法路径或校验失败：${entry.path}`, 'invalid_snapshot', 1);
    }
    if (isBranding !== (entry.encoding === 'base64')) {
      throw new CliError(`同步快照文件编码无效：${entry.path}`, 'invalid_snapshot', 1);
    }
    seen.add(entry.path);
  }
  return seen;
}

export function parseSyncSnapshot(buffer: Buffer): SyncSnapshot {
  if (buffer.length > SYNC_MAX_BYTES * 2) {
    throw new CliError('同步快照压缩包超过大小上限。', 'invalid_snapshot', 1);
  }
  let snapshot: SyncSnapshot;
  try {
    const raw = gunzipSync(buffer, { maxOutputLength: SYNC_MAX_BYTES * 2 }).toString('utf8');
    snapshot = syncSnapshotSchema.parse(JSON.parse(raw));
  } catch {
    throw new CliError('同步快照格式无效或已损坏。', 'invalid_snapshot', 1);
  }
  const contentPaths = validateEntries(snapshot.content, canSyncContentFile, true);
  if (!contentPaths.has('site.yml')) {
    throw new CliError('同步快照缺少 site.yml 站点配置。', 'invalid_snapshot', 1);
  }
  validateEntries(snapshot.state, canSyncStateFile, false);
  return snapshot;
}

export function summarizeSnapshot(snapshot: SyncSnapshot) {
  const countPrefix = (list: SyncFileEntry[], prefix: string) => list.filter((f) => f.path.startsWith(prefix)).length;
  return {
    site: snapshot.site,
    createdAt: snapshot.createdAt,
    contentFiles: snapshot.content.length,
    posts: countPrefix(snapshot.content, 'posts/'),
    moments: countPrefix(snapshot.content, 'moments/'),
    pages: countPrefix(snapshot.content, 'pages/'),
    comments: countPrefix(snapshot.content, 'comments/'),
    branding: countPrefix(snapshot.content, 'branding/'),
    stateFiles: snapshot.state.length,
    analytics: countPrefix(snapshot.state, 'analytics/'),
    commentLikes: countPrefix(snapshot.state, 'comment-likes/'),
    accessLogs: countPrefix(snapshot.state, 'access-logs/'),
  };
}

async function writeEntry(root: string, entry: SyncFileEntry, mode = 0o644) {
  const full = path.join(root, entry.path);
  assertInside(root, full);
  await assertNotSymlink(path.dirname(full));
  await mkdir(path.dirname(full), { recursive: true });
  await assertNotSymlink(full);
  if (entry.encoding === 'base64') {
    const data = Buffer.from(entry.text, 'base64');
    if (data.toString('base64') !== entry.text) {
      throw new CliError(`二进制文件编码无效：${entry.path}`, 'invalid_snapshot', 1);
    }
    const tmp = `${full}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmp, data, { flag: 'wx', mode });
    await rename(tmp, full);
    return;
  }
  await atomicWrite(full, entry.text, mode);
}

/**
 * 将已校验的同步快照落盘到 `<targetDir>/content` 与 `<targetDir>/state`。
 * 严格保留目标 `state/` 中的本地凭证（state.json / secrets.json / idempotency.json / journal.json）。
 */
export async function applySyncSnapshot(
  snapshot: SyncSnapshot,
  targetDir: string,
  opts: { yes?: boolean } = {},
): Promise<{ contentDir: string; stateDir: string; contentFiles: number; stateFiles: number }> {
  const root = path.resolve(targetDir);
  const contentDir = path.join(root, 'content');
  const stateDir = path.join(root, 'state');

  await mkdir(root, { recursive: true });
  await assertNotSymlink(root);
  await assertNotSymlink(contentDir);
  await assertNotSymlink(stateDir);

  const existingContent = (await safeDirEntries(contentDir)).filter((e) => !e.name.startsWith('.'));
  if (existingContent.length > 0 && !opts.yes) {
    throw new CliError(`目标内容目录非空（${contentDir}），请确认覆盖后追加 --yes。`);
  }

  // 先写入临时 content 暂存目录，保证要么完整落盘，要么不破坏原目录。
  const stage = await mkdtemp(path.join(root, '.melos-sync-content-'));
  try {
    for (const entry of snapshot.content) {
      await writeEntry(stage, entry, 0o644);
    }
    await mkdir(contentDir, { recursive: true });
    // 清理目标 content 中将被同步替换的托管子目录与 site.yml，再将暂存内容移入。
    for (const managed of ['posts', 'moments', 'pages', 'comments', 'branding']) {
      const dest = path.join(contentDir, managed);
      await assertNotSymlink(dest);
      await rm(dest, { recursive: true, force: true });
      const stagedSub = path.join(stage, managed);
      const hasStaged = (await safeDirEntries(stagedSub)).length > 0;
      if (hasStaged) await rename(stagedSub, dest);
    }
    await assertNotSymlink(path.join(contentDir, 'site.yml'));
    await rename(path.join(stage, 'site.yml'), path.join(contentDir, 'site.yml'));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }

  // 写入非敏感运行态数据，严格保留本地 state.json / secrets.json / idempotency.json / journal.json。
  await mkdir(stateDir, { recursive: true });
  for (const entry of snapshot.state) {
    await writeEntry(stateDir, entry, 0o600);
  }

  return {
    contentDir,
    stateDir,
    contentFiles: snapshot.content.length,
    stateFiles: snapshot.state.length,
  };
}

export async function runSyncPull(args: string[], options: SyncPullOptions): Promise<CommandResult> {
  if (args.length) throw new CliError('sync pull 不接受位置参数，请使用 --to <目录> 或 --archive <文件>。');
  if (!options.to && !options.archive) {
    throw new CliError('请至少指定 --to <本地目录> 或 --archive <备份文件.json.gz>。');
  }

  const conn = await connection(options);
  const query = options.noLogs ? '?logs=0' : '?logs=1';
  const endpoint = `${conn.url}/api/v1/sync/export${query}`;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${conn.token}` },
      signal: AbortSignal.timeout(Math.max(conn.timeout, 60_000)),
    });
  } catch (err) {
    throw new CliError(`无法连接站点导出接口：${err instanceof Error ? err.message : String(err)}`, 'network_error', 1);
  }

  if (!res.ok) {
    const requestId = res.headers.get('x-request-id') ?? undefined;
    let message = `同步导出失败（HTTP ${res.status}）`;
    let code = 'request_failed';
    try {
      const payload = (await res.json()) as { code?: string; message?: string };
      if (payload.message) message = payload.message;
      if (payload.code) code = payload.code;
    } catch {
      // ignore non-JSON error body
    }
    const exitCode = res.status === 401 || res.status === 403 ? 3 : res.status === 404 ? 4 : res.status === 429 ? 6 : 1;
    throw new CliError(message, code, exitCode, requestId);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  const snapshot = parseSyncSnapshot(buffer);
  const summary = summarizeSnapshot(snapshot);

  if (options.dryRun) {
    return {
      data: { dryRun: true, bytes: buffer.length, ...summary, to: options.to, archive: options.archive },
      text: [
        `[预演] ${summary.site.title} (${summary.site.url})`,
        `内容：${summary.posts} 篇文章、${summary.moments} 条动态、${summary.pages} 个页面、${summary.comments} 条评论、${summary.branding} 张品牌图（共 ${summary.contentFiles} 个文件）`,
        `统计与运行态：${summary.analytics} 个统计文件、${summary.commentLikes} 个评论赞文件、${summary.accessLogs} 天访问日志（共 ${summary.stateFiles} 个文件，不含凭证）`,
        `归档大小：${(buffer.length / 1024).toFixed(1)} KB（预演未写入磁盘）`,
      ].join('\n'),
    };
  }

  let archivePath: string | undefined;
  if (options.archive) {
    archivePath = path.resolve(options.archive);
    await mkdir(path.dirname(archivePath), { recursive: true });
    await assertNotSymlink(archivePath);
    const tmp = `${archivePath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmp, buffer, { flag: 'wx', mode: 0o600 });
    await rename(tmp, archivePath);
  }

  let applied: Awaited<ReturnType<typeof applySyncSnapshot>> | undefined;
  if (options.to) {
    applied = await applySyncSnapshot(snapshot, options.to, { yes: options.yes });
  }

  const lines = [
    `已从 ${summary.site.title} (${summary.site.url}) 完成同步（${(buffer.length / 1024).toFixed(1)} KB）`,
    `内容：${summary.posts} 篇文章、${summary.moments} 条动态、${summary.pages} 个页面、${summary.comments} 条评论、${summary.branding} 张品牌图及完整 site.yml`,
    `统计与运行态：${summary.analytics} 个统计文件、${summary.commentLikes} 个评论赞文件、${summary.accessLogs} 天访问日志（已自动排除生产凭证）`,
  ];
  if (applied) lines.push(`本地目录：${applied.contentDir} 与 ${applied.stateDir}`);
  if (archivePath) lines.push(`备份归档：${archivePath}`);

  return {
    data: {
      bytes: buffer.length,
      ...summary,
      ...(applied && { contentDir: applied.contentDir, stateDir: applied.stateDir }),
      ...(archivePath && { archive: archivePath }),
    },
    text: lines.join('\n'),
  };
}
