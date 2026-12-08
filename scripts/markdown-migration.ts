import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { batchPreview, importedLinkResolver, importFingerprint } from '../src/services/batch-markdown-import';
import { publicContentHref } from '../src/services/admin-content';
import { MARKDOWN_IMPORT_LIMIT, parseMarkdownImport } from '../src/services/markdown-import';
import type { SiteConfig } from '../src/schema';
import type { ContentRepo } from '../src/store/repo';
import { markdownReferences } from '../src/utils/markdown';

async function* filesUnder(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = join(directory, entry.name);
    if (entry.isDirectory()) yield* filesUnder(file);
    else if (entry.isFile() && /\.md$/iu.test(entry.name)) yield file;
  }
}

export async function auditMarkdownMigration(source: string, repo: ContentRepo, site: SiteConfig) {
  const root = await realpath(resolve(source));
  const resolveLink = importedLinkResolver(repo.all('post'), site);
  const files = [];
  for await (const pathname of filesUnder(root)) {
    const file = relative(root, pathname);
    try {
      const status = await lstat(pathname);
      if (!status.isFile() || status.size > MARKDOWN_IMPORT_LIMIT) throw new Error('文件不可读或超过 1 MB。');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(pathname));
      if (!text.trim()) throw new Error('Markdown 文件为空。');
      const imported = parseMarkdownImport(text, file, site.timezone, resolveLink);
      const { existing } = batchPreview(repo, imported, importFingerprint(text));
      const item = existing && repo.get('post', existing.id);
      const href = item ? publicContentHref(item, site) : '';
      const statusLabel = href ? 'published' : item ? 'draft_or_disabled' : existing?.trashed ? 'trashed' : 'missing';
      const links = [...new Set([imported.slug, ...imported.aliases].filter(Boolean))];
      const oldPathsWithoutMatchingTarget = links.filter((slug) => !href || repo.findBySlug('post', slug)?.item.id !== item?.id)
        .map((slug) => `/posts/${slug}`);
      const sourceImages = markdownReferences(imported.body).filter(({ type }) => type === 'image').map(({ url }) => url);
      if (imported.cover) sourceImages.push(imported.cover);
      const targetImages = new Set(item ? markdownReferences(item.body).filter(({ type }) => type === 'image').map(({ url }) => url) : []);
      if (item?.meta.cover) targetImages.add(item.meta.cover);
      files.push({
        file, status: statusLabel, publicPath: href, bodyChanged: Boolean(item && item.body.trimEnd() !== imported.body.trimEnd()),
        missingImages: [...new Set(sourceImages)].filter((url) => !targetImages.has(url)),
        oldPathsWithoutMatchingTarget, warnings: imported.warnings,
      });
    } catch (error) {
      files.push({ file, status: 'error', error: (error as Error).message });
    }
  }
  files.sort((a, b) => a.file.localeCompare(b.file, 'zh'));
  const needsReview = files.filter((entry) => entry.status !== 'published' || entry.bodyChanged || entry.missingImages?.length
    || entry.oldPathsWithoutMatchingTarget?.length || entry.warnings?.some((warning) => /链接|附件|历史地址|封面|原 slug/u.test(warning)));
  return { scanned: files.length, published: files.filter((file) => file.status === 'published').length,
    needsReview: needsReview.length, files };
}
