import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';
import { MARKDOWN_IMPORT_LIMIT, parseMarkdownImport } from '../../services/markdown-import';
import { publicContentHref } from '../../services/admin-content';
import { batchPreview, importFingerprint, importMatch, validateBatchFields } from '../../services/batch-markdown-import';
import { DuplicateMarkdownImport, RepoError } from '../../store/repo';

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function readMarkdown(request: Request): Promise<string | null> {
  const reader = request.body!.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MARKDOWN_IMPORT_LIMIT) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } finally {
    reader.releaseLock();
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.admin || request.headers.get('x-melos-csrf') !== locals.admin.csrf) return json({ error: 'CSRF 校验失败。' }, 403);
  if (!request.body) return json({ error: '请选择 Markdown 文件。' }, 400);
  const params = new URL(request.url).searchParams;
  const filename = params.get('filename')?.slice(0, 255) ?? 'article.md';
  if (!/\.md$/i.test(filename)) return json({ error: '请选择 .md 文件。' }, 422);
  const mode = params.get('mode');
  const isBatch = mode === 'batch' || mode === 'save-draft';
  let text: string | null;
  try {
    text = await readMarkdown(request);
  } catch {
    return json({ error: '无法读取文件，请检查是否使用 UTF-8 编码。' }, 422);
  }
  if (text === null) return json({ error: 'Markdown 文件超过 1 MB。' }, 413);
  if (!text.trim()) return json({ error: 'Markdown 文件为空。' }, 422);

  const rt = await getRuntime();
  const site = rt.repo.site();
  const posts = rt.repo.all('post');
  let preview;
  try {
    preview = parseMarkdownImport(text, filename, site.timezone, (name) => {
      const matches = posts.filter((item) =>
        [item.meta.title, item.meta.slug, ...(item.meta.aliases ?? [])].some((value) => value?.toLowerCase() === name.toLowerCase()));
      return matches.length === 1 ? publicContentHref(matches[0]!, site) || undefined : undefined;
    });
  } catch {
    return json({ error: 'Markdown 或 YAML Frontmatter 无法解析，请检查文件格式。' }, 422);
  }

  if (isBatch) {
    const fingerprint = importFingerprint(text);
    const batch = batchPreview(rt.repo, preview, fingerprint);
    if (mode === 'batch') return json(batch);
    if (batch.existing) return json({ status: 'skipped', existing: batch.existing });
    let fields;
    try {
      fields = validateBatchFields(params, site.timezone);
    } catch (error) {
      return json({ error: (error as Error).message }, 422);
    }
    try {
      const item = await rt.repo.create('post', {
        title: preview.title, slug: fields.slug, draft: true, body: preview.body, description: preview.description,
        categories: preview.categories, tags: preview.tags, toc: preview.toc, cover: preview.cover,
      }, { aliases: fields.aliases, publishedAt: fields.date || undefined, comments: preview.comments, digest: fingerprint });
      return json({ status: 'created', id: item.id }, 201);
    } catch (error) {
      if (error instanceof DuplicateMarkdownImport) return json({ status: 'skipped', existing: importMatch(error.item) });
      if (error instanceof RepoError) {
        const conflicts = new Set([fields.slug, ...fields.aliases]);
        const takenPaths = rt.repo.all('post').flatMap((item) => [item.meta.slug, ...(item.meta.aliases ?? [])])
          .filter((path): path is string => path !== undefined && conflicts.has(path));
        if (takenPaths.length) return json({ error: 'slug 或历史别名已被占用，请修改后重试。', takenPaths }, 409);
        return json({ error: error.message }, 422);
      }
      return json({ error: '草稿保存失败，请稍后重试。' }, 500);
    }
  }

  const currentId = params.get('id');
  const collisions = posts.some((item) => item.id !== currentId &&
    [item.meta.slug, ...(item.meta.aliases ?? [])].some((path) => path && (path === preview.slug || preview.aliases.includes(path))));
  if (collisions) preview.warnings.push('建议的 slug 或历史别名与现有文章冲突。请调整地址。');
  else if (posts.some((item) => item.id !== currentId && item.meta.title === preview.title)) {
    preview.warnings.push('已有同名文章，请确认是否需要新建。');
  }
  return json(preview);
};
