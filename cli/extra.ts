import { link, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { resolvePaths } from '../src/config';
import { atomicWrite } from '../src/store/fs';
import { idPattern, momentCreateSchema, momentPatchSchema } from '../src/schema';
import { normalizeRedirectRules, parseRedirectLines } from '../src/schema/permalinks';
import { siteSettingsPatchSchema } from '../src/schema/site-settings';
import { analyticsHistorySchema, MAX_ANALYTICS_IMPORT_BYTES } from '../src/schema/analytics-history';
import { announcementChange } from '../src/schema/announcement';
import { accessLogParams, parseAccessLogFilters, type AccessLogFilters } from '../src/schema/access-logs';
import { analyticsReportFilters, type AnalyticsReportFilters } from '../src/schema/analytics-report';
import { commentAuthorUrlSchema, commentBodySchema, commentIdSchema, commentStatusSchema, commentTargetSchema } from '../src/schema/comments';
import { trafficPolicyPatchSchema } from '../src/schema/traffic-policy';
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
  query?: string;
  allowIndexing?: string;
  showShare?: string;
  baiduPushEnabled?: string;
  baiduPushToken?: string;
  indexnowEnabled?: string;
  indexnowKey?: string;
  autoPushOnPublish?: string;
  bingApiKey?: string;
  legacySlugRedirect?: string;
  redirectsFile?: string;
  redirect?: string[];
  all?: boolean;
  unpushed?: boolean;
  engine?: string[];
  seoDescription?: string;
  seoKeywords?: string[];
  from?: string;
  historyThrough?: string;
  historyTimezone?: string;
  logTo?: string;
  logPath?: string;
  logKind?: string;
  logMinMs?: string;
  logPolicy?: string;
  logPolicyRule?: string;
  logIp?: string;
  logRedact?: boolean;
  logFilters?: AccessLogFilters;
  sitePatch?: z.input<typeof siteSettingsPatchSchema>;
  reportFilters?: AnalyticsReportFilters;
  reportSource?: string;
  reportDevice?: string;
  reportEvent?: string;
  reportGroup?: string;
  baselineFrom?: string;
  baselineTo?: string;
  authorUrl?: string;
}

