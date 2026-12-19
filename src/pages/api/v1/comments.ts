import type { APIRoute } from 'astro';
import { z } from 'zod';
import { commentsEnabled } from '../../../modules/registry';
import { commentAuthorUrlSchema, commentBodySchema, commentIdSchema, commentStatusSchema, commentTargetSchema } from '../../../schema/comments';
import { apiError, authenticate, ifMatchOf, mapError, readJson, requestIdOf, withIdempotency } from '../../../services/api';
import { describeCommentTarget, notifyPublished, replyAsOwner } from '../../../services/comments';
import { getRuntime } from '../../../services/runtime';
import { CommentError } from '../../../store/comments';
import type { CommentEntry } from '../../../store/comments';

const headers = { 'Cache-Control': 'no-store' };
const moderation = z.strictObject({ id: commentIdSchema, target: commentTargetSchema, status: commentStatusSchema });
const patchComment = z.strictObject({
  id: commentIdSchema,
  target: commentTargetSchema,
  status: commentStatusSchema.optional(),
  authorUrl: commentAuthorUrlSchema,
}).refine((v) => v.status !== undefined || v.authorUrl !== undefined, '至少提供 status 或 authorUrl。');
const reply = moderation.omit({ status: true }).extend({ body: commentBodySchema });
const apiComment = ({ ownerProof: _ownerProof, ...entry }: CommentEntry) => entry;
function commentError(error: unknown, requestId: string) {
  if (!(error instanceof CommentError)) return mapError(error, requestId);
  if (error.status === 403) return apiError('forbidden', error.message, requestId);
  const code = error.status === 404 ? 'not_found' : error.status === 412 || error.status === 409
    ? 'precondition_failed' : error.status === 429 ? 'too_many_requests' : 'validation_error';
  return apiError(code, error.message, requestId);
}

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
  const id = url.searchParams.get('id');
  if (id !== null) {
    if (!target || !commentIdSchema.safeParse(id).success) return apiError('bad_request', '查询评论详情须提供有效的 id 和 target', requestId);
    try {
      const entry = (await rt.comments.list(target)).find((entry) => entry.id === id);
      return entry
        ? Response.json(apiComment(entry), { headers: { ...headers, ETag: entry.etag } })
        : apiError('not_found', '评论不存在', requestId);
    } catch (error) { return commentError(error, requestId); }
  }
  const page = Number(url.searchParams.get('page') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    return apiError('bad_request', '分页参数无效', requestId);
  }
  try {
    const entries = target ? await rt.comments.list(target) : (await rt.comments.collect()).entries;
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80).toLowerCase();
    const items = entries.filter((entry) => (status === 'all' || entry.status === status)
      && (!q || [entry.author, entry.body, describeCommentTarget(rt, entry.target)?.title].some((value) => value?.toLowerCase().includes(q))))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
    return Response.json({ items: items.slice((page - 1) * limit, page * limit).map(apiComment), page, limit, total: items.length }, { headers });
  } catch (error) { return mapError(error, requestId); }
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  if (!commentsEnabled(rt.repo.site())) return apiError('not_found', '评论模块未启用', requestId);
  const etag = ifMatchOf(request);
  if (!etag) return apiError('bad_request', '回复评论须提供 If-Match', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const input = reply.safeParse(body.value);
  if (!input.success) return apiError('validation_error', '评论 ID、目标或回复正文无效', requestId);
  return withIdempotency(request, rt, input.data, async () => {
    const entry = await replyAsOwner(rt, { ...input.data, etag }, request, clientAddress);
    return { status: 201, body: apiComment(entry) };
  }).catch((error: unknown) => commentError(error, requestId));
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
  const input = patchComment.safeParse(body.value);
  if (!input.success) return apiError('validation_error', '评论 ID、目标、状态或网址无效', requestId);
  const { id, target, status, authorUrl } = input.data;
  try {
    const item = await rt.comments.update(target, id, etag, { status, authorUrl });
    if (status === 'approved') void notifyPublished(rt, target, [id]).catch(() => undefined);
    return Response.json(apiComment(item), { headers: { ...headers, ETag: item.etag } });
  } catch (error) { return commentError(error, requestId); }
};
