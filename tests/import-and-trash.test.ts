import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { importDate, parseMarkdownImport } from '../src/services/markdown-import';
import { ContentRepo } from '../src/store/repo';

const today = Date.parse('2026-12-07T00:00:00Z');
let dir: string | undefined;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it('解析 Obsidian 元数据并保留无法转换的正文', () => {
  const source = [
    '---', 'title: 测试文章', 'date: 2024-08-07 09:19', 'alias: /legacy/',
    'tags: [Astro, Astro]', 'categories: [笔记]', 'toc: false', 'comments: true',
    'thumbnail: https://example.com/x.png', '---', '',
    '[[已知|笔记]] [[未找到]] ![[image.png]]',
    '`[[已知]]`', '', '```md', '[[已知]]', '```',
  ].join('\r\n');
  const result = parseMarkdownImport(source, 'sample.md', 'Asia/Shanghai', (name) =>
    name === '已知' ? '/posts/known' : undefined, today);
  expect(result).toMatchObject({
    title: '测试文章', slug: 'sample', publishedAt: '2024-08-07T01:19:00.000Z',
    aliases: ['legacy'], tags: ['Astro'], categories: ['笔记'], toc: 'hide', comments: 'show',
    cover: 'https://example.com/x.png',
  });
  expect(result.body).toContain('[笔记](/posts/known) [[未找到]] ![[image.png]]');
  expect(result.body).toContain('`[[已知]]`');
  expect(result.body).toContain('```md\n[[已知]]\n```');
  expect(result.warnings).toHaveLength(2);
  expect(parseMarkdownImport('# 首标题\n\n正文', 'draft.md', 'Asia/Shanghai').title).toBe('首标题');
});

it('兼容 Obsidian 列表的 Tab 缩进并保留正文缩进', () => {
  const result = parseMarkdownImport('---\ntags:\n\t- 笔记\n---\n\n\t代码', 'draft.md', 'Asia/Shanghai');
  expect(result.tags).toEqual(['笔记']);
  expect(result.body).toBe('\t代码');
  expect(result.warnings[0]).toContain('Tab');
});

it('保留显式偏移，拒绝无效日期和夏令时歧义', () => {
  expect(importDate('2024-08-07T09:00:00+0800', 'Asia/Tokyo')).toBe('2024-08-07T09:00:00+08:00');
  expect(importDate('2024-08-07', 'Asia/Shanghai')).toBe('2024-08-06T16:00:00.000Z');
  expect(importDate('2024-02-30 12:00', 'Asia/Shanghai')).toBe('');
  expect(importDate('2024-11-03 01:30', 'America/New_York')).toBe('');
});

it('导入草稿保留候选日期，发布后转为正式公开日期', async () => {
  dir = await mkdtemp(join(tmpdir(), 'melos-import-test-'));
  await writeFile(join(dir, 'site.yml'), JSON.stringify({
    title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {},
  }));
  const repo = new ContentRepo(dir, () => today);
  await repo.load();
  const publishedAt = '2024-06-01T09:00:00+08:00';
  const post = await repo.create('post', { title: '导入', slug: 'imported', draft: true, body: '正文' },
    { aliases: ['legacy'], publishedAt, comments: 'hide' });
  expect(repo.published('post')).toEqual([]);
  expect(post.meta).toMatchObject({ publishedAt: null, importedPublishedAt: publishedAt, comments: 'hide' });
  const reloaded = new ContentRepo(dir, () => today);
  await reloaded.load();
  const released = await reloaded.update('post', post.id, { draft: false });
  expect(released.meta.publishedAt).toBe(publishedAt);
  expect(released.meta.importedPublishedAt).toBeUndefined();
  expect(reloaded.findBySlug('post', 'legacy')?.item.id).toBe(post.id);
});

it('回收状态可跨重启恢复，旧版本和 slug 冲突不能覆盖现有内容', async () => {
  dir = await mkdtemp(join(tmpdir(), 'melos-trash-test-'));
  await writeFile(join(dir, 'site.yml'), JSON.stringify({
    title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {},
  }));
  const repo = new ContentRepo(dir, () => today);
  await repo.load();
  const post = await repo.create('post', { title: '原文', slug: 'first', draft: false, body: '正文' });
  await expect(repo.moveToTrash('post', post.id, '"stale"')).rejects.toMatchObject({ code: 'precondition_failed' });
  await repo.moveToTrash('post', post.id, post.etag);
  expect(repo.get('post', post.id)).toBeUndefined();
  expect(repo.findBySlug('post', 'first')).toBeUndefined();
  expect(await readFile(post.file, 'utf8')).toContain('trashedAt');
  const reloaded = new ContentRepo(dir, () => today);
  await reloaded.load();
  const recycled = reloaded.trashed('post')[0]!;
  await expect(reloaded.remove('post', post.id)).rejects.toMatchObject({ code: 'not_found' });
  const replacement = await reloaded.create('post', { title: '新文', slug: 'first', draft: false, body: '' });
  await expect(reloaded.restore('post', post.id, recycled.etag)).rejects.toMatchObject({ code: 'validation_error' });
  await reloaded.remove('post', replacement.id, { ifMatch: replacement.etag });
  await reloaded.restore('post', post.id, recycled.etag);
  expect(reloaded.published('post').map((item) => item.id)).toEqual([post.id]);
  const restored = reloaded.get('post', post.id)!;
  await reloaded.moveToTrash('post', restored.id, restored.etag);
  await reloaded.remove('post', restored.id, { fromTrash: true, ifMatch: reloaded.trashed('post')[0]!.etag });
  await expect(readFile(post.file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('批量导入在并发提交和重启后能识别同一来源，包括回收站', async () => {
  dir = await mkdtemp(join(tmpdir(), 'melos-batch-import-'));
  await writeFile(join(dir, 'site.yml'), JSON.stringify({
    title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {},
  }));
  const repo = new ContentRepo(dir, () => today);
  await repo.load();
  const { batchPreview, importFingerprint } = await import('../src/services/batch-markdown-import');
  const markdown = '# 本地笔记\n正文';
  const digest = importFingerprint(markdown);
  const preview = parseMarkdownImport(markdown, '本地笔记.md', 'Asia/Shanghai');
  const plan = batchPreview(repo, preview, digest);
  expect(plan.slug).toBe(`post-${digest.slice(0, 12)}`);
  expect(importFingerprint(markdown.replace('\n', '\r\n'))).toBe(digest);
  const create = () => repo.create('post', { title: plan.title, body: preview.body, draft: true, slug: plan.slug },
    { aliases: [], digest });
  const results = await Promise.allSettled([create(), create()]);
  expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
  const saved = repo.all('post')[0]!;
  await repo.moveToTrash('post', saved.id, saved.etag);
  const reopened = new ContentRepo(dir, () => today);
  await reopened.load();
  expect(batchPreview(reopened, preview, digest).existing).toEqual({ id: saved.id, trashed: true });
  expect(reopened.all('post')).toHaveLength(0);
});

it('Frontmatter 列表混用 Tab 与 8 空格缩进时仍能正确拆分标签和分类', () => {
  const source = [
    '---',
    'title: 混排测试',
    'tags:',
    '\t- 四月',
    '        - 花粥',
    '        - 健康',
    'categories:',
    '\t- 随笔',
    '---',
    '正文',
  ].join('\n');
  const parsed = parseMarkdownImport(source, 'mixed-indent.md', 'Asia/Shanghai');
  expect(parsed.tags).toEqual(['四月', '花粥', '健康']);
  expect(parsed.categories).toEqual(['随笔']);
});
