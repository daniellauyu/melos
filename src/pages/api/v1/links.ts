import type { APIRoute } from 'astro';
import { z } from 'zod';
import { apiError, authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { friendEtag, friendId } from '../../../services/friend-links';
import { friendStatus } from '../../../schema/friend-links';
import { getRuntime } from '../../../services/runtime';

const idSchema = z.string().regex(/^[a-f0-9]{24}$/u);
const headers = { 'Cache-Control': 'no-store' };

export const GET: APIRoute = async ({ request, clientAddress, url }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const site = rt.repo.site();
  if (!site.modules.links) return apiError('not_found', '友链模块未启用', requestId);
  const id = url.searchParams.get('id');
  if (id !== null) {
    if (!idSchema.safeParse(id).success) return apiError('bad_request', '友链 ID 无效', requestId);
    const link = site.links.find((entry) => friendId(entry) === id);
    return link ? Response.json({ id, ...link }, { headers: { ...headers, ETag: friendEtag(link) } })
      : apiError('not_found', '友链不存在', requestId);
  }
  const status = url.searchParams.get('status') ?? 'pending';
  const page = Number(url.searchParams.get('page') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 20);
  if ((status !== 'all' && !friendStatus.safeParse(status).success) || !Number.isSafeInteger(page) || page < 1
      || !Number.isInteger(limit) || limit < 1 || limit > 50) return apiError('bad_request', '状态或分页参数无效', requestId);
  const links = site.links.filter((entry) => status === 'all' || entry.status === status);
  return Response.json({
    items: links.slice((page - 1) * limit, page * limit).map((entry) => ({ id: friendId(entry), ...entry })),
    total: links.length, page, limit,
  }, { headers });
};

export const PATCH: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.links) return apiError('not_found', '友链模块未启用', requestId);
  const etag = ifMatchOf(request);
  if (!etag) return apiError('bad_request', '更新友链须提供 If-Match', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const input = z.strictObject({ id: idSchema, action: z.enum(['approve', 'check']).default('approve') }).safeParse(body.value);
  if (!input.success) return apiError('validation_error', '友链 ID 无效', requestId);
  try {
    const { id, action } = input.data;
    const item = await rt.friendLinks.moderate(id, etag, action);
    return Response.json({ id, ...item }, { headers: { ...headers, ETag: friendEtag(item) } });
  } catch (error) {
    return mapError(error, requestId);
  }
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!rt.repo.site().modules.links) return apiError('not_found', '友链模块未启用', requestId);
  void rt.friendLinks.scan().catch(() => console.error('[friend-links] Unable to complete the backlink check.'));
  return Response.json({ running: true }, { status: 202, headers });
};
