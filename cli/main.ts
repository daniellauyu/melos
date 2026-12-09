import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  browserLogin, CliError, connection, loadProfile, profileName, removeProfile, requestTimeout,
  revokeProfile, setActiveProfile, siteUrl, statusOnSite, updateProfile, writeProfile,
} from './client';
import { readInput, runPost, type CommandResult, type PostOptions } from './posts';

const commandOptions = {
  'auth login': ['url', 'profile', 'name', 'no-browser', 'token-stdin', 'timeout'],
  'auth status': ['url', 'profile', 'timeout'],
  'auth use': [],
  'auth logout': ['profile', 'timeout'],
  'post list': ['status', 'limit', 'page', 'url', 'profile', 'timeout'],
  'post get': ['raw', 'url', 'profile', 'timeout'],
  'post create': ['file', 'title', 'slug', 'category', 'tag', 'publish', 'draft', 'idempotency-key', 'dry-run', 'url', 'profile', 'timeout'],
  'post update': ['file', 'title', 'slug', 'category', 'tag', 'publish', 'draft', 'if-match', 'dry-run', 'url', 'profile', 'timeout'],
  'post publish': ['if-match', 'dry-run', 'url', 'profile', 'timeout'],
  'post unpublish': ['if-match', 'dry-run', 'url', 'profile', 'timeout'],
} as const;

const help = `Melos CLI · 终端写作与发布

  melos auth login --url https://blog.example.com [--name work] [--no-browser]
  melos auth login --url https://blog.example.com --token-stdin
  melos auth status [--profile work]
  melos auth use <profile>
  melos auth logout [<profile>]

  melos post list [--status draft|published|all] [--page 1] [--limit 20]
  melos post get <id> [--raw]
  melos post create [article.md | --file FILE|-] [--title TITLE] [--slug SLUG]
                    [--category NAME] [--tag TAG] [--publish] [--idempotency-key KEY]
  melos post update <id> [--file FILE|-] [--title TITLE] [--slug SLUG] [--if-match ETAG]
  melos post publish <id> [--if-match ETAG]
  melos post unpublish <id> [--if-match ETAG]

  --profile NAME   选择站点 Profile
  --url URL        选择站点根地址
  --json           输出结构化结果（或 MELOS_FORMAT=json）
  --dry-run        预演文章写入，不发送请求
  --timeout MS     单次请求超时（默认 15000 毫秒）
  --help           查看帮助
  --version        查看版本
`;

let json = process.env.MELOS_FORMAT === 'json' || process.argv.slice(2).includes('--json');

