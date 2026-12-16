import { readFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, relative, resolve } from 'node:path';
import { resolvePaths } from '../src/config';
import { ContentRepo } from '../src/store/repo';
import { discoverable, discoveryItem, sections, TAG_INDEX_PAGE_SIZE, TAXONOMY_DETAIL_PAGE_SIZE, termCounts } from '../src/services/discovery';
import { assertInside, assertNotSymlink } from '../src/store/fs';
import { sectionPath, taxonomyPath } from '../src/services/permalinks';
import { commentsEnabled } from '../src/modules/registry';

import { isThemeAsset, listRoutes, offlineMarkup, staticFilename } from '../src/services/static-export';
import { installedThemeDirectory, sourceThemeAssetRoot, validateSourceTheme } from '../src/schema/source-theme';
import packageInfo from '../package.json';

const assetPath = /^(?:\/(?:theme\.css|footer-directory\.js|friend-links\.js|home-friends\.js|author-greeting\.js|comments\.js|comment-avatar-default\.svg|home-carousel\.js|cover-image\.js|heatmap\.js|reader-enhance\.js|robots\.txt|rss\.xml|sitemap\.xml)|\/(?:_astro|theme-assets|branding|melos-brand|comment-env-icons|md-vendor)\/[a-zA-Z0-9_.\/-]+)$/u;

async function main() {
  const [server, target] = process.argv.slice(2);
  if (!server || !target) throw new Error('使用 npm run export-static -- http://127.0.0.1:4321 ./static-output');
  const origin = new URL(server);
  if (!['127.0.0.1', '[::1]'].includes(origin.hostname) || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('请使用本机回环地址上的 Melos 服务。');
  }
  const repo = new ContentRepo(resolvePaths().contentDir);
  await repo.load();
  const site = repo.site();
  const themeAssets = new Set<string>();
  for (const dir of await readdir(resolve('src/themes'), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const manifest = await readFile(resolve('src/themes', dir.name, 'theme.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (manifest === undefined) continue;
    const source = validateSourceTheme(JSON.parse(manifest), packageInfo.version);
    const managed = dir.name === installedThemeDirectory(source.id);
    if (!managed && dir.name !== source.id) throw new Error(`主题目录与 ID 不一致 ${dir.name}`);
    const prefix = managed ? sourceThemeAssetRoot + '/' + source.id + '/' : '';
    for (const asset of source.assets) themeAssets.add(prefix + asset);
  }
  const allowedAsset = (path: string) => assetPath.test(path) || isThemeAsset(themeAssets, path);
  const logo = site.siteLogo || site.logo || site.logoDark;
  const published = discoverable(repo, site);
  const taxonomyRoutes: string[] = [];
  if (site.modules.taxonomy) {
    const visible = published.filter((item) => !item.meta.seo?.noindex);
    const additionalPages = (path: string, count: number, size: number) =>
      Array.from({ length: Math.max(0, Math.ceil(count / size) - 1) }, (_, i) => `${path}?p=${i + 2}`);
    for (const section of ['categories', 'tags'] as const) {
      const visibleCounts = new Map(termCounts(visible, section));
      for (const [term] of termCounts(published, section)) {
        const path = taxonomyPath(site, section, term);
        taxonomyRoutes.push(path, ...additionalPages(path, visibleCounts.get(term) ?? 0, TAXONOMY_DETAIL_PAGE_SIZE));
      }
    }
    const tags = termCounts(visible.filter((item) => item.kind === 'post'), 'tags');
    taxonomyRoutes.push(...additionalPages(sectionPath(site, 'tags'), tags.length, TAG_INDEX_PAGE_SIZE));
  }
  const routes = new Set([
    ...listRoutes(site, repo.published('post').length, repo.published('moment').length),
    ...(commentsEnabled(site) ? ['/comments/guestbook'] : []),
    ...(['archives', 'categories', 'tags', 'links', 'photos'] as const)
      .filter((key) => site.modules[sections[key].module]).map((key) => sectionPath(site, key)),
    ...taxonomyRoutes,
    ...published.map((item) => discoveryItem(item, site).href),
  ]);
  // Two tags can differ only by case, which is a single filename on common macOS volumes.
  const files = new Map<string, string>();
  const usedNames = new Set<string>();
  for (const route of routes) {
    let filename = staticFilename(route, site.permalinks.suffix);
    if (usedNames.has(filename.toLowerCase()) || filename.split('/').some((part) => part.length > 240)) {
      const digest = createHash('sha256').update(route).digest('hex');
      filename = `${dirname(filename)}/~${digest}${site.permalinks.suffix}`;
    }
    files.set(route, filename);
    usedNames.add(filename.toLowerCase());
  }
  const assets = new Set([
    '/theme.css', '/robots.txt',
    ...(site.modules.rss ? ['/rss.xml'] : []),
    ...(site.modules.seo ? ['/sitemap.xml', ...(site.seo.llmsTxtEnabled ? ['/llms.txt'] : [])] : []),
  ]);
  const destination = resolve(target);
  await assertNotSymlink(destination);
  const existing = await readdir(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (existing.length) throw new Error('请选择新的或空的输出目录。');
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(resolve(parent, '.melos-static-'));
  const save = async (filename: string, data: string | Uint8Array) => {
    const file = resolve(stage, filename);
    assertInside(stage, file);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data, { flag: 'wx' });
  };
  const request = (pathname: string) => fetch(new URL(pathname, origin), {
    redirect: 'manual', headers: { DNT: '1' }, signal: AbortSignal.timeout(10_000),
  });
  const local = (source: string, destination: string) =>
    relative(dirname(source), destination).split('/').map(encodeURIComponent).join('/') || 'index.html';
  try {
    for (const path of routes) {
      const res = await request(path);
      if (!res.ok) throw new Error(`导出页面失败：${path}（${res.status}）`);
      const filename = files.get(path)!;
      const output = offlineMarkup(await res.text())
        .replace(/\b(href|src|data-favicon-light|data-favicon-dark|data-cover-fallback|data-cover-default|data-fallback-src)="(\/(?!\/)[^"<>]*)"/gu, (original, attribute: string, value: string) => {
          if (value === '/logo' && logo) {
            if (!logo.startsWith('/')) return `${attribute}="${new URL(logo).href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`;
            value = logo;
          }
          const url = new URL(value.replaceAll('&amp;', '&'), origin);
          const targetPath = url.pathname.replace(/\/$/u, '') || '/';
          const targetFile = files.get(`${targetPath}${url.search}`) ?? files.get(targetPath);
          if (targetFile) return `${attribute}="${local(filename, targetFile)}${url.hash}"`;
          if (!allowedAsset(targetPath)) return original;
          assets.add(targetPath);
          return `${attribute}="${local(filename, targetPath.slice(1))}"`;
        });
      await save(filename, output);
    }
    for (const path of assets) {
      const res = await request(path);
      if (!res.ok) throw new Error(`导出资源失败：${path}（${res.status}）`);
      if (path.endsWith('.css')) {
        const output = (await res.text()).replace(/url\(\s*(['"]?)(\/[a-zA-Z0-9_.\/-]+)\1\s*\)/gu, (_, _quote: string, asset: string) => {
          if (!allowedAsset(asset)) return _;
          assets.add(asset);
          return `url("${local(path.slice(1), asset.slice(1))}")`;
        });
        await save(path.slice(1), output);
      } else await save(path.slice(1), new Uint8Array(await res.arrayBuffer()));
    }
    await rename(stage, destination);
    console.log(`已导出 ${routes.size} 个公开页面及所需静态资源。`);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
