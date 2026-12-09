import { randomBytes } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

/** 确保 target 位于 root 之内（防路径穿越）。 */
export function assertInside(root: string, target: string): void {
  const rel = path.relative(root, target);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(`${path.sep}..`)) {
    throw new PathSafetyError(`路径越界: ${path.basename(target)}`);
  }
}

export class PathSafetyError extends Error {}

/** 若目标已存在且为符号链接则拒绝（防止符号链接逃逸）。 */
export async function assertNotSymlink(file: string): Promise<void> {
  try {
    const st = await lstat(file);
    if (st.isSymbolicLink()) throw new PathSafetyError(`拒绝符号链接: ${path.basename(file)}`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
}

/** 原子写入：写临时文件并 fsync，再 rename 覆盖目标；任一步失败均清理临时文件。 */
export async function atomicWrite(file: string, data: string | Uint8Array, mode?: number): Promise<void> {
  await assertNotSymlink(file);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tmp, 'wx', mode);
    await handle.writeFile(data, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tmp, file);
  } catch (err) {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export async function removeFile(file: string): Promise<void> {
  await assertNotSymlink(file);
  await unlink(file);
}
