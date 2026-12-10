import { mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { commentIdSchema } from '../schema/comments';
import { assertNotSymlink, atomicWrite } from '../store/fs';
import type { Runtime } from './runtime';

export const commentPrivateMetaSchema = z.object({
  ip: z.string().max(120).default(''),
  region: z.string().max(80).default(''),
  countryCode: z.string().max(8).default(''),
  recordedAt: z.string().max(40).default(''),
});

export type CommentPrivateMeta = z.infer<typeof commentPrivateMetaSchema>;

async function metaPath(rt: Runtime, id: string) {
  await assertNotSymlink(rt.paths.stateDir);
  const dir = join(rt.paths.stateDir, 'comment-meta');
  await assertNotSymlink(dir);
  return { dir, file: join(dir, `${commentIdSchema.parse(id)}.json`) };
}

/** 将评论者原始 IP 与解析地区隔离保存在 STATE_DIR（0o600），仅后台评论管理可见，绝不写入 content/。 */
export async function storeCommentMeta(
  rt: Runtime,
  id: string,
  meta: { ip: string; region?: string; countryCode?: string },
) {
  const ip = (meta.ip ?? '').replace(/^::ffff:/iu, '').trim().slice(0, 120);
  const payload: CommentPrivateMeta = commentPrivateMetaSchema.parse({
    ip,
    region: (meta.region ?? '').trim().slice(0, 80),
    countryCode: (meta.countryCode ?? '').trim().toUpperCase().slice(0, 8),
    recordedAt: new Date().toISOString(),
  });
  const { dir, file } = await metaPath(rt, id);
  await mkdir(dir, { recursive: true });
  await atomicWrite(file, `${JSON.stringify(payload)}\n`, 0o600);
}

export async function removeCommentMeta(rt: Runtime, id: string) {
  const { file } = await metaPath(rt, id);
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

/** 批量读取单页评论在 STATE_DIR 中的私有 IP/地区记录，缺省或损坏时安全忽略。 */
export async function readCommentMetaMap(
  rt: Runtime,
  ids: readonly string[],
): Promise<Map<string, CommentPrivateMeta>> {
  const result = new Map<string, CommentPrivateMeta>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const { file } = await metaPath(rt, id);
        await assertNotSymlink(file);
        const raw = await readFile(file, 'utf8');
        const parsed = commentPrivateMetaSchema.safeParse(JSON.parse(raw));
        if (parsed.success) result.set(id, parsed.data);
      } catch {
        // 历史评论无私有记录或文件不存在时跳过
      }
    }),
  );
  return result;
}
