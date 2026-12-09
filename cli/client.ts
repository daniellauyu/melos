import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { assertNotSymlink, atomicWrite } from '../src/store/fs';
import { randomToken, sha256Hex } from '../src/utils/security';

export class CliError extends Error {
  constructor(message: string, readonly code = 'invalid_arguments', readonly exitCode = 2, readonly requestId?: string) {
    super(message);
  }
}

export interface Options {
  url?: string;
  profile?: string;
  name?: string;
  tokenStdin?: boolean;
  noBrowser?: boolean;
  timeout?: string;
}

const configDir = () => process.env.MELOS_CONFIG_DIR ||
  path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'melos');
const profileSchema = z.object({
  url: z.string(), token: z.string(), kind: z.enum(['browser', 'manual']), expiresAt: z.number().optional(),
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
  token?: string; method?: string; body?: unknown; headers?: Record<string, string>; timeout: number;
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
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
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
  const profile = await profileName(options);
  const saved = await loadProfile(profile);
  const url = siteUrl(options.url ?? process.env.MELOS_URL ?? saved?.url);
  const token = process.env.MELOS_TOKEN || (saved?.url === url ? saved.token : undefined);
  if (!token) throw new CliError('当前站点尚未授权，请运行 melos auth login。', 'unauthorized', 3);
  if (!/^[!-~]+$/u.test(token)) throw new CliError('API Token 格式无效。', 'unauthorized', 3);
  return { profile, url, token, timeout: requestTimeout(options) };
}

const sessionPath = '/api/v1/cli/session';
const startResponse = z.object({
  userCode: z.string().regex(/^[0-9A-F]{4}-[0-9A-F]{4}$/u),
  expiresIn: z.number().int().min(1).max(900),
  interval: z.number().int().min(1).max(30),
  verificationPath: z.literal('/admin/cli'),
});

export function statusOnSite(url: string, token: string, timeout: number) {
  return request(url, '/api/v1/posts?limit=1', { token, timeout });
}

export async function browserLogin(url: string, name: string, options: Options, timeout: number): Promise<Profile> {
  const token = `mlc_${randomToken(32)}`;
  const start = await request(url, sessionPath, {
    timeout, method: 'POST', body: { tokenHash: sha256Hex(token), label: `${name} · ${hostname()}`.slice(0, 100) },
  });
  const parsed = startResponse.safeParse(start.data);
  if (!parsed.success || start.status !== 201) throw new CliError('站点返回的 CLI 授权信息无效。', 'invalid_response', 1);
  const { userCode, expiresIn, interval, verificationPath } = parsed.data;
  const verification = url + verificationPath;
  process.stderr.write(`请在浏览器登录并输入验证码 ${userCode}\n授权地址 ${verification}\n`);
  if (!options.noBrowser) {
    const [program, args] = process.platform === 'darwin' ? ['open', [verification]]
      : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', verification]] : ['xdg-open', [verification]];
    execFile(program, args, { timeout: 5000, windowsHide: true }, (error) => {
      if (error) process.stderr.write('浏览器未能自动打开，可以复制上方地址。\n');
    });
  }
  const deadline = Date.now() + expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(Math.min(interval * 1000, deadline - Date.now()));
    if (Date.now() >= deadline) break;
    const result = await request(url, sessionPath, { method: 'PUT', token, timeout: Math.min(timeout, deadline - Date.now()) });
    if (result.status === 202) continue;
    const authorized = z.object({ status: z.literal('authorized'), expiresAt: z.number().int().min(1) }).safeParse(result.data);
    if (!authorized.success) throw new CliError('站点返回的授权状态无效。', 'invalid_response', 1);
    return { url, token, kind: 'browser', expiresAt: authorized.data.expiresAt };
  }
  throw new CliError('浏览器授权超时，请重新运行 melos auth login。', 'authorization_expired', 3);
}

export async function revokeProfile(profile: Profile, timeout: number) {
  if (profile.kind === 'browser') {
    await request(siteUrl(profile.url), sessionPath, { method: 'DELETE', token: profile.token, timeout });
  }
}
