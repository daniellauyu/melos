import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { localBrand } from '../src/schema/branding';
import { exportContent, restoreContent } from '../src/store/backup';
import { clearBrandCache, loadPreparedBrandImage, readBrandImage, retireBrandImage, saveBrandImage } from '../src/store/branding';
import { ContentRepo } from '../src/store/repo';
import { prepareBrandImage } from '../src/utils/brand-image';

const svg = (body: string, viewBox = '0 0 64 64') =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`);
const staticSvg = svg('<path d="M1 1L9 9" stroke="#aa3922"/>');

describe('站点标志上传', () => {
  it('接受 SVG 和实际 PNG，校验字节限制与尺寸，普通大图自动裁剪缩放', async () => {
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: 'white' } }).png().toBuffer();
    expect(await prepareBrandImage(png, 'favicon')).toMatchObject({ width: 64, height: 64, extension: 'png' });
    expect(await prepareBrandImage(staticSvg, 'favicon')).toMatchObject({ width: 64, height: 64, extension: 'svg' });
    for (const kind of ['favicon', 'faviconDark'] as const) {
      await expect(prepareBrandImage(svg('<path/>', '0 0 72 32'), kind)).rejects.toThrow('正方形');
    }
    await expect(prepareBrandImage(svg('<path/>', '0 0 2100 100'), 'logo')).rejects.toThrow('2048');

    // 普通非正方形大图上传为 Favicon 自动居中裁剪并缩放为高清正方形 PNG
    const wideJpg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 24, g: 92, b: 180 } } })
      .jpeg({ quality: 92 })
      .toBuffer();
    const preparedFavicon = await prepareBrandImage(wideJpg, 'favicon');
    expect(preparedFavicon).toMatchObject({ width: 256, height: 256, extension: 'png' });
    expect(preparedFavicon.bytes.length).toBeLessThanOrEqual(256 * 1024);

    // 超大 Logo 位图自动等比缩放
    const bigLogo = await sharp({ create: { width: 2600, height: 1000, channels: 3, background: { r: 30, g: 30, b: 30 } } })
      .png()
      .toBuffer();
    const preparedLogo = await prepareBrandImage(bigLogo, 'logo');
    expect(preparedLogo.width).toBeLessThanOrEqual(2048);
    expect(preparedLogo.height).toBeLessThanOrEqual(1024);

    // 超出 5 MB 上限与超限 SVG 仍被拦截
    await expect(prepareBrandImage(Buffer.alloc(5 * 1024 * 1024 + 1), 'favicon')).rejects.toThrow('5 MB');
    await expect(prepareBrandImage(svg(`<path d="${'M1 1'.repeat(70000)}"/>`), 'favicon')).rejects.toThrow('256 KB');
  });

  it('Favicon 接受正方形 ICO 并拒绝虚报尺寸', async () => {
    const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: 'white' } }).png().toBuffer();
    const header = Buffer.alloc(22);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    header[6] = header[7] = 16;
    header.writeUInt32LE(png.length, 14);
    header.writeUInt32LE(header.length, 18);
    expect(await prepareBrandImage(Buffer.concat([header, png]), 'favicon')).toMatchObject({ extension: 'ico', width: 16 });
    expect(await prepareBrandImage(Buffer.concat([header, png]), 'faviconDark')).toMatchObject({ extension: 'ico', width: 16 });
    header[6] = header[7] = 32;
    await expect(prepareBrandImage(Buffer.concat([header, png]), 'favicon')).rejects.toThrow('尺寸');
  });

  it('拒绝带主动内容或外链的 SVG 以及非图片文件', async () => {
    for (const body of [
      '<script/>', '<foreignObject/>', '<image href="https://example.test/a.png"/>',
      '<path onload="x"/>', '<path fill="url(https://example.test/a.svg)"/>',
    ]) {
      await expect(prepareBrandImage(svg(body), 'logo')).rejects.toThrow();
    }
    await expect(prepareBrandImage(Buffer.from('not an image'), 'logo')).rejects.toThrow('有效');
  });

  it('原子替换独立上传文件并随内容备份迁移', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-branding-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: ink\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      const first = await saveBrandImage(repo, dir, 'logo', staticSvg);
      expect(repo.site().logoDark).toBe('');
      const dark = await saveBrandImage(repo, dir, 'logoDark', staticSvg);
      const second = await saveBrandImage(repo, dir, 'logo', staticSvg);
      const favicon = await saveBrandImage(repo, dir, 'favicon', staticSvg);
      const faviconDark = await saveBrandImage(repo, dir, 'faviconDark', staticSvg);
      const searchPng = await sharp({
        create: { width: 1200, height: 600, channels: 4, background: { r: 20, g: 40, b: 60, alpha: .5 } },
      }).png().toBuffer();
      const searchBanner = await saveBrandImage(repo, dir, 'searchBanner', searchPng);
      const searchImage = await loadPreparedBrandImage(dir, localBrand(searchBanner)!.name);
      expect(searchImage?.extension).toBe('webp');
      expect(await sharp(searchImage!.bytes).metadata()).toMatchObject({ width: 720, height: 360, hasAlpha: true });
      expect(repo.site().logo).toBe(second);
      expect(repo.site().logoDark).toBe(dark);
      expect(localBrand(dark)?.kind).toBe('logoDark');
      expect(second).not.toBe(first);
      expect(await readBrandImage(dir, localBrand(first)!.name)).toBeUndefined();
      const backup = await exportContent(dir);
      const destination = join(dir, 'restore');
      await restoreContent(backup, destination);
      const restored = new ContentRepo(destination);
      await restored.load();
      expect(restored.site()).toMatchObject({ logo: second, logoDark: dark, favicon, faviconDark });
      expect(restored.site().themeOptions.aria?.aria?.search.searchBanner).toBe(searchBanner);
      for (const url of [second, dark, favicon, faviconDark, searchBanner]) {
        expect(await readFile(join(destination, url))).toEqual(await readBrandImage(dir, localBrand(url)!.name));
      }
    } finally {
      clearBrandCache(dir);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('缓存校验结果并在淘汰时失效，路由支持 304、不可变缓存与未引用 404', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-branding-route-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: ink\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      const firstUrl = await saveBrandImage(repo, dir, 'logo', staticSvg);
      const firstAsset = localBrand(firstUrl)!;

      // 内存缓存命中并返回稳定 ETag
      const cached = await loadPreparedBrandImage(dir, firstAsset.name);
      expect(cached).toBeDefined();
      expect(cached?.etag).toMatch(/^"[a-f0-9]{24}"$/u);
      expect(await loadPreparedBrandImage(dir, firstAsset.name)).toBe(cached);

      // 路由层验证：200 + immutable + ETag，If-None-Match 命中返回 304，未引用文件返回 404
      vi.doMock('../src/services/runtime', () => ({
        getRuntime: async () => ({ paths: { contentDir: dir }, repo }),
      }));
      const { GET } = await import('../src/pages/branding/[name]');
      const { GET: getLogo } = await import('../src/pages/logo');
      const makeCtx = (name: string, headers?: Record<string, string>) =>
        ({
          params: { name },
          request: new Request(`https://example.test/branding/${name}`, { headers }),
          locals: {},
        }) as unknown as Parameters<typeof GET>[0];

      const res200 = await GET(makeCtx(firstAsset.name));
      expect(res200.status).toBe(200);
      expect(res200.headers.get('Content-Type')).toBe('image/svg+xml');
      expect(res200.headers.get('Cache-Control')).toContain('immutable');
      expect(res200.headers.get('ETag')).toBe(cached!.etag);
      const logoContext = () => ({ ...makeCtx(firstAsset.name), url: new URL('https://example.test/logo') });
      const firstLogo = await getLogo(logoContext());
      expect(firstLogo.status).toBe(302);
      expect(firstLogo.headers.get('Location')).toBe(firstUrl);
      expect(firstLogo.headers.get('Cache-Control')).toBe('no-store');

      const res304 = await GET(makeCtx(firstAsset.name, { 'If-None-Match': cached!.etag }));
      expect(res304.status).toBe(304);

      // 替换并淘汰旧图后，缓存清除且旧 URL 返回 404
      const secondUrl = await saveBrandImage(repo, dir, 'logo', staticSvg);
      expect(secondUrl).not.toBe(firstUrl);
      expect((await getLogo(logoContext())).headers.get('Location')).toBe(secondUrl);
      expect(await loadPreparedBrandImage(dir, firstAsset.name)).toBeUndefined();
      const resOld = await GET(makeCtx(firstAsset.name));
      expect(resOld.status).toBe(404);

      const siteLogo = await saveBrandImage(repo, dir, 'siteLogo', staticSvg);
      expect(localBrand(siteLogo)?.kind).toBe('siteLogo');
      expect((await getLogo(logoContext())).headers.get('Location')).toBe(siteLogo);
      const updatedSiteLogo = await saveBrandImage(repo, dir, 'siteLogo', staticSvg);
      expect((await getLogo(logoContext())).headers.get('Location')).toBe(updatedSiteLogo);
      expect(repo.site().logo).toBe(secondUrl);

      await retireBrandImage(dir, secondUrl);
      expect(await loadPreparedBrandImage(dir, localBrand(secondUrl)!.name)).toBeUndefined();
    } finally {
      vi.doUnmock('../src/services/runtime');
      clearBrandCache(dir);
      await rm(dir, { recursive: true, force: true });
    }
  });
});
