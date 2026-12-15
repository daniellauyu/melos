import YAML from 'yaml';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import { idPattern, postInputSchema, postPatchSchema } from '../src/schema';
import { pageInputSchema, pagePatchSchema } from '../src/schema/page-api';
import { parseDocument, serializeDocument } from '../src/store/frontmatter';
import { sha256Hex } from '../src/utils/security';
import { stableStringify } from '../src/utils/ulid';
import { CliError, connection, request, type Options } from './client';

export interface PostOptions extends Options {
  file?: string;
  settingsFile?: string;
  settings?: Partial<z.input<typeof postPatchSchema>>;
  markdown?: string;
  title?: string;
  slug?: string;
  description?: string;
  cover?: string;
  seoDescription?: string;
  seoOgImage?: string;
  category?: string[];
  tag?: string[];
  publish?: boolean;
  draft?: boolean;
  dryRun?: boolean;
  raw?: boolean;
  ifMatch?: string;
  idempotencyKey?: string;
  status?: string;
  page?: string;
  limit?: string;
  yes?: boolean;
}

export interface CommandResult {
  data: unknown;
  meta?: { etag?: string; replayed?: boolean };
  text?: string;
  exitCode?: number;
}

const etagPattern = /^"[a-f0-9]{32}"$/u;
const postFields = ['title', 'slug', 'description', 'categories', 'tags', 'cover', 'pinned', 'toc', 'banner', 'copyright', 'comments', 'publishedAt', 'seo', 'template', 'metadata'] as const;

export async function readInput(file: string, max = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    if (file === '-' && process.stdin.isTTY) throw new CliError('请通过文件或管道提供内容。');
    for await (const chunk of (file === '-' ? process.stdin : createReadStream(file))) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > max) throw new CliError('输入文件超过大小限制。');
      chunks.push(bytes);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('无法读取输入，请确认文件存在且采用 UTF-8 编码。');
  }
}

function document(text: string) {
  const normalized = text.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized };
  try { return parseDocument(normalized); }
  catch { throw new CliError('Markdown Frontmatter 无效，请检查 YAML 与分隔线。'); }
}

function validation<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new CliError(`${issue?.path.join('.') || '文章'}：${issue?.message ?? '校验失败'}`, 'validation_error');
}

function createSlug(title: string): string {
  const ascii = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 82).replace(/-$/u, '');
  return ascii || `post-${sha256Hex(title).slice(0, 12)}`;
}

const pageFields = ['title', 'slug', 'description', 'toc', 'seo', 'comments'] as const;

async function prepare(options: PostOptions, creating: boolean, kind: 'post' | 'page') {
  if (options.file === '-' && options.settingsFile === '-') throw new CliError('Markdown 与设置只能有一项通过标准输入读取。');
  const input = options.markdown !== undefined ? document(options.markdown)
    : options.file === undefined ? undefined : document(await readInput(options.file));
  const settings = options.settingsFile === undefined ? undefined : await readInput(options.settingsFile);
  let settingsMeta: unknown;
  if (settings !== undefined) {
    try { settingsMeta = YAML.parse(settings, { schema: 'core', maxAliasCount: 0 }); }
    catch { throw new CliError('文章设置文件的 YAML 无效。'); }
    if (!settingsMeta || typeof settingsMeta !== 'object' || Array.isArray(settingsMeta)) throw new CliError('文章设置文件须为 YAML 键值对象。');
  }
  const rawMeta: Record<string, unknown> = { ...input?.meta, ...(settingsMeta as Record<string, unknown> | undefined), ...options.settings };
  const metadata = kind === 'post' ? postFields : pageFields;
  const fields = Object.fromEntries(metadata.filter((field) => rawMeta[field] !== undefined).map((field) => [field, rawMeta[field]]));
    if (options.title !== undefined) fields.title = options.title;
    if (options.slug !== undefined) fields.slug = options.slug;
    if (options.description !== undefined) fields.description = options.description;
    if (options.cover !== undefined && kind === 'post') fields.cover = options.cover;
    if (options.seoDescription !== undefined || options.seoOgImage !== undefined) {
      const prevSeo = typeof fields.seo === 'object' && fields.seo && !Array.isArray(fields.seo)
        ? (fields.seo as Record<string, unknown>)
        : {};
      fields.seo = {
        ...prevSeo,
        ...(options.seoDescription !== undefined && { description: options.seoDescription }),
        ...(options.seoOgImage !== undefined && { ogImage: options.seoOgImage }),
      };
    }
    if (options.category) fields.categories = options.category;
  if (options.tag) fields.tags = options.tag;
  if (options.publish && options.draft) throw new CliError('--publish 和 --draft 不能同时使用。');
  if (input) fields.body = input.body;
  // 文件里的旧发布状态不触发公开发布，发布状态仅受显式参数控制。
  if (options.publish || options.draft || creating) fields.draft = !options.publish;
  if (creating) {
    fields.title ??= input?.body.match(/^#[ \t]+([^\n]+)$/mu)?.[1]?.trim();
    if (typeof fields.title === 'string') fields.slug ??= createSlug(fields.title);
  }
  const schema = kind === 'post' ? (creating ? postInputSchema : postPatchSchema)
    : (creating ? pageInputSchema : pagePatchSchema);
  const body = validation(schema as z.ZodType<z.infer<typeof postPatchSchema>>, fields);
  return { body, rawMeta };
}

const outputPost = z.object({
  id: z.string(), title: z.string(), slug: z.string(), url: z.string(), draft: z.boolean(), body: z.string(), etag: z.string(),
}).loose();
const outputList = z.object({ items: z.array(outputPost), total: z.number(), page: z.number(), limit: z.number() });

function parsedResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new CliError('站点返回的文章数据格式无效。', 'invalid_response', 1);
  return result.data;
}

