import type { APIRoute } from 'astro';
import { z } from 'zod';
import { commentsEnabled } from '../../../modules/registry';
import { commentIdSchema, commentStatusSchema, commentTargetSchema } from '../../../schema/comments';
import { apiError, authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { notifyPublished } from '../../../services/comments';
import { getRuntime } from '../../../services/runtime';
import { CommentError } from '../../../store/comments';
import type { CommentEntry } from '../../../store/comments';

const headers = { 'Cache-Control': 'no-store' };
const moderation = z.strictObject({ id: commentIdSchema, target: commentTargetSchema, status: commentStatusSchema });
const apiComment = ({ ownerProof: _ownerProof, ...entry }: CommentEntry) => entry;

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!commentsEnabled(rt.repo.site())) return apiError('not_found', '评论模块未启用', requestId);
  const status = url.searchParams.get('status') ?? 'pending';
  if (status !== 'all' && !commentStatusSchema.safeParse(status).success) return apiError('bad_request', '评论状态无效', requestId);
  const target = url.searchParams.get('target');
  if (target && !commentTargetSchema.safeParse(target).success) return apiError('bad_request', '评论目标无效', requestId);
  const page = Number(url.searchParams.get('page') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    return apiError('bad_request', '分页参数无效', requestId);
  }
  try {
    const { entries } = await rt.comments.collect();
    const items = entries.filter((entry) => (status === 'all' || entry.status === status) && (!target || entry.target === target))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
    return Response.json({ items: items.slice((page - 1) * limit, page * limit).map(apiComment), page, limit, total: items.length }, { headers });
  } catch (error) { return mapError(error, requestId); }
};

export const PATCH: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!commentsEnabled(rt.repo.site())) return apiError('not_found', '评论模块未启用', requestId);
  const etag = ifMatchOf(request);
  if (!etag) return apiError('bad_request', '审核评论须提供 If-Match', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const input = moderation.safeParse(body.value);
  if (!input.success) return apiError('validation_error', '评论 ID、目标或状态无效', requestId);
  const { id, target, status } = input.data;
  try {
    const item = await rt.comments.moderate(target, id, etag, status);
    if (status === 'approved') void notifyPublished(rt, target, [id]).catch(() => undefined);
    return Response.json(apiComment(item), { headers: { ...headers, ETag: item.etag } });
  } catch (error) {
    if (error instanceof CommentError) {
      const code = error.status === 404 ? 'not_found' : error.status === 409 || error.status === 412 ? 'precondition_failed' : 'validation_error';
      return apiError(code, error.message, requestId);
    }
    return mapError(error, requestId);
  }
};