async function siteSettings(options: ExtraOptions) {
  let fileSettings: unknown = {};
  if (options.settingsFile !== undefined) {
    const input = await readInput(options.settingsFile);
    try {
      fileSettings = YAML.parse(input, { schema: 'core', maxAliasCount: 0 });
    } catch {
      throw new CliError('站点设置文件必须是有效的 YAML 或 JSON。');
    }
  }
  if (options.allowIndexing !== undefined && !['true', 'false'].includes(options.allowIndexing)) {
    throw new CliError('--allow-indexing 须为 true 或 false。');
  }
  if (options.showShare !== undefined && !['true', 'false'].includes(options.showShare)) {
    throw new CliError('--show-share 须为 true 或 false。');
  }
  for (const [flag, val] of [
    ['--baidu-push-enabled', options.baiduPushEnabled],
    ['--indexnow-enabled', options.indexnowEnabled],
    ['--auto-push-on-publish', options.autoPushOnPublish],
    ['--legacy-slug-redirect', options.legacySlugRedirect],
  ] as const) {
    if (val !== undefined && !['true', 'false'].includes(val)) throw new CliError(`${flag} 须为 true 或 false。`);
  }
  const fromFile = siteSettingsPatchSchema.safeParse(fileSettings);
  if (!fromFile.success) throw new CliError('站点设置文件包含无效字段或值。');
  let cliRedirects: { from: string; to: string }[] | undefined;
  if (options.redirectsFile !== undefined || options.redirect !== undefined) {
    cliRedirects = [];
    try {
      if (options.redirectsFile !== undefined) {
        cliRedirects.push(...parseRedirectLines(await readInput(options.redirectsFile)));
      }
      if (options.redirect !== undefined) {
        cliRedirects.push(...parseRedirectLines(options.redirect.join('\n')));
      }
    } catch (error) {
      throw new CliError(error instanceof Error ? error.message : '重定向规则格式无效。', 'validation_error');
    }
  }
  const seo = {
    ...fromFile.data.seo,
    ...(options.seoKeywords !== undefined && { keywords: options.seoKeywords }),
    ...(options.seoDescription !== undefined && { defaultDescription: options.seoDescription }),
    ...(options.baiduPushEnabled !== undefined && { baiduPushEnabled: options.baiduPushEnabled === 'true' }),
    ...(options.baiduPushToken !== undefined && { baiduPushToken: options.baiduPushToken }),
    ...(options.indexnowEnabled !== undefined && { indexnowEnabled: options.indexnowEnabled === 'true' }),
    ...(options.indexnowKey !== undefined && { indexnowKey: options.indexnowKey }),
    ...(options.autoPushOnPublish !== undefined && { autoPushOnPublish: options.autoPushOnPublish === 'true' }),
    ...(options.bingApiKey !== undefined && { bingWebmasterApiKey: options.bingApiKey }),
  };
  const post = {
    ...fromFile.data.post,
    ...(options.showShare !== undefined && { showShare: options.showShare === 'true' }),
  };
  const permalinks = {
    ...fromFile.data.permalinks,
    ...(fromFile.data.permalinks?.redirects !== undefined && {
      redirects: normalizeRedirectRules(fromFile.data.permalinks.redirects),
    }),
    ...(options.legacySlugRedirect !== undefined && { legacySlugRedirect: options.legacySlugRedirect === 'true' }),
    ...(cliRedirects !== undefined && { redirects: normalizeRedirectRules(cliRedirects) }),
  };
  const patch = siteSettingsPatchSchema.safeParse({
    ...fromFile.data,
    ...(options.title !== undefined && { title: options.title }),
    ...(options.slogan !== undefined && { slogan: options.slogan }),
    ...(options.description !== undefined && { description: options.description }),
    ...(options.allowIndexing !== undefined && { allowIndexing: options.allowIndexing === 'true' }),
    ...(Object.keys(seo).length && { seo }),
    ...(Object.keys(post).length && { post }),
    ...(Object.keys(permalinks).length && { permalinks }),
  });
  if (!patch.success) throw new CliError(patch.error.issues[0]?.message ?? '站点设置包含无效字段或值。', 'validation_error');
  return patch.data;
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

async function analyticsSnapshot(dir: string, options: ExtraOptions) {
  async function readBackup(name: 'totals.json' | 'views.json' | 'post-views.json') {
    const filename = path.join(dir, name);
    try {
      await stat(filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new CliError(`无法读取统计备份中的 ${name}。`);
    }
    try {
      return JSON.parse(await readInput(filename, MAX_ANALYTICS_IMPORT_BYTES)) as unknown;
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError(`统计备份中的 ${name} 不是合法 JSON。`);
    }
  }
  const [totals, rawDays, postBaseViews] = await Promise.all([
    readBackup('totals.json'), readBackup('views.json'), readBackup('post-views.json'),
  ]);
  if (totals === undefined && rawDays === undefined && postBaseViews === undefined) {
    throw new CliError('目录没有可导入的统计文件，请指定备份中的 analytics 目录。');
  }
  const days = z.record(z.iso.date(), analyticsHistorySchema.shape.days.valueType).safeParse(rawDays === undefined ? {} : rawDays);
  const lifetime = totals === undefined ? undefined : z.object({ lifetimeVisits: z.int().nonnegative() }).safeParse(totals);
  if (!days.success || lifetime?.success === false) throw new CliError('分日或累计统计格式无效。');
  const snapshot = analyticsHistorySchema.safeParse({
    from: options.from,
    through: options.historyThrough,
    timezone: options.historyTimezone,
    lifetimeVisits: lifetime?.data.lifetimeVisits ?? Object.values(days.data).reduce((sum, day) => sum + day.total, 0),
    days: days.data,
    postBaseViews: postBaseViews === undefined ? {} : postBaseViews,
  });
  if (!snapshot.success) {
    const issue = snapshot.error.issues[0];
    throw new CliError(`统计备份或日期范围无效（${issue?.path.join('.') || '统计数据'}）：${issue?.message ?? ''}`);
  }
  if (Buffer.byteLength(JSON.stringify(snapshot.data), 'utf8') > MAX_ANALYTICS_IMPORT_BYTES) throw new CliError('统计备份超过 8 MB 上限。');
  return snapshot.data;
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

  if (group === 'announcement') {
    const route = '/api/v1/announcement';
    if (command === 'get') {
      if (args.length) throw new CliError('公告查询不接受位置参数。');
      const conn = await connection(options);
      return output(await request(conn.url, route, conn));
    }
    if (command === 'delete') affirm();
    if (rest.length || (first && (command !== 'save' || options.file))) throw new CliError('请通过正文参数或 --file 保存公告。');
    const change = announcementChange.safeParse(command === 'save'
      ? { action: command, text: options.file ? await readInput(options.file) : first }
      : { action: command });
    if (!change.success) throw new CliError('公告正文须为 1–5000 个字符。');
    if (options.dryRun) return { data: { method: 'PATCH', path: route, body: change.data }, text: '预演 · 公告变更' };
    const conn = await connection(options);
    const etag = await matchVersion(conn, route, options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body: change.data, headers: { 'If-Match': etag } }));
  }

  if (group === 'seo') {
    const route = '/api/v1/seo/push';
    if (command === 'status') {
      if (args.length) throw new CliError('seo status 不接受位置参数。');
      const conn = await connection(options);
      return output(await request(conn.url, route, conn));
    }
    if (command === 'keywords') {
      if (args.length) throw new CliError('seo keywords 不接受位置参数。');
      const days = Number(options.range ?? 30);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new CliError('--range 须为 1–365 的整数。');
      const conn = await connection(options);
      return output(await request(conn.url, `/api/v1/seo/keywords?days=${days}`, conn));
    }
    if (command === 'push') {
      const engines = options.engine?.map((e) => e.trim()).filter(Boolean);
      if (engines?.some((e) => e !== 'baidu' && e !== 'indexnow')) {
        throw new CliError('--engine 仅支持 baidu 或 indexnow。');
      }
      const limitNum = options.limit !== undefined ? Number(options.limit) : undefined;
      if (limitNum !== undefined && (!Number.isInteger(limitNum) || limitNum < 1 || limitNum > 2000)) {
        throw new CliError('--limit 须为 1–2000 的整数。');
      }
      const body = {
        ...(args.length && { ids: args }),
        all: options.all || !args.length,
        ...(options.unpushed && { unpushed: true }),
        ...(limitNum !== undefined && { limit: limitNum }),
        ...(engines?.length && { engines }),
      };
      if (options.dryRun) return { data: { method: 'POST', path: route, body }, text: '预演 · 主动推送搜索引擎' };
      const conn = await connection(options);
      return output(await request(conn.url, route, { ...conn, method: 'POST', body }));
    }
    throw new CliError('请使用 melos seo status 或 melos seo push。');
  }

  if (group === 'security') {
    const route = '/api/v1/traffic-policy';
    if (command === 'get') {
      if (args.length) throw new CliError('security get 不接受位置参数。');
      const conn = await connection(options);
      return output(await request(conn.url, route, conn));
    }
    if (command === 'hits') {
      if (args.length) throw new CliError('security hits 不接受位置参数。');
      const raw = new URLSearchParams();
      for (const [key, value] of Object.entries({
        from: options.from, to: options.logTo, policy: options.logPolicy, policyRule: options.logPolicyRule,
        ip: options.logIp, status: options.status, kind: options.logKind, page: options.page, limit: options.limit,
      })) {
        if (value !== undefined) raw.set(key, value);
      }
      const parsed = parseAccessLogFilters(raw);
      if (!parsed.success) throw new CliError('策略命中筛选条件无效。');
      const query = accessLogParams(options.logFilters ?? parsed.data);
      const conn = await connection(options);
      return output(await request(conn.url, `/api/v1/traffic-policy/hits?${query}`, conn));
    }
    if (command === 'set') {
      if (args.length || options.settingsFile === undefined) throw new CliError('请使用 security set --settings-file YAML|-。');
      const source = await readInput(options.settingsFile);
      let input: unknown;
      try {
        input = YAML.parse(source, { schema: 'core', maxAliasCount: 0 });
      } catch {
        throw new CliError('访问策略设置文件必须是有效的 YAML 或 JSON。');
      }
      const parsed = trafficPolicyPatchSchema.safeParse(input);
      if (!parsed.success || Object.keys(parsed.data).length === 0) throw new CliError('访问策略补丁无效。');
      const body = parsed.data;
      if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: '预演 · 更新访问策略' };
      const conn = await connection(options);
      const etag = await matchVersion(conn, route, options.ifMatch);
      return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
    }
    const items = args.map((v) => v.trim()).filter(Boolean);
    if (!items.length) throw new CliError(`请提供至少一个 IP 或 CIDR 网段。`);
    const fieldMap: Record<string, string> = {
      block: 'addBlockIps',
      unblock: 'removeBlockIps',
      allow: 'addAllowIps',
      unallow: 'removeAllowIps',
    };
    const field = fieldMap[command];
    if (!field) throw new CliError(`未知的 security 子命令：${command}`);
    const body = { [field]: items };
    if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: `预演 · security ${command} (${items.join(', ')})` };
    const conn = await connection(options);
    const etag = await matchVersion(conn, route, options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
  }

  if (group === 'config') {
    if (args.length) throw new CliError('配置命令不接受位置参数。');
    const route = '/api/v1/config';
    if (command === 'get') {
      const conn = await connection(options);
      return output(await request(conn.url, route, conn));
    }
    if (!options.settingsFile) throw new CliError('请提供 --settings-file YAML|-。');
    const raw = await readInput(options.settingsFile);
    let body: unknown;
    try { body = YAML.parse(raw, { schema: 'core', maxAliasCount: 0 }); }
    catch { throw new CliError('配置文件必须是有效的 YAML 或 JSON。'); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
      throw new CliError('请提供非空配置对象。');
    }
    const conn = await connection(options);
    const etag = await matchVersion(conn, route, options.ifMatch);
    return output(await request(conn.url, route + (options.dryRun ? '?dryRun=1' : ''), {
      ...conn, method: 'PATCH', body, headers: { 'If-Match': etag },
    }));
  }

  if (group === 'site') {
    if (command === 'theme' ? !first || rest.length : args.length) throw new CliError('站点命令参数无效。');
    const route = '/api/v1/site';
    if (command === 'get') {
      const conn = await connection(options);
      return output(await request(conn.url, route, conn));
    }
    const body = command === 'theme' ? { theme: first } : options.sitePatch ?? await siteSettings(options);
    if (!Object.keys(body).length) throw new CliError('请指定至少一个站点字段。');
    if (options.dryRun) {
      const preview = structuredClone(body);
      if ('seo' in preview && preview.seo) {
        for (const key of ['baiduPushToken', 'bingWebmasterApiKey', 'indexnowKey'] as const) {
          if (preview.seo[key] !== undefined) preview.seo[key] = '[已隐藏]';
        }
      }
      return { data: { method: 'PATCH', path: route, body: preview }, text: '预演 · 修改站点设置' };
    }
    const conn = await connection(options);
    const etag = await matchVersion(conn, route, options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
  }

  if (group === 'analytics' && command === 'import') {
    if (!first || rest.length || !options.from || !options.historyThrough || !options.historyTimezone) {
      throw new CliError('请提供统计备份目录、--from、--through 和 --timezone。');
    }
    if (Boolean(options.dryRun) === Boolean(options.yes)) throw new CliError('请使用 --dry-run 预演，或 --yes 确认导入。');
    const body = await analyticsSnapshot(first, options);
    const conn = await connection(options);
    const route = '/api/v1/analytics/import' + (options.dryRun ? '?dryRun=1' : '');
    return output(await request(conn.url, route, { ...conn, method: 'POST', body }));
  }

  if (group === 'analytics' && (command === 'report' || command === 'compare')) {
    if (args.length) throw new CliError('统计报表不接受位置参数。');
    const parsed = analyticsReportFilters.safeParse(options.reportFilters ?? {
      from: options.from, to: options.logTo, path: options.logPath, source: options.reportSource,
      device: options.reportDevice, event: options.reportEvent, groupBy: options.reportGroup,
      page: options.page === undefined ? undefined : Number(options.page),
      limit: options.limit === undefined ? undefined : Number(options.limit),
    });
    if (!parsed.success) throw new CliError('统计报表筛选条件无效。');
    const conn = await connection(options);
    function report(filters: AnalyticsReportFilters) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined) params.set(key, String(value));
      }
      return request(conn.url, `/api/v1/analytics/report?${params}`, conn);
    }
    if (command === 'report') return output(await report(parsed.data));
    const { from, to, path } = parsed.data;
    const { baselineFrom, baselineTo } = options;
    const baseline = analyticsReportFilters.safeParse({ ...parsed.data, from: baselineFrom, to: baselineTo, groupBy: 'event', limit: 100 });
    if (!from || !to || !path || !baselineFrom || !baselineTo || !baseline.success || baselineTo >= from ||
      Date.parse(to) - Date.parse(from) !== Date.parse(baselineTo) - Date.parse(baselineFrom)) {
      throw new CliError('对比须指定页面路径和前后两个不重叠、天数相同的日期区间。');
    }
    const shape = z.object({ items: z.array(z.object({ key: z.string(), count: z.number() })), measuredDays: z.number() }).loose();
    const results = await Promise.all([report(baseline.data), report({ ...parsed.data, groupBy: 'event', limit: 100 })]);
    const [before, after] = results.map((result) => shape.parse(result.data));
    const previous = new Map(before!.items.map(row => [row.key, row.count]));
    const following = new Map(after!.items.map(row => [row.key, row.count]));
    const delta = [...new Set([...previous.keys(), ...following.keys()])].map(event => ({
      event, before: previous.get(event) ?? 0, after: following.get(event) ?? 0,
      change: (following.get(event) ?? 0) - (previous.get(event) ?? 0),
    }));
    const data = { path, before, after, delta };
    return { data, text: JSON.stringify(data, null, 2) };
  }

  if (group === 'analytics' && command === 'logs') {
    if (args.length) throw new CliError('analytics logs 不接受位置参数。');
    const raw = new URLSearchParams();
    for (const [key, value] of Object.entries({
      from: options.from, to: options.logTo, path: options.logPath, kind: options.logKind,
      policy: options.logPolicy, policyRule: options.logPolicyRule, ip: options.logIp,
      minMs: options.logMinMs, status: options.status, page: options.page, limit: options.limit,
    })) {
      if (value !== undefined) raw.set(key, value);
    }
    const parsed = parseAccessLogFilters(raw);
    if (!parsed.success) throw new CliError('访问日志筛选条件无效。');
    const query = accessLogParams(options.logFilters ?? parsed.data);
    if (options.logRedact) query.set('redact', '1');
    const conn = await connection(options);
    return output(await request(conn.url, `/api/v1/analytics/logs?${query}`, conn));
  }

  if (group === 'taxonomy' || group === 'analytics') {
    if (args.length) throw new CliError('此命令不接受位置参数。');
    const range = options.range ?? '30';
    if (group === 'analytics' && !['7', '30', '90', '365'].includes(range)) throw new CliError('--range 须为 7、30、90 或 365。');
    const conn = await connection(options);
    return output(await request(conn.url, group === 'taxonomy' ? '/api/v1/taxonomy' : `/api/v1/analytics?range=${range}`, conn));
  }

  if (group === 'link') {
    const route = '/api/v1/links';
    if (command === 'list') {
      if (args.length) throw new CliError('link list 不接受位置参数。');
      const query = paged(options);
      if (options.status) query.set('status', options.status);
      const conn = await connection(options);
      return output(await request(conn.url, `${route}?${query}`, conn));
    }
    if (command === 'check' && !first) {
      if (options.ifMatch) throw new CliError('单条检查才支持 --if-match。');
      const conn = await connection(options);
      const result = await request(conn.url, route, { ...conn, method: 'POST' });
      return { data: result.data, text: '已启动反链巡检。完成后可用 melos link list --status all 查看检查记录。' };
    }
    if (!first || rest.length || !/^[a-f0-9]{24}$/u.test(first)) throw new CliError('请提供一个有效的友链 ID。');
    const lookup = `${route}?id=${first}`;
    if (options.dryRun) return { data: { id: first }, text: `预演 · 验证并通过友链 ${first}` };
    const conn = await connection(options);
    if (command === 'get') return output(await request(conn.url, lookup, conn));
    const etag = await matchVersion(conn, lookup, options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body: command === 'check' ? { id: first, action: 'check' } : { id: first }, headers: { 'If-Match': etag } }));
  }

  if (group === 'comment') {
    const route = '/api/v1/comments';
    const target = commentTargetSchema.safeParse(options.target);
    if (command === 'list') {
      if (args.length) throw new CliError('comment list 不接受位置参数。');
      const query = paged(options);
      if (options.target !== undefined && !target.success) throw new CliError('请提供有效的 --target。');
      if (target.success) query.set('target', target.data);
      if (options.status) query.set('status', options.status);
      if (options.query) query.set('q', options.query);
      const conn = await connection(options);
      return output(await request(conn.url, `${route}?${query}`, conn));
    }
    if (!target.success) throw new CliError('请提供 --target，使用文章、页面、动态 ID 或 guestbook。');
    const lookup = (id: string) => `${route}?${new URLSearchParams({ id, target: target.data })}`;

    if (command === 'bulk') {
      const ids = [...new Set(args)];
      const status = commentStatusSchema.safeParse(options.status);
      if (!status.success || ids.length < 1 || ids.length > 20 || !ids.every((id) => commentIdSchema.safeParse(id).success)) {
        throw new CliError('请提供 1–20 个评论 ID 及 --status pending|approved|spam|removed。');
      }
      if (status.data === 'removed') affirm();
      const changes = ids.map((id) => ({ id, target: target.data, status: status.data }));
      if (options.dryRun) return { data: changes, text: `预演 · 批量处理 ${ids.length} 条评论` };
      const conn = await connection(options);
      const results = [];
      for (const body of changes) {
        try {
          const etag = await matchVersion(conn, lookup(body.id), undefined);
          await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } });
          results.push({ id: body.id, ok: true });
        } catch (error) {
          if (!(error instanceof CliError)) throw error;
          results.push({ id: body.id, ok: false, error: { code: error.code, message: error.message, exitCode: error.exitCode } });
        }
      }
      const failed = results.filter((result) => !result.ok);
      return { data: { results, updated: results.length - failed.length, failed: failed.length }, exitCode: failed[0]?.error?.exitCode,
        text: [`已处理 ${results.length - failed.length} 条，失败 ${failed.length} 条。`, ...failed.map((result) => `${result.id} · ${result.error?.message}`)].join('\n') };
    }

    const id = commentIdSchema.safeParse(first);
    if (!id.success || (command !== 'reply' && rest.length)) throw new CliError('请提供一个有效的评论 ID。');
    const selected = { id: id.data, target: target.data };
    if (command === 'get') {
      const conn = await connection(options);
      return output(await request(conn.url, lookup(id.data), conn));
    }
    if (command === 'reply') {
      if (rest.length > 1 || (options.file !== undefined && rest.length)) throw new CliError('通过文件、管道或单个参数提供回复正文。');
      const content = commentBodySchema.safeParse(options.file === undefined ? rest[0] : await readInput(options.file));
      if (!content.success) throw new CliError('请提供 1–2000 字的回复正文。');
      const body = { ...selected, body: content.data };
      const key = options.idempotencyKey ?? sha256Hex(stableStringify(body));
      if (!/^[A-Za-z0-9_-]{8,128}$/u.test(key)) throw new CliError('--idempotency-key 需要 8–128 位字母、数字、下划线或连字符。');
      if (options.dryRun) return { data: { method: 'POST', path: route, body, idempotencyKey: key }, text: '预演 · 回复评论' };
      const conn = await connection(options);
      const etag = await matchVersion(conn, lookup(id.data), options.ifMatch);
      return output(await request(conn.url, route, { ...conn, method: 'POST', body, headers: { 'If-Match': etag, 'Idempotency-Key': key } }));
    }
    if (command === 'update') {
      if (options.authorUrl === undefined) throw new CliError('请提供 --author-url（可传入空字符串以清空）。');
      const parsedUrl = commentAuthorUrlSchema.safeParse(options.authorUrl.trim());
      if (!parsedUrl.success) throw new CliError('请提供有效的 --author-url（须以 http:// 或 https:// 开头，或为空字符串）。');
      const body = { ...selected, authorUrl: parsedUrl.data };
      if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: '预演 · 更新评论作者网址' };
      const conn = await connection(options);
      const etag = await matchVersion(conn, lookup(id.data), options.ifMatch);
      return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
    }
    const status = command === 'approve' ? 'approved' : command === 'hide' ? 'pending' : command === 'spam' ? 'spam' : 'removed';
    if (command === 'delete') affirm();
    const body = { ...selected, status };
    if (options.dryRun) return { data: { method: 'PATCH', path: route, body }, text: '预演 · 审核评论' };
    const conn = await connection(options);
    const etag = await matchVersion(conn, lookup(id.data), options.ifMatch);
    return output(await request(conn.url, route, { ...conn, method: 'PATCH', body, headers: { 'If-Match': etag } }));
  }

  const route = '/api/v1/moments';
  if (command === 'list') {
    if (args.length) throw new CliError('moment list 不接受位置参数。');
    const query = paged(options);
    if (options.status) {
      if (!['all', 'draft', 'scheduled', 'published'].includes(options.status)) throw new CliError('无效的动态状态。');
      query.set('status', options.status);
    }
    const conn = await connection(options);
    return output(await request(conn.url, `${route}?${query}`, conn));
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