function publicationLabel(item: { draft: boolean; publishedAt?: unknown }) {
  if (item.draft) return '草稿';
  return typeof item.publishedAt === 'string' && Date.parse(item.publishedAt) > Date.now() ? '定时发布' : '已发布';
}

function resultPost(res: Awaited<ReturnType<typeof request>>): CommandResult {
  const post = parsedResponse(outputPost, res.data);
  return {
    data: post,
    meta: { etag: res.etag ?? post.etag, ...(res.replayed && { replayed: true }) },
    text: `${publicationLabel(post)} · ${post.title}\n${post.id}\n${publicationLabel(post) !== '已发布' ? '' : `${post.url}\n`}ETag ${res.etag ?? post.etag}`,
  };
}

export async function runPost(command: string, args: string[], options: PostOptions, kind: 'post' | 'page' = 'post'): Promise<CommandResult> {
  const posts = `/api/v1/${kind}s`;
  const createFields = kind === 'post' ? postFields : pageFields;
  if (command === 'list') {
    if (args.length) throw new CliError('post list 不接受文章 ID。');
    const status = options.status ?? 'all';
    if (!['all', 'draft', 'scheduled', 'published'].includes(status)) throw new CliError('--status 仅支持 all、draft、scheduled、published。');
    const page = Number(options.page ?? 1);
    const limit = Number(options.limit ?? 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new CliError('--page 须为正整数，--limit 须为 1–50。');
    }
    const conn = await connection(options);
    const query = new URLSearchParams({ status, page: String(page), limit: String(limit) });
    const list = parsedResponse(outputList, (await request(conn.url, `${posts}?${query}`, conn)).data);
    const items = list.items.map(({ body: _body, ...item }) => item);
    return {
      data: { ...list, items },
      text: items.length ? items.map((item) => `${item.id}  ${publicationLabel(item)}  ${item.title}`).join('\n') : '暂无匹配文章。',
    };
  }

  if (command === 'create') {
    if (args.length > 1 || (args.length && options.file !== undefined)) throw new CliError('请只指定一个 Markdown 文件。');
    const { body } = await prepare({ ...options, file: options.file ?? args[0] }, true, kind);
    const idempotencyKey = options.idempotencyKey ?? sha256Hex(stableStringify(body));
    if (!/^[A-Za-z0-9_-]{8,128}$/u.test(idempotencyKey)) throw new CliError('--idempotency-key 需要 8–128 位字母、数字、下划线或连字符。');
    if (options.dryRun) return { data: { method: 'POST', path: posts, body, idempotencyKey }, text: `预演 · ${body.draft ? '保存草稿' : '发布文章'} · ${body.title}` };
    const conn = await connection(options);
    return resultPost(await request(conn.url, posts, { ...conn, method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey } }));
  }

  const id = args[0];
  if (!id || args.length !== 1 || !idPattern(kind).test(id)) throw new CliError('请提供 post list 或 post create 返回的文章 ID。');
  const route = `${posts}/${id}`;
  if (command === 'get') {
    const conn = await connection(options);
    const res = await request(conn.url, route, conn);
    const result = resultPost(res);
    if (!options.raw) return result;
    const post = parsedResponse(outputPost, res.data);
    const meta = Object.fromEntries(createFields.filter((field) => post[field] != null).map((field) => [field, post[field]]));
    const markdown = serializeDocument({ ...meta, id, etag: res.etag ?? post.etag, draft: post.draft }, post.body);
    return { ...result, data: { id, markdown }, text: markdown.trimEnd() };
  }

  if (command === 'delete') {
    if (!options.yes && !options.dryRun) throw new CliError('删除内容须显式提供 --yes。');
    if (options.dryRun) return { data: { method: 'DELETE', path: route }, text: `预演 · 删除 ${id}` };
    const conn = await connection(options);
    await request(conn.url, route, { ...conn, method: 'DELETE', headers: { 'If-Match': await matchVersion(conn, route, options.ifMatch) } });
    return { data: { id, deleted: true }, text: `已删除 ${id}` };
  }

  const prepared = command === 'update' ? await prepare(options, false, kind)
    : { body: { draft: command === 'unpublish' }, rawMeta: {} };
  if (prepared.rawMeta.id !== undefined && prepared.rawMeta.id !== id) throw new CliError('文件中的文章 ID 与目标不一致。');
  if (!Object.keys(prepared.body).length) throw new CliError('请至少指定一个更新字段或 Markdown 文件。');
  const rawEtag = options.ifMatch ?? prepared.rawMeta.etag;
  if (rawEtag !== undefined && (typeof rawEtag !== 'string' || !etagPattern.test(rawEtag))) {
    throw new CliError('--if-match 或 Frontmatter etag 须使用服务返回的完整 ETag（包括双引号）。');
  }
  if (options.dryRun) return { data: { method: 'PATCH', path: route, body: prepared.body, etag: rawEtag }, text: `预演 · ${command} · ${id}` };
  const conn = await connection(options);
  const etag = await matchVersion(conn, route, rawEtag);
  return resultPost(await request(conn.url, route, { ...conn, method: 'PATCH', body: prepared.body, headers: { 'If-Match': etag } }));
}

export async function matchVersion(conn: Awaited<ReturnType<typeof connection>>, route: string, supplied?: string) {
  const etag = supplied ?? (await request(conn.url, route, conn)).etag;
  if (!etag || !etagPattern.test(etag)) throw new CliError('需要有效的 ETag，请使用服务返回的完整值（含双引号）。');
  return etag;
}
