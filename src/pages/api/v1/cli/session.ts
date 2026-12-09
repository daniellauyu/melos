import type { APIRoute } from 'astro';
import { z } from 'zod';
import { cliBrowserKeySchema, cliScopeSchema, loopbackCallbackSchema } from '../../../../schema/cli';
import { apiError, readJson, requestIdOf } from '../../../../services/api';
import { cliAuthorization, cliPollLimiter, cliStartLimiter, cliTokenPattern } from '../../../../services/cli-authorization';
import { clientIp, getRuntime } from '../../../../services/runtime';

const startSchema = z.object({
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/u),
  label: z.string().trim().min(1).max(100),
  scope: cliScopeSchema.optional(),
  browser: z.object({ callback: loopbackCallbackSchema, state: cliBrowserKeySchema }).optional(),
});
const headers = { 'Cache-Control': 'no-store' };

function bearer(request: Request): string | undefined {
  const token = /^Bearer\s+(\S+)$/u.exec(request.headers.get('authorization') ?? '')?.[1];
  return token && cliTokenPattern.test(token) ? token : undefined;
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const requestId = requestIdOf(request);
  if (!rt.state.isInstalled()) return apiError('not_found', '站点尚未完成安装', requestId);
  if (!cliStartLimiter.take(clientIp(request, clientAddress, rt.trustProxy))) {
    return apiError('too_many_requests', '授权请求过于频繁', requestId, { 'Retry-After': '60' });
  }
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = startSchema.safeParse(body.value);
  if (!parsed.success) return apiError('validation_error', 'CLI 授权请求无效', requestId);
  const pending = cliAuthorization.start(parsed.data.tokenHash, parsed.data.label, parsed.data.scope, parsed.data.browser);
  if (!pending) return apiError('conflict', '已存在相同授权请求，或当前等待授权的设备已达上限', requestId);
  return Response.json(pending, { status: 201, headers });
};

export const PUT: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const requestId = requestIdOf(request);
  if (!cliPollLimiter.take(clientIp(request, clientAddress, rt.trustProxy))) {
    return apiError('too_many_requests', '授权查询过于频繁', requestId, { 'Retry-After': '60' });
  }
  const token = bearer(request);
  if (!token) return apiError('unauthorized', 'CLI 凭证无效', requestId);
  const credential = rt.state.cliCredential(token);
  if (credential) return Response.json({ status: 'authorized', expiresAt: credential.expiresAt, scope: credential.scope ?? 'posts', username: rt.state.username() }, { headers });
  if (cliAuthorization.pendingFor(token)) return Response.json({ status: 'pending' }, { status: 202, headers });
  return apiError('not_found', 'CLI 授权已过期或已撤销', requestId);
};

export const DELETE: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const requestId = requestIdOf(request);
  if (!cliPollLimiter.take(clientIp(request, clientAddress, rt.trustProxy))) {
    return apiError('too_many_requests', '撤销请求过于频繁', requestId, { 'Retry-After': '60' });
  }
  const token = bearer(request);
  if (!token) return apiError('unauthorized', 'CLI 凭证无效', requestId);
  const credential = rt.state.cliCredential(token);
  if (credential) await rt.state.revokeCli(credential.id);
  return new Response(null, { status: 204, headers });
};
