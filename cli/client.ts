import { adminEntryPattern } from '../src/utils/admin-path';
import { constants } from 'node:fs';
import { mkdir, open, readFile, readdir, unlink } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { cliBrowserKeySchema, cliScopeSchema, type CliScope } from '../src/schema/cli';
import { listenForApproval, openBrowser } from './browser';
import { assertNotSymlink, atomicWrite } from '../src/store/fs';
import { randomToken, sha256Hex } from '../src/utils/security';

export class CliError extends Error {
  constructor(message: string, readonly code = 'invalid_arguments', readonly exitCode = 2, readonly requestId?: string) {
    super(message);
  }
}

export interface Options {
  url?: string;
  adminUrl?: string;
  profile?: string;
  name?: string;
  tokenStdin?: boolean;
  noBrowser?: boolean;
  device?: boolean;
  scope?: CliScope;
  timeout?: string;
}

const configDir = () => process.env.MELOS_CONFIG_DIR ||
  path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'melos');
const profileSchema = z.object({
  url: z.string(), token: z.string(), kind: z.enum(['browser', 'manual']), expiresAt: z.number().optional(), scope: cliScopeSchema.optional(), adminUrl: z.string().optional(),
});
export type Profile = z.infer<typeof profileSchema>;

function validName(name: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/u.test(name)) throw new CliError('Profile 名称须为 1–40 位字母、数字、连字符或下划线。');
  return name;
}

function profileFile(name: string): string {
  return path.join(configDir(), 'profiles', `${validName(name)}.json`);
}

async function readLocal(file: string): Promise<string | undefined> {
  try {
    await assertNotSymlink(file);
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new CliError('无法读取 Melos CLI 配置文件。', 'config_error', 1);
  }
}

export async function profileName(options: Options): Promise<string> {
  return validName(options.name ?? options.profile ?? process.env.MELOS_PROFILE ??
    (await readLocal(path.join(configDir(), 'active'))) ?? 'default');
}

export async function loadProfile(name: string): Promise<Profile | undefined> {
  const raw = await readLocal(profileFile(name));
  if (raw === undefined) return;
  try {
    return profileSchema.parse(JSON.parse(raw));
  } catch {
    throw new CliError('Melos CLI Profile 格式无效。', 'config_error', 1);
  }
}

export async function listProfiles() {
  const files = await readdir(path.join(configDir(), 'profiles')).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const active = await readLocal(path.join(configDir(), 'active'));
  return (await Promise.all(files.filter((file) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}\.json$/u.test(file)).sort().map(async (file) => {
    const name = file.slice(0, -5);
    const saved = await loadProfile(name);
    return saved && { name, url: saved.url, scope: saved.scope ?? (saved.kind === 'browser' ? 'posts' : 'api-token'), expiresAt: saved.expiresAt, active: active === name };
  }))).filter((site) => site !== undefined);
}

export async function writeProfile(name: string, profile: Profile): Promise<void> {
  const file = profileFile(name);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await atomicWrite(file, JSON.stringify(profile, null, 2) + '\n', 0o600);
}

