import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { extname, join, normalize, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { validateSourceTheme } from '../schema/source-theme';

export interface ThemeOverrideMeta {
  id: string;
  version: string;
  installedAt: string;
  source: string;
  sha256: string;
  cssPresent: boolean;
  assets: string[];
}

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
};

const VALID_THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/u;
const MAX_TARBALL_BYTES = 15 * 1024 * 1024;
const metaCache = new Map<string, ThemeOverrideMeta | null>();

function cacheKey(stateDir: string, themeId: string): string {
  return `${resolve(stateDir)}::${themeId}`;
}

function overrideDir(stateDir: string, themeId: string): string {
  if (!VALID_THEME_ID.test(themeId)) throw new Error('无效的主题 ID。');
  return join(resolve(stateDir), 'theme-overrides', themeId);
}

export function clearThemeOverrideCache(stateDir?: string, themeId?: string): void {
  if (stateDir && themeId) {
    metaCache.delete(cacheKey(stateDir, themeId));
    return;
  }
  metaCache.clear();
}

export function getThemeOverrideMeta(stateDir: string, themeId: string): ThemeOverrideMeta | null {
  if (!VALID_THEME_ID.test(themeId)) return null;
  const key = cacheKey(stateDir, themeId);
  if (metaCache.has(key)) return metaCache.get(key) ?? null;
  const metaPath = join(overrideDir(stateDir, themeId), 'meta.json');
  if (!existsSync(metaPath)) {
    metaCache.set(key, null);
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<ThemeOverrideMeta>;
    if (parsed.id !== themeId || typeof parsed.version !== 'string' || !parsed.version) {
      metaCache.set(key, null);
      return null;
    }
    const meta: ThemeOverrideMeta = {
      id: parsed.id,
      version: parsed.version,
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : '',
      source: typeof parsed.source === 'string' ? parsed.source : '',
      sha256: typeof parsed.sha256 === 'string' ? parsed.sha256 : '',
      cssPresent: Boolean(parsed.cssPresent),
      assets: Array.isArray(parsed.assets) ? parsed.assets.filter((a): a is string => typeof a === 'string') : [],
    };
    metaCache.set(key, meta);
    return meta;
  } catch {
    metaCache.set(key, null);
    return null;
  }
}

export function effectiveThemeVersion(stateDir: string, themeId: string, bundledVersion?: string): string | undefined {
  return getThemeOverrideMeta(stateDir, themeId)?.version ?? bundledVersion;
}

export function readThemeOverrideCss(stateDir: string, themeId: string): string | null {
  const meta = getThemeOverrideMeta(stateDir, themeId);
  if (!meta?.cssPresent) return null;
  const cssPath = join(overrideDir(stateDir, themeId), 'theme.css');
  try {
    return readFileSync(cssPath, 'utf8');
  } catch {
    return null;
  }
}

function safeRelativeAsset(relPath: string): string | null {
  const trimmed = relPath.replace(/^\/+/u, '');
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\')) return null;
  const normalized = normalize(trimmed).replace(/^\/+/u, '');
  if (!normalized || normalized === '.' || normalized.startsWith('..') || normalized.includes('/../')) return null;
  return normalized;
}

export function resolveThemeAssetUrl(stateDir: string, themeId: string, assetPath: string): string {
  const safe = safeRelativeAsset(assetPath);
  if (!safe) return assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
  const meta = getThemeOverrideMeta(stateDir, themeId);
  if (!meta) return `/${safe}`;
  const fullPath = join(overrideDir(stateDir, themeId), 'assets', safe);
  if (!existsSync(fullPath)) return `/${safe}`;
  return `/theme-overrides/${encodeURIComponent(themeId)}/${safe}?v=${encodeURIComponent(meta.version)}`;
}

export function readThemeOverrideAsset(
  stateDir: string,
  themeId: string,
  relPath: string,
): { body: Buffer; contentType: string } | null {
  if (!VALID_THEME_ID.test(themeId)) return null;
  const safe = safeRelativeAsset(relPath);
  if (!safe) return null;
  const base = resolve(overrideDir(stateDir, themeId), 'assets');
  const full = resolve(base, safe);
  if (!full.startsWith(`${base}/`)) return null;
  if (!existsSync(full)) return null;
  try {
    const st = statSync(full);
    if (!st.isFile()) return null;
    const ext = extname(full).toLowerCase();
    const contentType = MIME_TYPES[ext];
    if (!contentType) return null;
    return { body: readFileSync(full), contentType };
  } catch {
    return null;
  }
}

async function copyAssetTree(fromDir: string, toDir: string, prefix = '', collected: string[] = []): Promise<string[]> {
  await mkdir(toDir, { recursive: true });
  for (const entry of await readdir(fromDir)) {
    if (entry === '.DS_Store' || entry.startsWith('.')) continue;
    const src = join(fromDir, entry);
    const dst = join(toDir, entry);
    const st = await lstat(src);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      await copyAssetTree(src, dst, rel, collected);
    } else if (st.isFile()) {
      const ext = extname(entry).toLowerCase();
      if (!MIME_TYPES[ext]) continue;
      await copyFile(src, dst);
      collected.push(rel);
    }
  }
  return collected;
}

