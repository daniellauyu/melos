import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BRAND_LIMITS, BRAND_PREFIXES, brandFile, brandReference, isSearchBrand, localBrand, type BRAND_TYPES, type BrandKind } from '../schema/branding';
import { ariaExtrasSchema } from '../schema/theme-compat';
import { prepareBrandImage } from '../utils/brand-image';
import { assertInside, assertNotSymlink, atomicWrite, removeFile } from './fs';
import type { ContentRepo } from './repo';

interface CachedBrandImage {
  bytes: Buffer;
  extension: keyof typeof BRAND_TYPES;
  etag: string;
}

const brandCache = new Map<string, CachedBrandImage>();
const MAX_CACHE_ENTRIES = 16;

function cacheKey(root: string, name: string) {
  return `${root}\0${name}`;
}

function cacheSet(root: string, name: string, entry: CachedBrandImage) {
  const key = cacheKey(root, name);
  brandCache.delete(key);
  if (brandCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = brandCache.keys().next().value;
    if (oldest !== undefined) brandCache.delete(oldest);
  }
  brandCache.set(key, entry);
}

function brandEtag(bytes: Buffer) {
  return `"${createHash('sha256').update(bytes).digest('hex').slice(0, 24)}"`;
}

export function clearBrandCache(root?: string, name?: string) {
  if (root && name) brandCache.delete(cacheKey(root, name));
  else if (root) {
    const prefix = `${root}\0`;
    for (const key of brandCache.keys()) {
      if (key.startsWith(prefix)) brandCache.delete(key);
    }
  } else {
    brandCache.clear();
  }
}

async function brandPath(root: string, name: string) {
  if (!brandFile(name)) throw new Error('品牌图片名称无效。');
  const folder = join(root, 'branding');
  const file = join(folder, name);
  assertInside(root, file);
  await assertNotSymlink(root);
  await assertNotSymlink(folder);
  await assertNotSymlink(file);
  return file;
}

export async function readBrandImage(root: string, name: string) {
  const asset = brandFile(name);
  if (!asset) return undefined;
  const file = await brandPath(root, name);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > BRAND_LIMITS[asset.kind].bytes) return undefined;
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** 读取并校验品牌图片，结果按不可变文件名缓存在内存中，避免每次请求重复解析 SVG/光栅图。 */
export async function loadPreparedBrandImage(root: string, name: string): Promise<CachedBrandImage | undefined> {
  const asset = brandFile(name);
  if (!asset) return undefined;
  const key = cacheKey(root, name);
  const cached = brandCache.get(key);
  if (cached) return cached;
  const raw = await readBrandImage(root, name);
  if (!raw) return undefined;
  const image = await prepareBrandImage(raw, asset.kind);
  if (image.extension !== asset.extension) return undefined;
  const entry: CachedBrandImage = {
    bytes: image.bytes,
    extension: image.extension,
    etag: brandEtag(image.bytes),
  };
  cacheSet(root, name, entry);
  return entry;
}

export async function retireBrandImage(root: string, value: string) {
  const asset = localBrand(value);
  if (!asset) return;
  clearBrandCache(root, asset.name);
  try { await removeFile(await brandPath(root, asset.name)); } catch { /* Active configuration already changed. */ }
}

export async function saveBrandImage(repo: ContentRepo, root: string, kind: BrandKind, input: Buffer) {
  const image = await prepareBrandImage(input, kind);
  const name = `${BRAND_PREFIXES[kind]}-${randomBytes(16).toString('hex')}.${image.extension}`;
  const url = `/branding/${name}`;
  let previous = '';
  try {
    await repo.updateSite(async (site) => {
      previous = brandReference(site, kind);
      const file = await brandPath(root, name);
      await mkdir(join(root, 'branding'), { recursive: true });
      await atomicWrite(file, image.bytes);
      if (!isSearchBrand(kind)) return { [kind]: url };
      const options = site.themeOptions.aria;
      const aria = options?.aria ?? ariaExtrasSchema.parse({});
      return { themeOptions: {
        ...site.themeOptions,
        aria: { ...options, aria: { ...aria, search: { ...aria.search, [kind]: url } } },
      } };
    });
  } catch (error) {
    await retireBrandImage(root, url);
    throw error;
  }
  cacheSet(root, name, {
    bytes: image.bytes,
    extension: image.extension,
    etag: brandEtag(image.bytes),
  });
  await retireBrandImage(root, previous);
  return url;
}
