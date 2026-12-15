import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCommentDisplayRegion } from '../src/utils/comment-env';
import { compareSemver } from '../src/services/release-check';
import {
  clearThemeOverrideCache,
  effectiveThemeVersion,
  getThemeOverrideMeta,
  installThemeOverrideFromTarball,
  readThemeOverrideAsset,
  readThemeOverrideCss,
  resolveThemeAssetUrl,
  rollbackThemeOverride,
} from '../src/services/theme-overrides';

async function buildTarball(files: Record<string, string>): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'melos-tar-test-'));
  const root = join(dir, 'pkg');
  const out = join(dir, 'out.tar.gz');
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(root, rel);
      await mkdir(join(full, '..'), { recursive: true });
      await writeFile(full, content, 'utf8');
    }
    const res = spawnSync('tar', ['-czf', out, '-C', dir, 'pkg'], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(res.stderr || 'tar failed');
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('legacy comment region fallback', () => {
  it('resolves legacy "未知地区" comments from IP via offline geoip', () => {
    const beijing = formatCommentDisplayRegion('未知地区', '123.119.78.188');
    expect(beijing).not.toBe('未知地区');
    expect(beijing).toContain('中国');

    const emptyRegion = formatCommentDisplayRegion('', '222.242.114.233');
    expect(emptyRegion).not.toBe('未知地区');
    expect(emptyRegion).toContain('中国');
  });

  it('preserves already-resolved regions and maps local IP to 局域网', () => {
    expect(formatCommentDisplayRegion('中国 · 上海 · 本地', '116.228.12.34')).toBe('中国 · 上海');
    expect(formatCommentDisplayRegion('未知地区', '127.0.0.1')).toBe('局域网');
  });
});

describe('self-contained 503 upgrading page', () => {
  it('has zero external resources, zero scripts, auto-refresh, dark mode, and form notice', async () => {
    const html = await readFile(resolve(process.cwd(), 'deploy/503.html'), 'utf8');
    expect(html).toContain('<meta http-equiv="refresh" content="5">');
    expect(html).toContain('<link rel="icon" href="data:,">');
    expect(html).not.toMatch(/<script\b/iu);
    expect(html).not.toMatch(/https?:\/\//iu);
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).toContain('prefers-reduced-motion:reduce');
    expect(html).toContain('Melos 正在升级');
    expect(html).toContain('提交评论或表单');
  });
});

describe('Aria runtime hot-update overrides', () => {
  it('installs tarball override, serves CSS/assets, and rolls back cleanly', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-state-hot-'));
    try {
      clearThemeOverrideCache(stateDir, 'aria');
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.7');
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe('/aria-theme.js');

      const fixture = {
        'theme.json': JSON.stringify({
          id: 'aria',
          name: 'Aria · 咏叹',
          version: '0.1.8',
          themeApiVersion: 1,
          engine: 'melos',
          entry: 'src/Shell.astro',
          style: 'src/theme.css',
          assets: ['aria-theme.js'],
          swatches: ['#efefef', '#303133', '#fb6c28'],
          description: 'Test hot update',
        }),
        'src/theme.css': 'body.theme-aria { --hot-updated: 1; }',
        'public/aria-theme.js': 'console.log("aria-0.1.8");',
      };
      const tarball = await buildTarball(fixture);
      const sha256 = createHash('sha256').update(tarball).digest('hex');

      const meta = await installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
        expectedSha256: sha256,
      });
      expect(meta.version).toBe('0.1.8');
      expect(getThemeOverrideMeta(stateDir, 'aria')?.version).toBe('0.1.8');
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.8');
      expect(readThemeOverrideCss(stateDir, 'aria')).toContain('--hot-updated: 1');
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe(`/theme-overrides/aria/aria-theme.js?v=${meta.sha256}`);
      const asset = readThemeOverrideAsset(stateDir, 'aria', 'aria-theme.js');
      expect(asset?.contentType).toContain('javascript');
      expect(asset?.body.toString('utf8')).toContain('aria-0.1.8');
      expect(readThemeOverrideAsset(stateDir, 'aria', '../theme.css')).toBeNull();

      const replacement = await installThemeOverrideFromTarball({
        stateDir, themeId: 'aria',
        tarball: await buildTarball({ ...fixture, 'public/aria-theme.js': 'console.log("repacked");' }),
        melosVersion: '0.1.32', source: 'test',
      });
      expect(replacement.version).toBe(meta.version);
      expect(replacement.sha256).not.toBe(meta.sha256);
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe(`/theme-overrides/aria/aria-theme.js?v=${replacement.sha256}`);

      const removed = await rollbackThemeOverride(stateDir, 'aria');
      expect(removed).toBe(true);
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.7');
      expect(readThemeOverrideCss(stateDir, 'aria')).toBeNull();
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe('/aria-theme.js');
    } finally {
      clearThemeOverrideCache(stateDir, 'aria');
      await rm(stateDir, { recursive: true, force: true });
    }
  });

  it('rejects wrong checksum and mismatched theme id', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-state-hot-err-'));
    try {
      const tarball = await buildTarball({
        'theme.json': JSON.stringify({
          id: 'other-theme',
          name: 'Other',
          version: '1.0.0',
          themeApiVersion: 1,
          engine: 'melos',
          entry: 'src/Shell.astro',
          style: 'src/theme.css',
          assets: [],
          swatches: ['#ffffff', '#000000', '#2563eb'],
          description: 'Wrong id',
        }),
        'src/theme.css': 'body {}',
      });
      await expect(installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
        expectedSha256: '0'.repeat(64),
      })).rejects.toThrow('SHA-256');

      await expect(installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
      })).rejects.toThrow('不一致');
    } finally {
      clearThemeOverrideCache(stateDir, 'aria');
      await rm(stateDir, { recursive: true, force: true });
    }
  });
});

describe('semver comparison', () => {
  it('compares three-part versions accurately', () => {
    expect(compareSemver('0.1.32', '0.1.31')).toBe(1);
    expect(compareSemver('v0.2.0', '0.1.99')).toBe(1);
    expect(compareSemver('0.1.31', 'v0.1.31')).toBe(0);
    expect(compareSemver('0.1.30', '0.1.31')).toBe(-1);
  });
});