async function locateThemeRoot(extractDir: string): Promise<string> {
  if (existsSync(join(extractDir, 'theme.json'))) return extractDir;
  const entries = (await readdir(extractDir)).filter((name) => !name.startsWith('.'));
  if (entries.length === 1) {
    const candidate = join(extractDir, entries[0]!);
    const st = await lstat(candidate);
    if (st.isDirectory() && existsSync(join(candidate, 'theme.json'))) return candidate;
  }
  throw new Error('主题包缺少 theme.json 清单文件。');
}

export async function installThemeOverrideFromTarball(options: {
  stateDir: string;
  themeId: string;
  tarball: Buffer;
  melosVersion: string;
  source: string;
  expectedSha256?: string;
}): Promise<ThemeOverrideMeta> {
  const { stateDir, themeId, tarball, melosVersion, source, expectedSha256 } = options;
  if (!VALID_THEME_ID.test(themeId)) throw new Error('无效的主题 ID。');
  if (!tarball.length || tarball.length > MAX_TARBALL_BYTES) {
    throw new Error(`主题包体积超出限制（最大 ${Math.round(MAX_TARBALL_BYTES / 1024 / 1024)} MB）。`);
  }

  const sha256 = createHash('sha256').update(tarball).digest('hex');
  if (expectedSha256 && expectedSha256.trim().toLowerCase() !== sha256) {
    throw new Error('主题包 SHA-256 校验失败，已拒绝安装。');
  }

  const workDir = await mkdtemp(join(tmpdir(), 'melos-theme-hot-'));
  const archivePath = join(workDir, 'theme.tar.gz');
  const extractDir = join(workDir, 'extracted');
  const parentDir = join(resolve(stateDir), 'theme-overrides');
  await mkdir(parentDir, { recursive: true });
  const stagingDir = await mkdtemp(join(parentDir, `.${themeId}-staging-`));
  try {
    await writeFile(archivePath, tarball);
    const listRes = spawnSync('tar', ['-tzf', archivePath], { encoding: 'utf8' });
    if (listRes.status !== 0) {
      throw new Error('无法解析主题压缩包（请确认为合法的 .tar.gz 文件）。');
    }
    const entries = listRes.stdout.split(/\r?\n/u).filter(Boolean);
    for (const entry of entries) {
      if (entry.startsWith('/') || entry.includes('..') || entry.includes('\0')) {
        throw new Error(`主题包包含非法路径：${entry}`);
      }
    }

    await mkdir(extractDir, { recursive: true });
    const extractRes = spawnSync('tar', ['-xzf', archivePath, '-C', extractDir], { encoding: 'utf8' });
    if (extractRes.status !== 0) {
      throw new Error('主题压缩包解压失败。');
    }

    const rootDir = await locateThemeRoot(extractDir);
    const rawManifest = JSON.parse(await readFile(join(rootDir, 'theme.json'), 'utf8')) as unknown;
    const manifest = validateSourceTheme(rawManifest, melosVersion);
    if (manifest.id !== themeId) {
      throw new Error(`主题包 ID（${manifest.id}）与目标主题（${themeId}）不一致。`);
    }

    const cssCandidate = join(rootDir, manifest.style);
    const cssFallback = join(rootDir, 'theme.css');
    const cssSource = existsSync(cssCandidate) ? cssCandidate : existsSync(cssFallback) ? cssFallback : '';
    let cssPresent = false;
    if (cssSource) {
      const cssContent = await readFile(cssSource, 'utf8');
      await writeFile(join(stagingDir, 'theme.css'), cssContent, 'utf8');
      cssPresent = true;
    }

    const publicDir = join(rootDir, 'public');
    const assets: string[] = [];
    if (existsSync(publicDir) && (await lstat(publicDir)).isDirectory()) {
      await copyAssetTree(publicDir, join(stagingDir, 'assets'), '', assets);
    }

    if (!cssPresent && assets.length === 0) {
      throw new Error('主题包不包含可热更新的样式或前端资源文件。');
    }

    await writeFile(join(stagingDir, 'theme.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    const meta: ThemeOverrideMeta = {
      id: manifest.id,
      version: manifest.version,
      installedAt: new Date().toISOString(),
      source,
      sha256,
      cssPresent,
      assets: assets.sort(),
    };
    await writeFile(join(stagingDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

    const targetDir = overrideDir(stateDir, themeId);
    const backupDir = `${targetDir}.bak-${Date.now()}`;
    const hadPrevious = existsSync(targetDir);
    if (hadPrevious) {
      await rename(targetDir, backupDir);
    }
    try {
      await rename(stagingDir, targetDir);
      if (hadPrevious) await rm(backupDir, { recursive: true, force: true });
    } catch (err) {
      if (hadPrevious && existsSync(backupDir) && !existsSync(targetDir)) {
        await rename(backupDir, targetDir).catch(() => undefined);
      }
      throw err;
    }

    metaCache.set(cacheKey(stateDir, themeId), meta);
    return meta;
  } finally {
    await rm(workDir, { recursive: true, force: true });
    if (existsSync(stagingDir)) await rm(stagingDir, { recursive: true, force: true });
  }
}

export async function rollbackThemeOverride(stateDir: string, themeId: string): Promise<boolean> {
  const targetDir = overrideDir(stateDir, themeId);
  const existed = existsSync(targetDir);
  if (existed) {
    await rm(targetDir, { recursive: true, force: true });
  }
  metaCache.set(cacheKey(stateDir, themeId), null);
  return existed;
}
