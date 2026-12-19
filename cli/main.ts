import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  browserLogin, clearActiveProfile, CliError, connection, listProfiles, loadProfile, profileName, removeProfile, requestTimeout, validateAdminUrl,
  revokeProfile, setActiveProfile, siteUrl, whoami, updateProfile, writeProfile,
} from './client';
import { cliScopeSchema } from '../src/schema/cli';
import { openBrowser } from './browser';
import { runExtra, type ExtraOptions } from './extra';
import { mcpConfig, serveMcp } from './mcp';
import { readInput, runPost, type CommandResult } from './posts';
import { runSyncPull } from './sync';

declare const __MELOS_CLI_VERSION__: string | undefined;
declare const __MELOS_SKILL_MD__: string | undefined;

const targetFlags = ['url', 'server', 'profile', 'timeout'];
const pagination = ['status', 'page', 'limit', ...targetFlags];
const destructive = ['yes', 'if-match', 'dry-run', ...targetFlags];
const pageEdit = ['file', 'title', 'slug', 'description', 'seo-description', 'seo-og-image', 'publish', 'draft', 'dry-run', ...targetFlags];
const momentEdit = ['file', 'image', 'tag', 'publish', 'draft', 'dry-run', ...targetFlags];
const commandOptions: Readonly<Record<string, readonly string[]>> = {
  'auth login': ['name', 'admin-url', 'no-browser', 'token-stdin', 'device', 'scope', ...targetFlags],
  'auth status': targetFlags,
  'auth use': [],
  'auth logout': targetFlags,
  'post list': ['status', 'limit', 'page', ...targetFlags],
  'post get': ['raw', ...targetFlags],
  'post create': ['file', 'settings-file', 'title', 'slug', 'description', 'cover', 'seo-description', 'seo-og-image', 'category', 'tag', 'publish', 'draft', 'idempotency-key', 'dry-run', ...targetFlags],
  'post update': ['file', 'settings-file', 'title', 'slug', 'description', 'cover', 'seo-description', 'seo-og-image', 'category', 'tag', 'publish', 'draft', 'if-match', 'dry-run', ...targetFlags],
  'post publish': ['if-match', 'dry-run', ...targetFlags],
  'post unpublish': ['if-match', 'dry-run', ...targetFlags],
  'post delete': destructive,
  'page list': pagination,
  'page get': ['raw', ...targetFlags],
  'page create': ['idempotency-key', ...pageEdit],
  'page update': ['if-match', ...pageEdit],
  'page publish': ['if-match', 'dry-run', ...targetFlags],
  'page unpublish': ['if-match', 'dry-run', ...targetFlags],
  'page delete': destructive,
  'moment list': pagination,
  'moment get': targetFlags,
  'moment create': ['idempotency-key', ...momentEdit],
  'moment update': ['if-match', ...momentEdit],
  'moment publish': ['if-match', 'dry-run', ...targetFlags],
  'moment unpublish': ['if-match', 'dry-run', ...targetFlags],
  'moment delete': destructive,
  'media upload': targetFlags,
  'config get': targetFlags,
  'config set': ['settings-file', 'if-match', 'dry-run', ...targetFlags],
  'site get': targetFlags,
  'site set': [
    'title', 'slogan', 'description', 'allow-indexing', 'show-share',
    'legacy-slug-redirect', 'redirects-file', 'redirect',
    'baidu-push-enabled', 'baidu-push-token', 'indexnow-enabled', 'indexnow-key', 'auto-push-on-publish', 'bing-api-key',
    'seo-description', 'seo-keyword', 'settings-file', 'if-match', 'dry-run', ...targetFlags,
  ],
  'site theme': ['if-match', 'dry-run', ...targetFlags],
  'seo status': targetFlags,
  'seo keywords': ['range', ...targetFlags],
  'seo push': ['all', 'unpushed', 'limit', 'engine', 'dry-run', ...targetFlags],
  'announcement get': targetFlags,
  'announcement save': ['file', 'if-match', 'dry-run', ...targetFlags],
  'announcement publish': ['if-match', 'dry-run', ...targetFlags],
  'announcement withdraw': ['if-match', 'dry-run', ...targetFlags],
  'announcement delete': destructive,
  'security get': targetFlags,
  'security hits': ['from', 'to', 'policy', 'policy-rule', 'ip', 'status', 'kind', 'page', 'limit', ...targetFlags],
  'security set': ['settings-file', 'if-match', 'dry-run', ...targetFlags],
  'security block': ['if-match', 'dry-run', ...targetFlags],
  'security unblock': ['if-match', 'dry-run', ...targetFlags],
  'security allow': ['if-match', 'dry-run', ...targetFlags],
  'security unallow': ['if-match', 'dry-run', ...targetFlags],
  'taxonomy list': targetFlags,
  'analytics summary': ['range', ...targetFlags],
  'analytics logs': ['from', 'to', 'path', 'status', 'kind', 'policy', 'policy-rule', 'ip', 'min-ms', 'redact', 'page', 'limit', ...targetFlags],
  'analytics report': ['from', 'to', 'path', 'source', 'device-class', 'event', 'group-by', 'page', 'limit', ...targetFlags],
  'analytics compare': ['from', 'to', 'baseline-from', 'baseline-to', 'path', 'source', 'device-class', 'event', ...targetFlags],
  'analytics import': ['from', 'through', 'timezone', 'dry-run', 'yes', ...targetFlags],
  'link list': pagination,
  'link get': targetFlags,
  'link check': ['if-match', ...targetFlags],
  'link approve': ['if-match', 'dry-run', ...targetFlags],
  'comment list': ['target', 'query', ...pagination],
  'comment get': ['target', ...targetFlags],
  'comment reply': ['target', 'file', 'if-match', 'idempotency-key', 'dry-run', ...targetFlags],
  'comment approve': ['target', 'if-match', 'dry-run', ...targetFlags],
  'comment hide': ['target', 'if-match', 'dry-run', ...targetFlags],
  'comment spam': ['target', 'if-match', 'dry-run', ...targetFlags],
  'comment update': ['target', 'author-url', 'if-match', 'dry-run', ...targetFlags],
  'comment delete': ['target', ...destructive],
  'comment bulk': ['target', 'status', 'yes', 'dry-run', ...targetFlags],
  'backup export': [],
  'backup restore': ['yes'],
  'sync pull': ['to', 'archive', 'no-logs', 'yes', 'dry-run', ...targetFlags],
  'server list': [],
  'server default': ['clear'],
  'mcp serve': targetFlags,
  'mcp config': targetFlags,
  'open site': ['settings', 'admin-url', ...targetFlags],
  'skill show': [],
};

