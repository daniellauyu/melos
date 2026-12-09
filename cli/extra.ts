import { link, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { resolvePaths } from '../src/config';
import { atomicWrite } from '../src/store/fs';
import { idPattern, momentCreateSchema, momentPatchSchema } from '../src/schema';
import { commentIdSchema, commentStatusSchema, commentTargetSchema } from '../src/schema/comments';
import { sha256Hex } from '../src/utils/security';
import { stableStringify } from '../src/utils/ulid';
import { CliError, connection, request } from './client';
import { matchVersion, readInput, type CommandResult, type PostOptions } from './posts';

export interface ExtraOptions extends PostOptions {
  image?: string[];
  slogan?: string;
  description?: string;
  range?: string;
  target?: string;
}

function output(result: Awaited<ReturnType<typeof request>>): CommandResult {
  return { data: result.data, meta: { ...(result.etag && { etag: result.etag }), ...(result.replayed && { replayed: true }) },
    text: JSON.stringify(result.data, null, 2) };
}

function paged(options: PostOptions) {
  const page = Number(options.page ?? 1), limit = Number(options.limit ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new CliError('--page 须为正整数，--limit 须为 1–50。');
  }
  return new URLSearchParams({ page: String(page), limit: String(limit) });
}

export async function runExtra(group: string, command: string, args: string[], options: ExtraOptions): Promise<CommandResult> {
  const [first, ...rest] = args;
  const affirm = () => {
    if (!options.yes && !options.dryRun) throw new CliError('请显式提供 --yes 确认操作。');
  };

  if (group === 'backup') {
    const { exportContent, restoreContent } = await import('../src/store/backup');
    if (!first || rest.length !== (command === 'restore' ? 1 : 0)) throw new CliError('请提供备份文件路径，恢复时还需要新目录。');
    const file = path.resolve(first);
    if (command === 'export') {
      const data = await exportContent(resolvePaths().contentDir);
      const staging = await mkdtemp(path.join(path.dirname(file), '.melos-backup-'));
      try {
        const temporary = path.join(staging, 'archive');
        await atomicWrite(temporary, data, 0o600);
        await link(temporary, file).catch(() => { throw new CliError('无法新建备份文件，请检查目标路径且勿覆盖已有文件。'); });
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
      return { data: { file, bytes: data.length }, text: `备份已保存到 ${file}` };
    }
    affirm();
    const destination = path.resolve(rest[0]!);
    const content = resolvePaths().contentDir;
    const relative = path.relative(content, destination);
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new CliError('请选择当前 CONTENT_DIR 之外的新目录。');
    }
    if ((await stat(file)).size > 60 * 1024 * 1024) throw new CliError('备份压缩包超过 60 MB。');
    const files = await restoreContent(await readFile(file), destination);
    return { data: { destination, files }, text: `已恢复 ${files} 个文件到 ${destination}` };
  }

  if (group === 'media') {
    if (!first || rest.length) throw new CliError('请指定一个本机图片文件。');
    const conn = await connection(options);
    if ((await stat(first)).size > 50 * 1024 * 1024) throw new CliError('本机图片超过 50 MB。');
    const form = new FormData();
    form.append('image', new Blob([await readFile(first)]), path.basename(first));
    const result = await request(conn.url, '/api/v1/media/upload', { ...conn, method: 'POST', form });
    const uploaded = z.object({ url: z.url() }).safeParse(result.data);
    if (!uploaded.success) throw new CliError('站点未返回可用的图片地址。', 'invalid_response', 1);
    return { data: uploaded.data, text: uploaded.data.url };
  }

  if (group === 'site') {
    const body = command === 'theme' ? { theme: first } : { title: options.title, slogan: options.slogan, description: options.description };
    if (command === 'theme' ? !first || rest.length : args.length) throw new CliError('站点命令参数无效。');
    if (command !== 'get' && Object.values(body).every((value) => value === undefined)) throw new CliError('请指定至少一个站点字段。');
    const route = '/api/v1/site';
    if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: '预演 · 修改站点设置' };
    const conn = await connection(options);
    if (command === 'get') return output(await request(conn.url, route, conn));
    const etag = await matchVersion(conn, route, options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
  }

  if (group === 'taxonomy' || group === 'analytics') {
    if (args.length) throw new CliError('此命令不接受位置参数。');
    const range = options.range ?? '30';
    if (group === 'analytics' && !['7', '30', '90', '365'].includes(range)) throw new CliError('--range 须为 7、30、90 或 365。');
    const conn = await connection(options);
    return output(await request(conn.url, group === 'taxonomy' ? '/api/v1/taxonomy' : `/api/v1/analytics?range=${range}`, conn));
  }

  if (group === 'comment') {
    const route = '/api/v1/comments';
    if (command === 'list') {
      if (args.length) throw new CliError('comment list 不接受位置参数。');
      const query = paged(options);
      if (options.target) query.set('target', options.target);
      if (options.status) query.set('status', options.status);
      const conn = await connection(options);
      return output(await request(conn.url, `${route}?${query}`, conn));
    }
    const status = command === 'approve' ? 'approved' : command === 'hide' ? 'pending' : 'removed';
    const id = commentIdSchema.safeParse(first), target = commentTargetSchema.safeParse(options.target);
    if (!id.success || !target.success || rest.length || !options.ifMatch) {
      throw new CliError('审核需要评论 ID、--target 和 comment list 返回的 --if-match。');
    }
    if (command === 'delete') affirm();
    const body = { id: id.data, target: target.data, status: commentStatusSchema.parse(status) };
    if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: '预演 · 审核评论' };
    const conn = await connection(options);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': options.ifMatch } }));
  }

  const route = '/api/v1/moments';
  if (command === 'list') {
    if (args.length) throw new CliError('moment list 不接受位置参数。');
    const conn = await connection(options);
    return output(await request(conn.url, `${route}?${paged(options)}`, conn));
  }
  const creating = command === 'create';
  if (!creating && (!first || !idPattern('moment').test(first))) throw new CliError('请提供动态 ID。');
  if ((command === 'publish' || command === 'unpublish') && rest.length) throw new CliError('只接受一个动态 ID。');
  const target = creating ? route : `${route}/${first}`;
  if (command === 'get' || command === 'delete') {
    if (rest.length) throw new CliError('只接受一个动态 ID。');
    if (command === 'delete') affirm();
    if (options.dryRun) return { data: { method: 'DELETE', path: target }, text: '预演 · 删除动态' };
    const conn = await connection(options);
    if (command === 'get') return output(await request(conn.url, target, conn));
    await request(conn.url, target, { ...conn, method: 'DELETE', headers: { 'If-Match': await matchVersion(conn, target, options.ifMatch) } });
    return { data: { id: first, deleted: true }, text: `已删除 ${first}` };
  }
  const positionalContent = creating ? args : rest;
  if (positionalContent.length > 1 || (options.file !== undefined && positionalContent.length)) throw new CliError('请通过文件或单个参数提供正文。');
  if (options.publish && options.draft) throw new CliError('--publish 和 --draft 不能同时使用。');
  const content = options.file === undefined ? positionalContent[0] : await readInput(options.file);
  const draft = command === 'publish' ? false : command === 'unpublish' ? true
    : creating || options.publish || options.draft ? !options.publish : undefined;
  const input = (creating ? momentCreateSchema : momentPatchSchema).safeParse({
    ...(content !== undefined && { content }), ...(options.image && { images: options.image }),
    ...(options.tag && { tags: options.tag }), ...(draft !== undefined && { draft }),
  });
  if (!input.success) throw new CliError(input.error.issues[0]?.message ?? '动态输入无效。', 'validation_error');
  if (creating && !input.data.content?.trim() && !input.data.images?.length) throw new CliError('动态需要正文或图片。');
  if (!Object.keys(input.data).length) throw new CliError('请至少指定一个更新字段。');
  const body = input.data;
  if (options.dryRun) return { data: { method: creating ? 'POST' : 'PATCH', path: target, body }, text: '预演 · 保存动态' };
  const conn = await connection(options);
  const headers: Record<string, string> = creating ? { 'Idempotency-Key': options.idempotencyKey ?? sha256Hex(stableStringify(body)) }
    : { 'If-Match': await matchVersion(conn, target, options.ifMatch) };
  return output(await request(conn.url, target, { ...conn, method: creating ? 'POST' : 'PATCH', body, headers }));
}