export async function updateProfile<T>(name: string, work: () => Promise<T>): Promise<T> {
  const lock = `${profileFile(name)}.lock`;
  await mkdir(path.dirname(lock), { recursive: true, mode: 0o700 });
  let handle;
  try {
    handle = await open(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CliError('此 Profile 正在更新。若上一次操作被强制终止，可在确认无运行进程后移除对应的 .lock 文件。', 'profile_locked', 5);
    }
    throw error;
  }
  try {
    return await work();
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

export async function setActiveProfile(name: string): Promise<void> {
  if (!await loadProfile(name)) throw new CliError('Profile 不存在。', 'not_found', 4);
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await atomicWrite(path.join(configDir(), 'active'), name, 0o600);
}

export async function clearActiveProfile() {
  const file = path.join(configDir(), 'active');
  await assertNotSymlink(file);
  await unlink(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
}

export async function removeProfile(name: string): Promise<void> {
  const file = profileFile(name);
  await assertNotSymlink(file);
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export function siteUrl(raw: string | undefined): string {
  if (!raw) throw new CliError('请通过 --url、MELOS_URL 或已登录的 Profile 指定 Melos 站点。');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError('站点地址无效。');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new CliError('站点地址须使用 HTTPS，本机回环地址可以使用 HTTP。');
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new CliError('站点地址须为站点根地址，例如 https://blog.example.com。');
  }
  return url.origin;
}

export function requestTimeout(options: Options): number {
  const ms = Number(options.timeout ?? 15000);
  if (!Number.isInteger(ms) || ms < 100 || ms > 120000) throw new CliError('--timeout 需要 100–120000 毫秒。');
  return ms;
}

const apiError = z.object({ code: z.string(), message: z.string(), requestId: z.string().optional() });

export async function request(base: string, route: string, opts: {
  token?: string; method?: string; body?: unknown; form?: FormData; headers?: Record<string, string>; timeout: number;
}) {
  const headers = new Headers(opts.headers);
  headers.set('Accept', 'application/json');
  if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
  if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(base + route, {
      method: opts.method ?? 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(opts.timeout),
      body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });
    data = response.status === 204 ? null : await response.json().catch(() => undefined);
  } catch {
    throw new CliError('无法连接 Melos。请检查站点地址、HTTPS 与网络。', 'connection_error', 1);
  }
  if (!response.ok) {
    const parsed = apiError.safeParse(data);
    const codes: Record<number, number> = { 400: 2, 401: 3, 403: 3, 404: 4, 409: 5, 412: 5, 413: 2, 422: 2, 429: 6 };
    const detail = parsed.success ? parsed.data : undefined;
    const message = detail?.message ?? `Melos 返回 HTTP ${response.status}。`;
    const redact = (value: string) => opts.token ? value.replaceAll(opts.token, '[已隐藏]') : value;
    throw new CliError(redact(message), redact(detail?.code ?? `http_${response.status}`), codes[response.status] ?? 1,
      detail?.requestId === undefined ? undefined : redact(detail.requestId));
  }
  if (data === undefined) throw new CliError('站点未返回 Melos JSON 响应。', 'invalid_response', 1);
  const etag = response.headers.get('ETag');
  const replayed = response.headers.get('Idempotent-Replayed') === 'true';
  return { data, status: response.status, ...(etag && { etag }), ...(replayed && { replayed }) };
}

export async function connection(options: Options) {
  const explicitUrl = options.url ?? process.env.MELOS_SERVER ?? process.env.MELOS_URL;
  let profile = await profileName(options);
  const forced = options.profile || options.name || process.env.MELOS_PROFILE;
  let saved = await loadProfile(profile);
  if (!forced && (!saved || explicitUrl && saved.url !== siteUrl(explicitUrl)) && !process.env.MELOS_TOKEN) {
    const origin = explicitUrl && siteUrl(explicitUrl);
    const matches = (await listProfiles()).filter((candidate) => !origin || candidate.url === origin);
    if (matches.length === 1) {
      profile = matches[0]!.name;
      saved = await loadProfile(profile);
    } else if (matches.length > 1) {
      throw new CliError('有多个匹配的站点 Profile，请使用 --profile 或 melos server default。');
    }
  }
  const url = siteUrl(explicitUrl ?? saved?.url);
  if (forced && explicitUrl && saved && saved.url !== url && !process.env.MELOS_TOKEN) {
    throw new CliError('--server 与所选 Profile 的站点不一致。');
  }
  const token = process.env.MELOS_TOKEN || (saved?.url === url ? saved.token : undefined);
  if (!token) throw new CliError('当前站点尚未授权，请运行 melos auth login。', 'unauthorized', 3);
  if (!/^[!-~]+$/u.test(token)) throw new CliError('API Token 格式无效。', 'unauthorized', 3);
  return { profile, url, token, timeout: requestTimeout(options), adminUrl: options.adminUrl ?? process.env.MELOS_ADMIN_URL ?? (saved?.url === url ? saved.adminUrl : undefined) };
}

const sessionPath = '/api/v1/cli/session';
const startResponse = z.object({
  userCode: z.string().regex(/^[0-9A-F]{4}-[0-9A-F]{4}$/u),
  expiresIn: z.number().int().min(1).max(900),
  interval: z.number().int().min(1).max(30),
  verificationPath: z.enum(['/cli', '/admin/cli']),
  browserKey: cliBrowserKeySchema.optional(),
});

export function statusOnSite(url: string, token: string, timeout: number) {
  return request(url, '/api/v1/posts?limit=1', { token, timeout });
}

export async function whoami(url: string, token: string, timeout: number) {
  try {
    const response = await request(url, '/api/v1/whoami', { token, timeout });
    return z.object({
      scope: z.string(),
      expiresAt: z.number().optional(),
      username: z.string().nullable().optional(),
      source: z.string().optional(),
      version: z.string().optional(),
      theme: z.string().optional(),
      themeVersion: z.string().optional(),
    }).parse(response.data);
  } catch (error) {
    if (!(error instanceof CliError) || error.exitCode !== 4) throw error;
  }
  if (!token.startsWith('mlc_')) {
    await statusOnSite(url, token, timeout);
    return { scope: 'api-token' };
  }
  const response = await request(url, sessionPath, { method: 'PUT', token, timeout });
  const identity = authorizedResponse.safeParse(response.data);
  if (!identity.success) throw new CliError('CLI 授权尚未完成。', 'unauthorized', 3);
  const { scope, expiresAt, username } = identity.data;
  return { scope: scope ?? 'posts', expiresAt, username };
}

const authorizedResponse = z.object({
  status: z.literal('authorized'), expiresAt: z.number().int().min(1),
  scope: z.union([cliScopeSchema, z.literal('posts')]).optional(), username: z.string().optional(),
});

export function validateAdminUrl(raw: string | undefined, origin: string): string {
  if (!raw) throw new CliError('请通过 --admin-url 或 MELOS_ADMIN_URL 提供安装时保存的后台入口。');
  let parsed: URL;
  try { parsed = new URL(raw, origin); }
  catch { throw new CliError('后台入口 URL 无效。'); }
  const pathname = parsed.pathname.replace(/\/$/u, '');
  if (parsed.origin !== origin || !adminEntryPattern.test(pathname) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new CliError('请提供与站点同源的后台入口 URL。');
  }
  return origin + pathname;
}

export async function browserLogin(url: string, name: string, options: Options, timeout: number): Promise<Profile> {
  const configuredEntry = options.adminUrl ?? process.env.MELOS_ADMIN_URL;
  const adminUrl = configuredEntry ? validateAdminUrl(configuredEntry, url) : undefined;
  const token = `mlc_${randomToken(32)}`;
  const device = options.device || options.noBrowser;
  const callback = device ? undefined : await listenForApproval().catch(() => {
    throw new CliError('无法监听本机授权回调。可使用 --device 在另一台设备上授权。', 'connection_error', 1);
  });
  const timer = new AbortController();
  try {
    const start = await request(url, sessionPath, {
      timeout, method: 'POST',
      body: { tokenHash: sha256Hex(token), label: `${name} · ${hostname()}`.slice(0, 100),
        scope: options.scope ?? 'publish', browser: callback?.browser },
    });
    const parsed = startResponse.safeParse(start.data);
    if (!parsed.success || start.status !== 201 || (callback && !parsed.data.browserKey)) {
      throw new CliError('站点返回的授权信息无效，请确认服务端已升级。', 'invalid_response', 1);
    }
    const { userCode, expiresIn, interval, verificationPath, browserKey } = parsed.data;
    const entry = adminUrl ?? (verificationPath === '/admin/cli' ? url + '/admin' : validateAdminUrl(undefined, url));
    const verification = entry + '/cli' + (callback ? `?request=${browserKey}` : '');
    const message = callback ? '请在浏览器确认授权' : `请在浏览器登录并输入验证码 ${userCode}`;
    process.stderr.write(`${message}（权限 ${options.scope ?? 'publish'}）\n请打开已保存后台入口下的 /cli 页面。\n`);
    if (!options.noBrowser && !options.device) openBrowser(verification);
    const deadline = Date.now() + expiresIn * 1000;
    if (callback) {
      const completed = await Promise.race([callback.approved.then(() => true), sleep(expiresIn * 1000, false, { signal: timer.signal })]);
      if (!completed) throw new CliError('浏览器授权超时，请重新运行 melos login。', 'authorization_expired', 3);
    }
    while (Date.now() < deadline) {
      if (!callback) await sleep(Math.min(interval * 1000, deadline - Date.now()));
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const result = await request(url, sessionPath, { method: 'PUT', token, timeout: Math.min(timeout, remaining) });
      if (result.status === 202 && !callback) continue;
      const authorized = authorizedResponse.safeParse(result.data);
      if (!authorized.success) throw new CliError('站点尚未完成授权。', 'unauthorized', 3);
      const scope = authorized.data.scope;
      return { url, token, adminUrl, kind: 'browser', expiresAt: authorized.data.expiresAt, ...(scope !== 'posts' && { scope }) };
    }
    throw new CliError('浏览器授权超时，请重新运行 melos login。', 'authorization_expired', 3);
  } finally {
    timer.abort();
    callback?.close();
  }
}

export async function revokeProfile(profile: Profile, timeout: number) {
  if (profile.kind === 'browser') {
    await request(siteUrl(profile.url), sessionPath, { method: 'DELETE', token: profile.token, timeout });
  }
}
