import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { CliError, siteUrl, type Options } from './client';
import { runExtra } from './extra';
import { runPost, type CommandResult } from './posts';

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
    publish: z.boolean().optional().describe('默认草稿。只在用户要求公开时传 true。'), idempotencyKey: z.string().optional() });
  const edit = z.object({ id, etag, markdown: z.string().max(200000).optional(), title: z.string().optional(), slug: z.string().optional() });
  return {
    post_list: tool('查询文章和文章 ID', listing, (input) => list(input, 'post')),
    post_get: tool('读取文章正文和并发更新所需的 ETag', z.object({ id }), (input) => runPost('get', [input.id], options)),
    post_create: tool('从 Markdown 创建文章，默认草稿', create, (input) => runPost('create', [], { ...options, ...input })),
    post_update: tool('凭已读取的 ETag 更新文章', edit, ({ id, etag, ...input }) => runPost('update', [id], { ...options, ...input, ifMatch: etag })),
    post_publish: tool('公开已有文章草稿', z.object({ id, etag }), (input) => runPost('publish', [input.id], { ...options, ifMatch: input.etag })),
    post_unpublish: tool('撤回文章为草稿', z.object({ id, etag }), (input) => runPost('unpublish', [input.id], { ...options, ifMatch: input.etag })),
    page_list: tool('查询独立页面', listing, (input) => list(input, 'page')),
    page_get: tool('读取独立页面正文和 ETag', z.object({ id }), (input) => runPost('get', [input.id], options, 'page')),
    page_create: tool('从 Markdown 创建独立页面，默认草稿', create, (input) => runPost('create', [], { ...options, ...input }, 'page')),
    page_update: tool('凭 ETag 更新独立页面', edit, ({ id, etag, ...input }) => runPost('update', [id], { ...options, ...input, ifMatch: etag }, 'page')),
    page_publish: tool('公开已有独立页面草稿', z.object({ id, etag }), (input) => runPost('publish', [input.id], { ...options, ifMatch: input.etag }, 'page')),
    moment_list: tool('查询动态', z.object({}), () => runExtra('moment', 'list', [], options)),
    moment_get: tool('读取动态正文和 ETag', z.object({ id }), (input) => runExtra('moment', 'get', [input.id], options)),
    moment_create: tool('创建动态，默认草稿', z.object({ content: z.string(), publish: z.boolean().optional() }),
      (input) => runExtra('moment', 'create', [input.content], { ...options, publish: input.publish })),
    moment_publish: tool('公开已有动态草稿', z.object({ id, etag }),
      (input) => runExtra('moment', 'publish', [input.id], { ...options, ifMatch: input.etag })),
    moment_unpublish: tool('将已发布的动态撤回草稿', z.object({ id, etag }),
      (input) => runExtra('moment', 'unpublish', [input.id], { ...options, ifMatch: input.etag })),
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
