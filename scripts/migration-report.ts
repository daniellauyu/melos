import { realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CONTENT_TYPES, type SiteConfig } from '../src/schema';
import { collectBackupFiles } from '../src/store/backup';
import { ContentRepo, type StoredItem } from '../src/store/repo';
import { publicContentHref } from '../src/services/admin-content';
import { moduleFlags, moduleForPath } from '../src/modules/registry';
import { markdownReferences } from '../src/utils/markdown';
import { auditMarkdownMigration } from './markdown-migration';

async function readSite(root: string) {
  const path = await realpath(resolve(root));
  if (!(await stat(resolve(path, 'site.yml'))).isFile()) throw new Error('目录缺少 site.yml。');
  const files = await collectBackupFiles(path);
  const repo = new ContentRepo(path);
  await repo.load({ readOnly: true });
  return { files, repo, site: repo.site() };
}

function indexRoutes(items: StoredItem[], site: SiteConfig) {
  const routes = new Map<string, { target: string; id: string }>();
  const conflicts: string[] = [];
  for (const item of items) {
    const href = publicContentHref(item, site);
    if (!href) continue;
    const aliases = (item.meta.aliases ?? []).map((alias) => item.kind === 'post' ? `/posts/${alias}` : `/${alias}`);
    for (const path of [href, ...aliases]) {
      if (routes.has(path) && routes.get(path)?.id !== item.id) conflicts.push(path);
      routes.set(path, { target: href, id: item.id });
    }
  }
  return { routes, conflicts };
}

async function main() {
  const args = process.argv.slice(2);
  const markdown = args[0] === '--markdown';
  const [sourcePath, targetPath, base] = markdown ? args.slice(1) : args;
  if (!sourcePath || !targetPath) throw new Error('用法：npm run migration:report -- 源内容目录 恢复目录 [验证服务 URL]，或 --markdown 原 Markdown 目录 目标内容目录');
  if (markdown) {
    const { repo, site } = await readSite(targetPath);
    const report = await auditMarkdownMigration(sourcePath, repo, site);
    console.log(JSON.stringify(report, null, 2));
    if (!report.scanned || report.needsReview || repo.errors.length) process.exitCode = 1;
    return;
  }
  const [source, target] = await Promise.all([readSite(sourcePath), readSite(targetPath)]);
  const expectedFiles = new Map(source.files.map((file) => [file.path, file.sha256]));
  const actualFiles = new Map(target.files.map((file) => [file.path, file.sha256]));
  const missing = [...expectedFiles.keys()].filter((file) => !actualFiles.has(file));
  const extra = [...actualFiles.keys()].filter((file) => !expectedFiles.has(file));
  const changed = [...expectedFiles].filter(([file, sha]) => file !== 'site.yml' && actualFiles.has(file)
    && actualFiles.get(file) !== sha).map(([file]) => file);

  const published = CONTENT_TYPES.flatMap((kind) => target.repo.published(kind));
  const { routes, conflicts } = indexRoutes(published, target.site);
  const oldRoutes = indexRoutes(CONTENT_TYPES.flatMap((kind) => source.repo.published(kind)), source.site);
  const moved = [...oldRoutes.routes].filter(([path, { id }]) => routes.get(path)?.id !== id).map(([path]) => path);
  const localRoutes = new Set(['/', ...routes.keys()]);
  const externalImages = new Set<string>();
  const unresolvedLocalLinks: { path: string; url: string }[] = [];
  const flags = moduleFlags(target.site);
  const siteOrigins = new Set([new URL(source.site.url).origin, new URL(target.site.url).origin]);
  for (const item of published) {
    const path = publicContentHref(item, target.site);
    if (!path) continue;
    const location = new URL(path, target.site.url);
    const references = markdownReferences(item.body);
    if (item.meta.cover) references.push({ type: 'image', url: item.meta.cover });
    for (const reference of references) {
      let url: URL;
      try { url = new URL(reference.url, location); } catch { continue; }
      if (!/^https?:$/.test(url.protocol)) continue;
      if (reference.type === 'image' && !siteOrigins.has(url.origin)) externalImages.add(url.href);
      if (reference.type === 'link' && siteOrigins.has(url.origin)) {
        const route = url.pathname.replace(/\/$/, '') || '/';
        const module = moduleForPath(route);
        const listRoute = ['/posts', '/moments', '/browse/archives', '/browse/categories', '/browse/tags',
          '/search', '/browse/search', '/browse/links', '/browse/photos', '/comments/guestbook', '/rss.xml', '/sitemap.xml'].includes(route);
        if (!localRoutes.has(route) && !(listRoute && module && flags[module])) {
          unresolvedLocalLinks.push({ path, url: reference.url });
        }
      }
    }
  }

  const httpFailures: { path: string; expectedStatus: number; status?: number; location?: string }[] = [];
  if (base) {
    const origin = new URL(base);
    if (!/^https?:$/.test(origin.protocol) || origin.username || origin.password) throw new Error('验证服务 URL 必须为不含凭证的 HTTP/HTTPS 地址。');
    for (const path of localRoutes) {
      const destination = routes.get(path)?.target ?? '/';
      const expectedStatus = path === destination ? 200 : 301;
      const url = new URL(path, origin.origin);
      try {
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
        const location = response.headers.get('location') ?? undefined;
        await response.body?.cancel();
        const validRedirect = expectedStatus !== 301 || (location && new URL(location, url).href === new URL(destination, url).href);
        if (response.status !== expectedStatus || !validRedirect) httpFailures.push({ path, expectedStatus, status: response.status, location });
      } catch {
        httpFailures.push({ path, expectedStatus });
      }
    }
  }

  const loadErrors = [...source.repo.errors, ...target.repo.errors];
  console.log(JSON.stringify({
    counts: Object.fromEntries(CONTENT_TYPES.map((kind) => [kind, {
      source: source.repo.all(kind).length, target: target.repo.all(kind).length,
    }])),
    missing, extra, changed, siteConfigChanged: expectedFiles.get('site.yml') !== actualFiles.get('site.yml'),
    loadErrors, oldPathsWithoutMatchingTarget: moved, routeConflicts: conflicts,
    unresolvedLocalLinks, externalImages: [...externalImages].sort(),
    httpChecked: base ? localRoutes.size : 0, httpFailures,
  }, null, 2));
  if ([missing, extra, changed, loadErrors, moved, conflicts, unresolvedLocalLinks, httpFailures].some((errors) => errors.length)) process.exitCode = 1;
}

main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
