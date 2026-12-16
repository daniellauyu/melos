import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { CliError, siteUrl, type Options } from './client';
import { runExtra } from './extra';
import { runPost, type CommandResult } from './posts';
import { accessLogBaseFilters } from '../src/schema/access-logs';
import { analyticsReportFilters } from '../src/schema/analytics-report';
import { siteSettingsPatchSchema } from '../src/schema/site-settings';
import { seoMetaPatchSchema } from '../src/schema';
import { commentStatusSchema, commentTargetSchema } from '../src/schema/comments';

declare const __MELOS_CLI_BUNDLED__: boolean | undefined;

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const id = z.string();
const etag = z.string().describe('get 返回的完整 ETag（含引号）');

function tool<S extends z.ZodType>(description: string, schema: S, call: (input: z.infer<S>) => Promise<CommandResult>) {
  return {
    description, inputSchema: z.toJSONSchema(schema),
    call: async (input: unknown) => call(schema.parse(input ?? {})),
  };
}

function enabledTools(options: Options) {
  const listing = z.object({ status: z.enum(['all', 'draft', 'scheduled', 'published']).optional(),
    page: z.number().int().positive().optional(), limit: z.number().int().min(1).max(50).optional() });
  const list = ({ status, page, limit }: z.infer<typeof listing>, kind: 'post' | 'page') => runPost('list', [], {
    ...options, status, page: page?.toString(), limit: limit?.toString(),
  }, kind);
  const create = z.object({ markdown: z.string().max(200000), title: z.string().optional(), slug: z.string().optional(),
    description: z.string().optional(), cover: z.string().optional(), seo: seoMetaPatchSchema.optional(),
    publish: z.boolean().optional().describe('默认草稿。只在用户要求公开时传 true。'), idempotencyKey: z.string().optional() });
  const edit = z.object({ id, etag, markdown: z.string().max(200000).optional(), title: z.string().optional(), slug: z.string().optional() });
  return {
    post_list: tool('查询文章和文章 ID', listing, (input) => list(input, 'post')),
    post_get: tool('读取文章正文和并发更新所需的 ETag', z.object({ id }), (input) => runPost('get', [input.id], options)),
    post_create: tool('从 Markdown 创建文章，默认草稿', create, ({ seo, description, cover, ...input }) => runPost('create', [], {
      ...options, ...input, settings: { ...(seo !== undefined && { seo }), ...(description !== undefined && { description }), ...(cover !== undefined && { cover }) },
    })),
    post_update: tool('凭已读取的 ETag 局部更新文章及 SEO', edit.extend({
      description: z.string().optional(), cover: z.string().optional(), seo: seoMetaPatchSchema.nullable().optional(), dryRun: z.boolean().optional(),
    }), ({ id, etag, seo, description, cover, ...input }) => runPost('update', [id], { ...options, ...input, ifMatch: etag,
      settings: { ...(seo !== undefined && { seo }), ...(description !== undefined && { description }), ...(cover !== undefined && { cover }) } })),
    post_publish: tool('公开已有文章草稿', z.object({ id, etag }), (input) => runPost('publish', [input.id], { ...options, ifMatch: input.etag })),
    post_unpublish: tool('撤回文章为草稿', z.object({ id, etag }), (input) => runPost('unpublish', [input.id], { ...options, ifMatch: input.etag })),
    page_list: tool('查询独立页面', listing, (input) => list(input, 'page')),
    page_get: tool('读取独立页面正文和 ETag', z.object({ id }), (input) => runPost('get', [input.id], options, 'page')),
    page_create: tool('从 Markdown 创建独立页面，默认草稿', create, (input) => runPost('create', [], { ...options, ...input }, 'page')),
    page_update: tool('凭 ETag 更新独立页面', edit, ({ id, etag, ...input }) => runPost('update', [id], { ...options, ...input, ifMatch: etag }, 'page')),
    page_publish: tool('公开已有独立页面草稿', z.object({ id, etag }), (input) => runPost('publish', [input.id], { ...options, ifMatch: input.etag }, 'page')),
    moment_list: tool('查询动态', listing, ({ status, page, limit }) => runExtra('moment', 'list', [], {
      ...options, status, page: page?.toString(), limit: limit?.toString(),
    })),
    moment_get: tool('读取动态正文和 ETag', z.object({ id }), (input) => runExtra('moment', 'get', [input.id], options)),
    moment_create: tool('创建动态，默认草稿', z.object({ content: z.string(), publish: z.boolean().optional() }),
      (input) => runExtra('moment', 'create', [input.content], { ...options, publish: input.publish })),
    moment_publish: tool('公开已有动态草稿', z.object({ id, etag }),
      (input) => runExtra('moment', 'publish', [input.id], { ...options, ifMatch: input.etag })),
    moment_unpublish: tool('将已发布的动态撤回草稿', z.object({ id, etag }),
      (input) => runExtra('moment', 'unpublish', [input.id], { ...options, ifMatch: input.etag })),
    moment_update: tool('凭 ETag 更新动态内容、图片或标签', z.object({
      id, etag, content: z.string().optional(), images: z.array(z.string()).optional(), tags: z.array(z.string()).optional(), dryRun: z.boolean().optional(),
    }), ({ id, etag, content, images, tags, dryRun }) => runExtra('moment', 'update', content === undefined ? [id] : [id, content], {
      ...options, ifMatch: etag, image: images, tag: tags, dryRun,
    })),
    moment_delete: tool('凭 ETag 删除动态。仅在用户确认删除后设置 yes 为 true', z.object({
      id, etag, yes: z.boolean().optional(), dryRun: z.boolean().optional(),
    }), ({ id, etag, yes, dryRun }) => runExtra('moment', 'delete', [id], { ...options, ifMatch: etag, yes, dryRun })),
    site_get: tool('读取站点设置和 ETag', z.object({}), () => runExtra('site', 'get', [], options)),
    site_set: tool('凭 ETag 局部更新站点设置，使用 dryRun 预演', z.object({
      etag, patch: siteSettingsPatchSchema, dryRun: z.boolean().optional(),
    }), ({ etag, patch, dryRun }) => runExtra('site', 'set', [], { ...options, ifMatch: etag, sitePatch: patch, dryRun })),
    announcement_get: tool('读取站点公告的已发布版本、草稿与 ETag', z.object({}), () => runExtra('announcement', 'get', [], options)),
    announcement_save: tool('保存公告草稿', z.object({ text: z.string(), etag, dryRun: z.boolean().optional() }),
      ({ text, etag, dryRun }) => runExtra('announcement', 'save', [text], { ...options, ifMatch: etag, dryRun })),
    announcement_change: tool('发布、撤回或删除公告；删除前须经用户确认', z.object({
      action: z.enum(['publish', 'withdraw', 'delete']), etag, dryRun: z.boolean().optional(), yes: z.boolean().optional(),
    }), ({ action, etag, dryRun, yes }) => runExtra('announcement', action, [], { ...options, ifMatch: etag, dryRun, yes })),
    comment_list: tool('查询授权范围内的评论', z.object({
      target: commentTargetSchema.optional(), status: z.union([commentStatusSchema, z.literal('all')]).optional(),
      query: z.string().optional(), page: z.int().positive().optional(), limit: z.int().min(1).max(50).optional(),
    }), ({ target, status, query, page, limit }) => runExtra('comment', 'list', [], { ...options, target, status, query,
      page: page?.toString(), limit: limit?.toString() })),
    analytics_summary: tool('读取指定周期的访问统计与埋点汇总', z.object({
      range: z.enum(['7', '30', '90', '365']).optional(),
    }), ({ range }) => runExtra('analytics', 'summary', [], { ...options, range })),
    analytics_logs: tool('查询站点访问日志明细（含 IP、归属地、User-Agent、策略规则与真实路径，须有管理权限；日期按 UTC，传 redact: true 可脱敏）',
      accessLogBaseFilters.extend({ redact: z.boolean().optional() }).refine(({ from, to }) => !from || !to || from <= to, { message: '结束日期不能早于开始日期。' }),
      ({ redact, ...logFilters }) => runExtra('analytics', 'logs', [], { ...options, logFilters, logRedact: redact })),
    analytics_report: tool('按站点时区、页面、来源、设备或事件读取运营报表', analyticsReportFilters,
      (reportFilters) => runExtra('analytics', 'report', [], { ...options, reportFilters })),
    security_get: tool('读取当前访问策略、IP 白名单与黑名单（含 ETag，须有管理权限）', z.object({}),
      () => runExtra('security', 'get', [], options)),
    security_hits: tool('查询访问策略与爬虫规则命中汇总（各规则 observe/limit/block 计数）及命中明细（含 IP、归属地、User-Agent、规则与真实路径，日期按站点时区，须有管理权限）',
      accessLogBaseFilters.omit({ path: true, minMs: true }).refine(({ from, to }) => !from || !to || from <= to, { message: '结束日期不能早于开始日期。' }),
      (logFilters) => runExtra('security', 'hits', [], { ...options, logFilters })),
    security_block_ip: tool('将一个或多个 IP / IPv4 CIDR 网段加入黑名单（命中直接返回 403），支持 dryRun 预演', z.object({
      ips: z.array(z.string().min(1)).min(1).max(100), etag: z.string().min(1).optional(), dryRun: z.boolean().optional(),
    }), ({ ips, etag, dryRun }) => runExtra('security', 'block', ips, { ...options, ifMatch: etag, dryRun })),
    security_unblock_ip: tool('从黑名单移除一个或多个 IP / CIDR 网段，支持 dryRun 预演', z.object({
      ips: z.array(z.string().min(1)).min(1).max(100), etag: z.string().min(1).optional(), dryRun: z.boolean().optional(),
    }), ({ ips, etag, dryRun }) => runExtra('security', 'unblock', ips, { ...options, ifMatch: etag, dryRun })),
    seo_push_status: tool('读取百度推送与 IndexNow 配置状态及最近推送记录（须有管理权限）', z.object({}),
      () => runExtra('seo', 'status', [], options)),
    seo_keywords: tool('读取搜索引擎着陆页排行、文章关联关键词及 Bing 站长真实搜索词（须有管理权限）', z.object({
      range: z.number().int().min(1).max(365).optional(),
    }), ({ range }) => runExtra('seo', 'keywords', [], { ...options, range: range?.toString() })),
    seo_push: tool('向百度或 IndexNow 主动推送指定文章 ID 或全站已发布内容，支持仅推送未推过的文章（unpushed + limit）和 dryRun 预演', z.object({
      ids: z.array(z.string().min(1)).optional(),
      all: z.boolean().optional(),
      unpushed: z.boolean().optional(),
      limit: z.number().int().min(1).max(2000).optional(),
      engines: z.array(z.enum(['baidu', 'indexnow'])).optional(),
      dryRun: z.boolean().optional(),
    }), ({ ids, all, unpushed, limit, engines, dryRun }) => runExtra('seo', 'push', ids ?? [], { ...options, all, unpushed, limit: limit?.toString(), engine: engines, dryRun })),
    taxonomy_list: tool('读取站点已有分类和标签', z.object({}), () => runExtra('taxonomy', 'list', [], options)),
  };
}