const help = `Melos CLI · 终端写作与发布

  melos login <站点地址> --admin-url <后台入口> [--name work] [--scope read|publish|manage] [--device]
  melos logout [<profile>]          撤销本机浏览器授权
  melos whoami                     当前站点、账户与权限
  melos use <profile>               切换默认站点
  melos server list                 查看已登录站点
  melos server default [站点或 Profile] [--clear]
  melos open [--settings]            在浏览器打开站点或后台
  melos mcp                         启动 stdio MCP
  melos mcp config <codex|cursor|claude>  输出客户端配置
  melos skill                       输出 Agent Skill

  melos post list [--status draft|scheduled|published|all] [--page 1] [--limit 20]
  melos post get <id> [--raw]
  melos post create [article.md | --file FILE|-] [--title TITLE] [--slug SLUG] [--description TEXT] [--cover URL]
                    [--seo-description TEXT] [--seo-og-image URL] [--settings-file YAML|-]
                    [--category NAME] [--tag TAG] [--publish] [--idempotency-key KEY]
  melos post update <id> [--file FILE|-] [--settings-file YAML|-] [--title TITLE] [--slug SLUG]
                    [--description TEXT] [--cover URL] [--seo-description TEXT] [--seo-og-image URL] [--if-match ETAG]
  melos post publish <id> [--if-match ETAG]
  melos post unpublish <id> [--if-match ETAG]

  melos post delete <id> --yes
  melos page list|get|create|update|publish|unpublish|delete
  melos moment list|get|create|update|publish|unpublish|delete
  melos moment create "今天的记录" --publish [--image URL] [--tag TAG]
  melos moment publish <id> [--if-match ETAG]
  melos media upload <图片文件>
  melos config get                         读取站点与主题配置（manage）
  melos config set --settings-file YAML|- [--if-match ETAG] [--dry-run]  在线校验或局部更新
  melos site get|set|theme
  melos announcement get|save|publish|withdraw|delete
  melos security get|block|unblock|allow|unallow [<IP|CIDR...>]
  melos security hits [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--policy observe|limit|block] [--policy-rule RULE] [--ip IP]
  melos security set --settings-file YAML|- [--dry-run] [--if-match ETAG]
  melos seo status
  melos seo keywords [--range 30]
  melos seo push [<post-id...>] [--all] [--unpushed] [--limit N] [--engine baidu|indexnow] [--dry-run]
  melos site set [--allow-indexing true|false] [--show-share true|false] [--legacy-slug-redirect true|false]
                 [--redirects-file FILE|-] [--redirect "OLD -> NEW"] [--baidu-push-enabled true|false]
                 [--baidu-push-token TOKEN] [--indexnow-enabled true|false] [--indexnow-key KEY]
                 [--auto-push-on-publish true|false] [--bing-api-key KEY] [--seo-description TEXT] [--seo-keyword WORD] [--settings-file YAML|-]
  melos taxonomy list
  melos analytics summary [--range 30]
  melos analytics logs [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--path PREFIX] [--status N] [--kind visitor|crawler|tool]
                       [--policy observe|limit|block] [--policy-rule RULE] [--ip IP] [--min-ms N] [--redact]
  melos analytics report [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--path PATH] [--source HOST] [--event EVENT] [--group-by date|path|source|device|event]
  melos analytics compare --path PATH --from YYYY-MM-DD --to YYYY-MM-DD --baseline-from YYYY-MM-DD --baseline-to YYYY-MM-DD
  melos analytics import <统计备份目录> --from YYYY-MM-DD --through YYYY-MM-DD --timezone TZ --dry-run|--yes
  melos comment list [--target POST_ID] [--status all|pending|approved|spam|removed] [--query 关键词]
  melos comment get <评论ID> --target <目标ID>
  melos comment reply <评论ID> "回复正文" --target <目标ID> [--if-match ETAG]
  melos comment approve|hide|spam <评论ID> --target <目标ID> [--if-match ETAG]
  melos comment update <评论ID> --target <目标ID> --author-url <网址> [--if-match ETAG]
  melos comment delete <评论ID> --target <目标ID> --yes
  melos comment bulk <评论ID...> --target <目标ID> --status <状态> [--yes]
  melos link list [--status pending|approved|abnormal|expired|rejected|all]
  melos link get <友链ID>
  melos link check [友链ID] [--if-match ETAG]
  melos link approve <友链ID> [--if-match ETAG]
  melos backup export <文件>
  melos backup restore <文件> <新目录> --yes
  melos sync pull --to <本地目录> [--archive <归档.json.gz>] [--no-logs] [--yes] [--dry-run]

  --profile NAME   选择站点 Profile
  --server URL     选择站点根地址（--url 为兼容别名）
  --json           输出结构化结果（或 MELOS_FORMAT=json）
  --dry-run        预演变更，统计导入预演会向目标站查询合并结果
  --timeout MS     单次请求超时（默认 15000 毫秒）
  --help           查看帮助
  --version        查看版本
`;

