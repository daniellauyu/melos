import { createHash } from 'node:crypto';
import { slugSchema, type SiteConfig } from '../schema';
import type { ContentRepo, StoredItem } from '../store/repo';
import { publicContentHref } from './admin-content';
import { importDate, type ImportedMarkdown } from './markdown-import';

export interface BatchPreview {
  title: string;
  slug: string;
  aliases: string[];
  date: string;
  warnings: string[];
  summary: string;
  fingerprint: string;
  takenPaths: string[];
  existing?: { id: string; trashed: boolean };
}

export function importFingerprint(text: string): string {
  return createHash('sha256').update(text.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n')).digest('hex');
}

function suggestSlug(preview: ImportedMarkdown, fingerprint: string) {
  const normalizedTitle = preview.title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-+|-+$/g, '');
  const base = normalizedTitle.length > 1 ? normalizedTitle : 'post';
  return preview.slug || `${base}-${fingerprint.slice(0, 12)}`;
}

export function importedLinkResolver(posts: StoredItem[], site: SiteConfig) {
  return (name: string) => {
    const spelling = name.toLowerCase();
    const matches = posts.filter((item) =>
      [item.meta.title, item.meta.slug, ...(item.meta.aliases ?? [])].some((value) => value?.toLowerCase() === spelling));
    return matches.length === 1 ? publicContentHref(matches[0]!, site) || undefined : undefined;
  };
}

export function batchPreview(repo: ContentRepo, preview: ImportedMarkdown, fingerprint: string): BatchPreview {
  const posts = repo.all('post');
  const existing = repo.importedPost(fingerprint) ?? posts.find((item) => (
    item.meta.title === preview.title && item.body === preview.body.trimEnd()
  ));
  const slug = suggestSlug(preview, fingerprint);
  const paths = new Set([slug, ...preview.aliases]);
  const takenPaths = posts.flatMap((item) => [item.meta.slug, ...(item.meta.aliases ?? [])])
    .filter((path): path is string => path !== undefined && paths.has(path));
  return {
    title: preview.title,
    slug,
    aliases: preview.aliases.filter((alias) => alias !== slug),
    date: preview.publishedAt,
    warnings: preview.warnings,
    summary: preview.body.slice(0, 450),
    fingerprint,
    takenPaths: [...new Set(takenPaths)],
    ...(existing && { existing: importMatch(existing) }),
  };
}

export function importMatch(item: StoredItem) {
  return { id: item.id, trashed: Boolean(item.meta.trashedAt) };
}

export function validateBatchFields(
  options: URLSearchParams,
  timezone: string,
  now = Date.now(),
): { slug: string; aliases: string[]; date: string } {
  const slug = (options.get('slug') ?? '').trim();
  const aliases = [...new Set((options.get('aliases') ?? '').split(/[,，]/u).map((alias) => alias.trim()).filter(Boolean))]
    .filter((alias) => alias !== slug);
  if (!slugSchema.safeParse(slug).success) throw new Error('请填写有效的 slug。');
  if (aliases.length > 20 || aliases.some((alias) => !slugSchema.safeParse(alias).success)) {
    throw new Error('历史别名需为有效 slug，每篇最多 20 个。');
  }
  const rawDate = (options.get('date') ?? '').trim();
  const date = rawDate ? importDate(rawDate, timezone) : '';
  if (rawDate && (!date || Date.parse(date) > now)) throw new Error('原发布日期无效或晚于当前时间。');
  return { slug, aliases, date };
}
