import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import YAML from 'yaml';
import { commentIdSchema, commentTargetSchema } from '../schema/comments';
import { idPattern, siteSchema } from '../schema';
import { ALL_BRAND_KINDS, brandFile, brandReference, localBrand } from '../schema/branding';
import { prepareBrandImage } from '../utils/brand-image';
import { readBrandImage } from './branding';
import { CommentStore } from './comments';
import { assertInside, assertNotSymlink } from './fs';
import { ContentRepo } from './repo';

const dirKinds = { posts: 'post', moments: 'moment', pages: 'page' } as const;
const maxInput = 30 * 1024 * 1024;
const maxFiles = 12_000;
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const manifest = z.strictObject({
  format: z.literal(1),
  createdAt: z.iso.datetime(),
  files: z.array(z.strictObject({ path: z.string().max(160), sha256: z.string().regex(/^[a-f0-9]{64}$/u), text: z.string(), encoding: z.literal('base64').optional() })).max(maxFiles),
});

function canRestore(filename: string) {
  if (filename === 'site.yml') return true;
  const [folder, first, second, ...rest] = filename.split('/');
  if (!first || rest.length) return false;
  if (folder === 'branding') return second === undefined && Boolean(brandFile(first));
  if (folder === 'comments') return commentTargetSchema.safeParse(first).success &&
    Boolean(second?.endsWith('.md')) && commentIdSchema.safeParse(second?.slice(0, -3)).success;
  if (second !== undefined || !first.endsWith('.md') || !Object.hasOwn(dirKinds, folder ?? '')) return false;
  return idPattern(dirKinds[folder as keyof typeof dirKinds]).test(first.slice(0, -3));
}

async function directory(path: string) {
  await assertNotSymlink(path);
  try { return await readdir(path, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function collectBackupFiles(root: string) {
  await assertNotSymlink(root);
  const files: z.infer<typeof manifest>['files'] = [];
  let bytes = 0;
  const add = async (relative: string) => {
    if (!canRestore(relative)) return;
    const file = join(root, relative);
    assertInside(root, file);
    await assertNotSymlink(file);
    const status = await lstat(file);
    if (!status.isFile() || status.size > maxInput - bytes || files.length >= maxFiles) throw new Error('备份大小或文件数量超过上限。');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
    bytes += Buffer.byteLength(text);
    if (bytes > maxInput) throw new Error('备份大小超过上限。');
    files.push({ path: relative, text, sha256: hash(text) });
  };
  await add('site.yml');
  const current = siteSchema.safeParse(YAML.parse(files[0]!.text, { schema: 'core' }));
  if (current.success) {
    for (const kind of ALL_BRAND_KINDS) {
      const asset = localBrand(brandReference(current.data, kind));
      if (!asset) continue;
      const data = await readBrandImage(root, asset.name);
      if (!data) throw new Error(`缺少 ${kind} 品牌图片，无法完整备份。`);
      const text = data.toString('base64');
      bytes += Buffer.byteLength(text);
      if (bytes > maxInput || files.length >= maxFiles) throw new Error('备份大小或文件数量超过上限。');
      files.push({ path: `branding/${asset.name}`, text, sha256: hash(text), encoding: 'base64' });
    }
  }
  for (const kind of Object.keys(dirKinds)) {
    for (const item of await directory(join(root, kind))) if (item.isFile()) await add(`${kind}/${item.name}`);
  }
  for (const target of await directory(join(root, 'comments'))) {
    if (!target.isDirectory() || !commentTargetSchema.safeParse(target.name).success) continue;
    for (const item of await directory(join(root, 'comments', target.name))) if (item.isFile()) {
      await add(`comments/${target.name}/${item.name}`);
    }
  }
  return files;
}

export async function exportContent(root: string): Promise<Buffer> {
  const files = await collectBackupFiles(root);
  const payload = Buffer.from(JSON.stringify({ format: 1, createdAt: new Date().toISOString(), files }), 'utf8');
  if (payload.length > maxInput * 2) throw new Error('备份清单超过大小上限。');
  return gzipSync(payload);
}

export async function restoreContent(buffer: Buffer, destination: string) {
  if (buffer.length > maxInput * 2) throw new Error('压缩包过大。');
  const parsed = manifest.parse(JSON.parse(gunzipSync(buffer, { maxOutputLength: maxInput * 2 }).toString('utf8')));
  const paths = new Set<string>();
  for (const entry of parsed.files) {
    const branding = entry.path.startsWith('branding/');
    if (!canRestore(entry.path) || paths.has(entry.path) || hash(entry.text) !== entry.sha256 ||
      branding !== (entry.encoding === 'base64')) throw new Error('备份路径、编码或校验值无效。');
    paths.add(entry.path);
  }
  if (!paths.has('site.yml')) throw new Error('备份缺少站点配置。');
  await assertNotSymlink(destination);
  if ((await directory(destination)).length) throw new Error('请选择新目录或空目录。');
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(join(parent, '.melos-restore-'));
  try {
    for (const { path, text, encoding } of parsed.files) {
      const file = join(stage, path);
      assertInside(stage, file);
      await mkdir(dirname(file), { recursive: true });
      if (encoding === 'base64') {
        const asset = brandFile(path.slice('branding/'.length))!;
        const data = Buffer.from(text, 'base64');
        if (data.toString('base64') !== text || (await prepareBrandImage(data, asset.kind)).extension !== asset.extension) {
          throw new Error('备份中的品牌图片格式无效。');
        }
        await writeFile(file, data, { flag: 'wx' });
      } else {
        await writeFile(file, text, { flag: 'wx' });
      }
    }
    const repo = new ContentRepo(stage);
    await repo.load();
    if (ALL_BRAND_KINDS.some((kind) => {
      const asset = localBrand(brandReference(repo.site(), kind));
      return asset && !paths.has(`branding/${asset.name}`);
    })) throw new Error('备份缺少站点引用的品牌图片。');
    if (repo.errors.length || (await new CommentStore(stage).collect()).skipped) throw new Error('备份包含无法加载的内容，请检查文件。');
    await assertNotSymlink(destination);
    await rename(stage, destination);
    return parsed.files.length;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