async function run(): Promise<CommandResult> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
        json: { type: 'boolean' }, url: { type: 'string' }, profile: { type: 'string' },
        name: { type: 'string' }, 'no-browser': { type: 'boolean' }, 'token-stdin': { type: 'boolean' },
        timeout: { type: 'string' }, 'dry-run': { type: 'boolean' }, raw: { type: 'boolean' },
        file: { type: 'string', short: 'f' }, title: { type: 'string' }, slug: { type: 'string' },
        category: { type: 'string', multiple: true }, tag: { type: 'string', multiple: true },
        publish: { type: 'boolean' }, draft: { type: 'boolean' }, 'if-match': { type: 'string' },
        'idempotency-key': { type: 'string' }, status: { type: 'string' }, page: { type: 'string' },
        limit: { type: 'string' },
      },
    });
  } catch {
    throw new CliError('命令参数无效，请运行 melos --help 查看用法。');
  }
  const { values, positionals: [group, command, ...args] } = parsed;
  json = values.json === true || process.env.MELOS_FORMAT === 'json';
  if (values.version) {
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    return { data: { version }, text: version };
  }
  if (values.help || group === undefined) return { data: { help }, text: help.trimEnd() };
  if (group === 'status' && command === undefined && Object.keys(values).every((key) => ['url', 'profile', 'json', 'timeout'].includes(key))) {
    const conn = await connection(values);
    await statusOnSite(conn.url, conn.token, conn.timeout);
    return { data: { url: conn.url, profile: conn.profile, authenticated: true }, text: `${conn.profile} · ${conn.url} · 已授权` };
  }
  const key = `${group} ${command ?? ''}`;
  if (!Object.hasOwn(commandOptions, key)) throw new CliError('命令不存在，请运行 melos --help 查看用法。');
  const allowed: readonly string[] = commandOptions[key as keyof typeof commandOptions];
  if (Object.keys(values).some((flag) => flag !== 'json' && !allowed.includes(flag))) {
    throw new CliError('当前命令不支持其中一个参数，请运行 melos --help 查看用法。');
  }
  const options: PostOptions = {
    url: values.url, profile: values.profile, name: values.name, noBrowser: values['no-browser'],
    tokenStdin: values['token-stdin'], timeout: values.timeout, file: values.file, title: values.title,
    slug: values.slug, category: values.category, tag: values.tag, publish: values.publish, draft: values.draft,
    dryRun: values['dry-run'], raw: values.raw, ifMatch: values['if-match'], idempotencyKey: values['idempotency-key'],
    status: values.status, limit: values.limit, page: values.page,
  };

  if (group === 'post') return runPost(command!, args, options);
  if (command === 'status') {
    if (args.length) throw new CliError('auth status 不接受位置参数。');
    const conn = await connection(options);
    await statusOnSite(conn.url, conn.token, conn.timeout);
    return { data: { profile: conn.profile, url: conn.url, authenticated: true }, text: `${conn.profile} · ${conn.url} · 已授权` };
  }
  if (command === 'use') {
    if (args.length !== 1 || !args[0]) throw new CliError('请指定要使用的 Profile。');
    await setActiveProfile(args[0]);
    return { data: { profile: args[0] }, text: `当前 Profile 已切换为 ${args[0]}。` };
  }
  if (command === 'logout') {
    if (args.length > 1 || (args.length && options.profile !== undefined)) throw new CliError('请只指定一个 Profile。');
    const name = await profileName({ ...options, name: args[0] });
    await updateProfile(name, async () => {
      const saved = await loadProfile(name);
      if (saved) await revokeProfile(saved, requestTimeout(options));
      await removeProfile(name);
    });
    return { data: { profile: name, loggedOut: true }, text: `${name} 已退出登录。` };
  }

  if (args.length || (options.name && options.profile) || (options.tokenStdin && options.noBrowser)) {
    throw new CliError('登录参数无效，请运行 melos --help 查看用法。');
  }
  const name = await profileName(options);
  const saved = await loadProfile(name);
  const url = siteUrl(options.url ?? process.env.MELOS_URL ?? saved?.url);
  const timeout = requestTimeout(options);
  let profile;
  if (options.tokenStdin) {
    const token = (await readInput('-', 1024)).trim();
    if (!/^mlt_[A-Za-z0-9_-]{43}$/u.test(token)) throw new CliError('请输入后台生成的 API Token。', 'unauthorized', 3);
    await statusOnSite(url, token, timeout);
    profile = { url, token, kind: 'manual' as const };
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
  await setActiveProfile(name);
  if (saved?.kind === 'browser') {
    await revokeProfile(saved, timeout).catch(() => process.stderr.write('旧设备凭证仍可在后台的 CLI 授权页撤销。\n'));
  }
  return {
    data: { profile: name, url, ...(profile.expiresAt && { expiresAt: profile.expiresAt }) },
    text: `已登录 ${url} · Profile ${name}`,
  };
}

try {
  const result = await run();
  process.stdout.write(json ? JSON.stringify({ ok: true, data: result.data, ...(result.meta && { meta: result.meta }) }) + '\n' : (result.text ?? '') + '\n');
} catch (error) {
  const issue = error instanceof CliError ? error : new CliError('Melos CLI 操作失败。', 'internal_error', 1);
  const { code, message, requestId } = issue;
  if (json) process.stdout.write(JSON.stringify({ ok: false, error: { code, message, ...(requestId && { requestId }) } }) + '\n');
  else process.stderr.write(`${message}${requestId ? `（请求 ${requestId}）` : ''}\n`);
  process.exitCode = issue.exitCode;
}
