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

/** 原子写入：写临时文件并 fsync，再 rename 覆盖目标。 */
export async function atomicWrite(file: string, data: string, mode?: number): Promise<void> {
  await assertNotSymlink(file);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(tmp, 'wx', mode);
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export async function removeFile(file: string): Promise<void> {
  await assertNotSymlink(file);
  await unlink(file);
}
