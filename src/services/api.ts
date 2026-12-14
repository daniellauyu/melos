import { createHash } from 'node:crypto';
import { ZodError } from 'zod';
import { clientIp, type Runtime } from './runtime';
import { sha256Hex } from '../utils/security';
import { stableStringify } from '../utils/ulid';
import { RepoError } from '../store/repo';
import { PathSafetyError } from '../store/fs';

export const MAX_BODY_BYTES = 1024 * 1024;

export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation_error'
  | 'invalid_json'
  | 'payload_too_large'
  | 'conflict'
  | 'precondition_failed'
  | 'too_many_requests'
  | 'bad_request'
  | 'unsupported_media_type'
  | 'upstream_error'
  | 'unavailable'
  | 'internal_error';

const STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 422,
  invalid_json: 400,
  payload_too_large: 413,
  conflict: 409,
  precondition_failed: 412,
  too_many_requests: 429,
  bad_request: 400,
  unsupported_media_type: 415,
  upstream_error: 502,
  unavailable: 503,
  internal_error: 500,
};

export function requestIdOf(request: Request): string {
  const incoming = request.headers.get('x-request-id');
  if (incoming && /^[A-Za-z0-9_-]{1,64}$/.test(incoming)) return incoming;
  return createHash('sha256').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 16);
}

/** 统一错误结构：{ code, message, requestId }，不包含任何凭证信息。 */
export function apiError(code: ApiErrorCode, message: string, requestId: string, headers: HeadersInit = {}): Response {
  return Response.json(
    { code, message, requestId },
    { status: STATUS[code], headers: { 'Cache-Control': 'no-store', ...headers } },
  );
}

export function formatZodIssue(err: ZodError): string {
  const first = err.issues[0];
  const field = first?.path.join('.') ?? '';
  return field ? `${field}: ${first?.message}` : (first?.message ?? '校验失败');
}

/** 校验图片 URL 是否在站点允许的域名白名单内；白名单为空时不限制。返回首个被拒的域名。 */
export function blockedMediaHost(urls: readonly (string | undefined)[], allowedHosts: readonly string[]): string | undefined {
  if (allowedHosts.length === 0) return undefined;
  const allowed = new Set(allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean));
  if (allowed.size === 0) return undefined;
  for (const raw of urls) {
    if (!raw) continue;
    const host = new URL(raw).hostname.toLowerCase();
    if (!allowed.has(host)) return host;
  }
  return undefined;
}

/** 将业务异常映射为统一错误响应；未知异常记录通用信息，不泄露堆栈。 */
export function mapError(err: unknown, requestId: string): Response {
  if (err instanceof RepoError) {
    const code: ApiErrorCode =
      err.code === 'not_found' ? 'not_found'
        : err.code === 'precondition_failed' ? 'precondition_failed'
          : err.code === 'conflict' ? 'conflict'
            : 'validation_error';
    return apiError(code, err.message, requestId);
  }
  if (err instanceof ZodError) {
    return apiError('validation_error', formatZodIssue(err), requestId);
  }
  if (err instanceof PathSafetyError) return apiError('bad_request', '非法路径', requestId);
  console.error(`[api] internal error requestId=${requestId}`);
  return apiError('internal_error', '服务器内部错误', requestId);
}

/** 校验 Bearer Token；失败时按 IP 限流并返回错误响应。 */
export function authenticate(
  request: Request,
  rt: Runtime,
  clientAddress?: string,
  permission?: 'posts' | 'posts-read' | 'read' | 'publish' | 'manage',
): { ok: true; tokenKey: string } | { ok: false; response: Response } {
  const requestId = requestIdOf(request);
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/.exec(header);
  const token = match?.[1];
  const device = token && permission ? rt.state.cliCredential(token) : undefined;
  const scope = device?.scope;
  const deviceAllowed = device && (scope === 'manage' || scope === 'publish' && permission !== 'manage' ||
    scope === 'read' && (permission === 'read' || permission === 'posts-read') ||
    !scope && (permission === 'posts' || permission === 'posts-read'));
  if (!token || !rt.state.isInstalled() || !(rt.state.verifyApiToken(token) || deviceAllowed)) {
    if (!rt.apiAuthLimiter.take(ip)) {
      return { ok: false, response: apiError('too_many_requests', '鉴权失败次数过多，请稍后重试', requestId, { 'Retry-After': '60' }) };
    }
    return { ok: false, response: apiError('unauthorized', '缺少或无效的 API Token', requestId, { 'WWW-Authenticate': 'Bearer' }) };
  }
  const tokenKey = sha256Hex(token);
  if (!rt.apiLimiter.take(tokenKey)) {
    return { ok: false, response: apiError('too_many_requests', '请求过于频繁，请稍后重试', requestId, { 'Retry-After': '60' }) };
  }
  return { ok: true, tokenKey };
}

/** 读取 JSON 请求体，限制大小。 */
export async function readJson(request: Request, maxBytes = MAX_BODY_BYTES): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const requestId = requestIdOf(request);
  const oversized = () => ({ ok: false as const, response: apiError('payload_too_large', `请求体超过 ${maxBytes / 1024 ** 2} MB 上限`, requestId) });
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > maxBytes) return oversized();
  const reader = request.body?.getReader();
  try {
    let size = 0;
    const chunks: Uint8Array[] = [];
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return oversized();
        }
        chunks.push(value);
      }
    }
    const text = Buffer.concat(chunks, size).toString('utf8');
    return { ok: true, value: text ? JSON.parse(text) : {} };
  } catch {
    return { ok: false, response: apiError('invalid_json', '请求体不是合法 JSON', requestId) };
  } finally {
    reader?.releaseLock();
  }
}

/** 幂等：同键同请求返回已保存结果；同键不同内容返回 409。 */
export async function withIdempotency(
  request: Request,
  rt: Runtime,
  requestBody: unknown,
  run: () => Promise<{ status: number; body: unknown }>,
): Promise<Response> {
  const requestId = requestIdOf(request);
  const key = request.headers.get('idempotency-key');
  if (!key) {
    const out = await run();
    return Response.json(out.body, { status: out.status, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) {
    return apiError('bad_request', 'Idempotency-Key 格式不正确（8–128 位字母、数字、_ 或 -）', requestId);
  }
  const digest = sha256Hex(`${request.method} ${new URL(request.url).pathname}\n${stableStringify(requestBody)}`);

  return rt.state.withLock(async () => {
    const prior = rt.state.getIdempotency(key);
    if (prior) {
      if (prior.requestHash !== digest) {
        return apiError('conflict', '同一 Idempotency-Key 对应了不同的请求内容', requestId);
      }
      return new Response(prior.body, {
        status: prior.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Idempotent-Replayed': 'true', 'Cache-Control': 'no-store' },
      });
    }
    const out = await run();
    const body = JSON.stringify(out.body);
    await rt.state.setIdempotencyUnlocked(key, { requestHash: digest, status: out.status, body });
    return Response.json(out.body, { status: out.status, headers: { 'Cache-Control': 'no-store' } });
  });
}

/** 将 If-Match 头取出（可选）。 */
export function ifMatchOf(request: Request): string | undefined {
  const v = request.headers.get('if-match');
  return v ? v.trim() : undefined;
}

export function clientKey(request: Request, rt: Runtime, fallback: string | undefined): string {
  return clientIp(request, fallback, rt.trustProxy);
}