export function mcpConfig(client: string | undefined, options: Options): CommandResult {
  const entry = typeof __MELOS_CLI_BUNDLED__ === 'boolean' && __MELOS_CLI_BUNDLED__
    ? fileURLToPath(import.meta.url)
    : fileURLToPath(new URL('./melos.mjs', import.meta.url));
  const args = [entry, 'mcp'];
  if (options.profile) args.push('--profile', options.profile);
  if (options.url) args.push('--server', siteUrl(options.url));
  if (options.timeout) args.push('--timeout', options.timeout);
  const server = { command: process.execPath, args };
  if (client === 'codex') return { data: server, text: `[mcp_servers.melos]\ncommand = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(args)}` };
  if (client === 'cursor' || client === 'claude' || client === 'claude-desktop' || client === 'json') {
    const data = { mcpServers: { melos: server } };
    return { data, text: JSON.stringify(data, null, 2) };
  }
  throw new CliError('mcp config 支持 codex、cursor、claude、claude-desktop 或 json。');
}

export async function serveMcp(options: Options, version: string): Promise<void> {
  const tools = enabledTools(options);
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  const respond = (id: string | number | null, value: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...value }) + '\n');
  for await (const line of input) {
    let message;
    try { message = JSON.parse(line); } catch {
      respond(null, { error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    const id = typeof message?.id === 'string' || typeof message?.id === 'number' ? message.id : null;
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      respond(id, { error: { code: -32600, message: 'Invalid request' } });
      continue;
    }
    if (!Object.hasOwn(message, 'id')) continue;
    if (message.method === 'initialize') {
      const offered = message.params?.protocolVersion;
      respond(id, { result: { protocolVersion: versions.includes(offered) ? offered : versions[0],
        capabilities: { tools: {} }, serverInfo: { name: 'melos', version } } });
    } else if (message.method === 'ping') {
      respond(id, { result: {} });
    } else if (message.method === 'tools/list') {
      respond(id, { result: { tools: Object.entries(tools).map(([name, { description, inputSchema }]) =>
        ({ name, description, inputSchema })) } });
    } else if (message.method === 'tools/call') {
      const name = message.params?.name;
      if (typeof name !== 'string' || !Object.hasOwn(tools, name)) {
        respond(id, { error: { code: -32602, message: 'Unknown tool' } });
        continue;
      }
      try {
        const result = await tools[name as keyof typeof tools].call(message.params?.arguments);
        const data = { data: result.data, ...(result.meta && { meta: result.meta }) };
        respond(id, { result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data } });
      } catch (error) {
        const detail = error instanceof CliError ? { code: error.code, message: error.message }
          : error instanceof z.ZodError ? { code: 'validation_error', message: '工具参数无效。' }
          : { code: 'internal_error', message: 'Melos 工具调用失败。' };
        respond(id, { result: { isError: true, content: [{ type: 'text', text: JSON.stringify(detail) }] } });
      }
    } else {
      respond(id, { error: { code: -32601, message: 'Method not found' } });
    }
  }
}