let json = process.env.MELOS_FORMAT === 'json' || process.argv.slice(2).includes('--json');

async function packageVersion(): Promise<string> {
  if (typeof __MELOS_CLI_VERSION__ === 'string') return __MELOS_CLI_VERSION__;
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return version;
}

async function run(): Promise<CommandResult | undefined> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
        json: { type: 'boolean' }, server: { type: 'string' }, url: { type: 'string' }, profile: { type: 'string' },
        name: { type: 'string' }, 'admin-url': { type: 'string' }, 'no-browser': { type: 'boolean' }, 'token-stdin': { type: 'boolean' },
        timeout: { type: 'string' }, 'dry-run': { type: 'boolean' }, raw: { type: 'boolean' },
        file: { type: 'string', short: 'f' }, 'settings-file': { type: 'string' }, title: { type: 'string' }, slug: { type: 'string' },
        category: { type: 'string', multiple: true }, tag: { type: 'string', multiple: true },
        publish: { type: 'boolean' }, draft: { type: 'boolean' }, 'if-match': { type: 'string' },
        'idempotency-key': { type: 'string' }, status: { type: 'string' }, page: { type: 'string' },
        limit: { type: 'string' }, device: { type: 'boolean' }, scope: { type: 'string' }, yes: { type: 'boolean' },
        clear: { type: 'boolean' }, settings: { type: 'boolean' }, target: { type: 'string' }, range: { type: 'string' }, query: { type: 'string' },
        image: { type: 'string', multiple: true }, description: { type: 'string' }, slogan: { type: 'string' }, cover: { type: 'string' },
        'allow-indexing': { type: 'string' }, 'show-share': { type: 'string' },
        'legacy-slug-redirect': { type: 'string' }, 'redirects-file': { type: 'string' }, redirect: { type: 'string', multiple: true },
        'baidu-push-enabled': { type: 'string' }, 'baidu-push-token': { type: 'string' },
        'indexnow-enabled': { type: 'string' }, 'indexnow-key': { type: 'string' }, 'auto-push-on-publish': { type: 'string' }, 'bing-api-key': { type: 'string' },
        all: { type: 'boolean' }, unpushed: { type: 'boolean' }, engine: { type: 'string', multiple: true },
        'seo-description': { type: 'string' }, 'seo-og-image': { type: 'string' }, 'seo-keyword': { type: 'string', multiple: true },
        from: { type: 'string' }, through: { type: 'string' }, timezone: { type: 'string' },
        to: { type: 'string' }, path: { type: 'string' }, kind: { type: 'string' }, 'min-ms': { type: 'string' },
        policy: { type: 'string' }, 'policy-rule': { type: 'string' }, ip: { type: 'string' }, redact: { type: 'boolean' },
        source: { type: 'string' }, 'device-class': { type: 'string' }, event: { type: 'string' }, 'group-by': { type: 'string' },
        'baseline-from': { type: 'string' }, 'baseline-to': { type: 'string' },
        archive: { type: 'string' }, 'no-logs': { type: 'boolean' },
        'author-url': { type: 'string' },
      },
    });
  } catch {
    throw new CliError('命令参数无效，请运行 melos --help 查看用法。');
  }
  const { values } = parsed;
  let [group, command, ...args] = parsed.positionals;
  const aliases: Record<string, string> = { login: 'login', logout: 'logout', whoami: 'status', use: 'use', status: 'status' };
  if (group && Object.hasOwn(aliases, group)) {
    args = command === undefined ? args : [command, ...args];
    command = aliases[group];
    group = 'auth';
  }
  if (group === 'mcp' && command === undefined) command = 'serve';
  if (group === 'open' && command === undefined) command = 'site';
  if (group === 'skill' && command === undefined) command = 'show';
  json = values.json === true || process.env.MELOS_FORMAT === 'json';
  if (values.version || group === 'version') {
    const version = await packageVersion();
    return { data: { version }, text: version };
  }
  if (values.help || group === undefined) return { data: { help }, text: help.trimEnd() };
  const key = `${group} ${command ?? ''}`;
  if (!Object.hasOwn(commandOptions, key)) throw new CliError('命令不存在，请运行 melos --help 查看用法。');
  const allowed = commandOptions[key]!;
  if (Object.keys(values).some((flag) => flag !== 'json' && !allowed.includes(flag))) {
    throw new CliError('当前命令不支持其中一个参数，请运行 melos --help 查看用法。');
  }
  if (values.server && values.url && siteUrl(values.server) !== siteUrl(values.url)) throw new CliError('--server 与 --url 不一致。');
  const scope = cliScopeSchema.optional().safeParse(values.scope);
  if (!scope.success) throw new CliError('--scope 须为 read、publish 或 manage。');
  const options: ExtraOptions = {
    url: values.server ?? values.url, adminUrl: values['admin-url'], profile: values.profile, name: values.name, noBrowser: values['no-browser'],
    tokenStdin: values['token-stdin'], timeout: values.timeout, file: values.file, settingsFile: values['settings-file'], title: values.title,
    slug: values.slug, category: values.category, tag: values.tag, publish: values.publish, draft: values.draft,
    dryRun: values['dry-run'], raw: values.raw, ifMatch: values['if-match'], idempotencyKey: values['idempotency-key'],
    status: values.status, limit: values.limit, page: values.page, scope: scope.data, device: values.device,
    yes: values.yes, image: values.image, target: values.target, slogan: values.slogan, description: values.description, range: values.range,
    query: values.query,
    allowIndexing: values['allow-indexing'], showShare: values['show-share'],
    legacySlugRedirect: values['legacy-slug-redirect'], redirectsFile: values['redirects-file'], redirect: values.redirect,
    baiduPushEnabled: values['baidu-push-enabled'], baiduPushToken: values['baidu-push-token'],
    indexnowEnabled: values['indexnow-enabled'], indexnowKey: values['indexnow-key'],
    autoPushOnPublish: values['auto-push-on-publish'], bingApiKey: values['bing-api-key'], all: values.all, unpushed: values.unpushed, engine: values.engine,
    cover: values.cover,
    seoDescription: values['seo-description'], seoOgImage: values['seo-og-image'], seoKeywords: values['seo-keyword'],
    from: values.from, historyThrough: values.through, historyTimezone: values.timezone,
    logTo: values.to, logPath: values.path, logKind: values.kind, logMinMs: values['min-ms'],
    logPolicy: values.policy, logPolicyRule: values['policy-rule'], logIp: values.ip, logRedact: values.redact,
    reportSource: values.source, reportDevice: values['device-class'], reportEvent: values.event, reportGroup: values['group-by'],
    baselineFrom: values['baseline-from'], baselineTo: values['baseline-to'],
    authorUrl: values['author-url'],
  };

  if (group === 'post' || group === 'page') return runPost(command!, args, options, group);
  if (group === 'sync') {
    if (command !== 'pull') throw new CliError('请使用 melos sync pull --to <本地目录> 同步远程站点数据。');
    return runSyncPull(args, {
      ...options,
      to: values.to,
      archive: values.archive,
      noLogs: values['no-logs'],
    });
  }
  if (group === 'mcp') {
    if (command === 'config' && args.length === 1) return mcpConfig(args[0], options);
    if (command !== 'serve' || args.length) throw new CliError('用 melos mcp 启动服务，或 melos mcp config <客户端> 输出配置。');
    await serveMcp(options, await packageVersion());
    return;
  }
  if (group === 'skill') {
    if (args.length) throw new CliError('melos skill 不接受位置参数。');
    const skill = typeof __MELOS_SKILL_MD__ === 'string'
      ? __MELOS_SKILL_MD__
      : await readFile(new URL('./skills/melos-publishing/SKILL.md', import.meta.url), 'utf8');
    return { data: { skill }, text: skill.trimEnd() };
  }
  if (group === 'server') {
    if (command === 'list') {
      if (args.length) throw new CliError('server list 不接受位置参数。');
      const sites = await listProfiles();
      return { data: sites, text: sites.map((site) => `${site.active ? '*' : ' '} ${site.name}  ${site.url}  ${site.scope}`).join('\n') || '没有已登录站点。' };
    }
    if (args.length > 1 || (values.clear && args.length)) throw new CliError('请指定一个站点或 --clear。');
    if (values.clear) await clearActiveProfile();
    if (args[0]) {
      const target = args[0];
      const sites = (await listProfiles()).filter((site) => target.includes('://') ? site.url === siteUrl(target) : site.name === target);
      if (sites.length !== 1) throw new CliError('需要唯一匹配的已登录 Profile。');
      await setActiveProfile(sites[0]!.name);
    }
    const selected = (await listProfiles()).find((site) => site.active) ?? null;
    return { data: selected, text: selected ? `${selected.name} · ${selected.url}` : '未设置默认站点。' };
  }
  if (group === 'open') {
    if (args.length) throw new CliError('open 不接受位置参数。');
    const conn = await connection(options);
    const url = values.settings ? validateAdminUrl(conn.adminUrl, conn.url) : conn.url + '/';
    openBrowser(url);
    return values.settings ? { data: { opened: true }, text: '已在浏览器打开后台。' } : { data: { url }, text: url };
  }
  if (group !== 'auth') return runExtra(group!, command!, args, options);
  if (command === 'status') {
    if (args.length) throw new CliError('auth status 不接受位置参数。');
    const conn = await connection(options);
    const identity = await whoami(conn.url, conn.token, conn.timeout);
    const versionPart = identity.version
      ? ` · Melos v${identity.version}${identity.theme ? ` (${identity.theme}${identity.themeVersion ? ` v${identity.themeVersion}` : ''})` : ''}`
      : '';
    return { data: { profile: conn.profile, url: conn.url, authenticated: true, ...identity },
      text: `${conn.profile} · ${conn.url} · ${identity.username ?? '已授权'} · ${identity.scope}${versionPart}` };
  }
  if (command === 'use') {
    if (args.length !== 1 || !args[0]) throw new CliError('请指定要使用的 Profile。');
    await setActiveProfile(args[0]);
    return { data: { profile: args[0] }, text: `当前 Profile 已切换为 ${args[0]}。` };
  }
  if (command === 'logout') {
    if (args.length > 1 || (args.length && options.profile !== undefined)) throw new CliError('请只指定一个 Profile。');
    const name = options.url ? (await connection(options)).profile : await profileName({ ...options, name: args[0] });
    if (options.url && args.length) throw new CliError('请只指定一个 Profile 或 --server。');
    await updateProfile(name, async () => {
      const saved = await loadProfile(name);
      if (saved) await revokeProfile(saved, requestTimeout(options));
      await removeProfile(name);
    });
    if (!(await listProfiles()).some((site) => site.active)) await clearActiveProfile();
    return { data: { profile: name, loggedOut: true }, text: `${name} 已退出登录。` };
  }

  if (args.length > 1 || (args.length && options.url) || (options.name && options.profile) ||
      (options.tokenStdin && (options.noBrowser || options.device || options.scope))) {
    throw new CliError('登录参数无效，请运行 melos --help 查看用法。');
  }
  let name = await profileName(options);
  let saved = await loadProfile(name);
  const url = siteUrl(args[0] ?? options.url ?? process.env.MELOS_SERVER ?? process.env.MELOS_URL ?? saved?.url);
  if (!options.name && !options.profile && !process.env.MELOS_PROFILE && saved && saved.url !== url) {
    const sites = await listProfiles();
    const sameSite = sites.filter((site) => site.url === url);
    if (sameSite.length > 1) throw new CliError('此站点有多个 Profile，请用 --name 指定要更新的授权。');
    const base = new URL(url).host.replace(/[^a-zA-Z0-9_-]/gu, '-').replace(/^[^a-zA-Z0-9]+/u, '').slice(0, 34) || 'site';
    name = sameSite[0]?.name ?? base;
    for (let count = 2; !sameSite.length && sites.some((site) => site.name === name); count++) name = `${base}-${count}`;
    saved = await loadProfile(name);
  }
  const timeout = requestTimeout(options);
  options.adminUrl ??= process.env.MELOS_ADMIN_URL ?? (saved?.url === url ? saved.adminUrl : undefined);
  let profile;
  if (options.tokenStdin) {
    const token = (await readInput('-', 1024)).trim();
    if (!/^ml[ct]_[A-Za-z0-9_-]{43}$/u.test(token)) throw new CliError('请输入后台生成的 API Token。', 'unauthorized', 3);
    const identity = await whoami(url, token, timeout);
    const recognized = cliScopeSchema.safeParse(identity.scope);
    profile = { url, token, adminUrl: options.adminUrl ? validateAdminUrl(options.adminUrl, url) : undefined, kind: 'manual' as const, expiresAt: identity.expiresAt, scope: recognized.data };
  } else {
    profile = await browserLogin(url, name, options, timeout);
  }
  try {
    await updateProfile(name, async () => {
      const current = await loadProfile(name);
      if (current?.token !== saved?.token || current?.url !== saved?.url) {
        throw new CliError('授权期间此 Profile 已更新，请重新运行登录命令。', 'profile_conflict', 5);
      }
      await writeProfile(name, profile);
    });
  } catch (error) {
    await revokeProfile(profile, timeout).catch(() => undefined);
    throw error;
  }
  if (!(await listProfiles()).some((site) => site.active)) await setActiveProfile(name);
  if (saved?.kind === 'browser') {
    await revokeProfile(saved, timeout).catch(() => process.stderr.write('旧设备凭证仍可在后台的 CLI 授权页撤销。\n'));
  }
  return {
    data: { profile: name, url, scope: profile.scope ?? (profile.kind === 'browser' ? 'posts' : 'api-token'), ...(profile.expiresAt && { expiresAt: profile.expiresAt }) },
    text: `已登录 ${url} · Profile ${name}`,
  };
}

try {
  const result = await run();
  if (result) process.stdout.write(json ? JSON.stringify({ ok: true, data: result.data, ...(result.meta && { meta: result.meta }) }) + '\n' : (result.text ?? '') + '\n');
  if (result?.exitCode) process.exitCode = result.exitCode;
} catch (error) {
  const issue = error instanceof CliError ? error : new CliError('Melos CLI 操作失败。', 'internal_error', 1);
  const { code, message, requestId } = issue;
  if (json) process.stdout.write(JSON.stringify({ ok: false, error: { code, message, ...(requestId && { requestId }) } }) + '\n');
  else process.stderr.write(`${message}${requestId ? `（请求 ${requestId}）` : ''}\n`);
  process.exitCode = issue.exitCode;
}
