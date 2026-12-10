import { createHash } from 'node:crypto';
import type { APIRoute } from 'astro';
import { getRuntime, clientIp } from '../../services/runtime';
import { readSession, SESSION_COOKIE } from '../../services/admin';
import { commentMailEnabled, mailComment, removeCommentContact, storeCommentContact } from '../../services/comment-mail';
import { removeCommentMeta, storeCommentMeta } from '../../services/comment-meta';
import { publicCommentTarget, resolveCommentAccess } from '../../services/comments';
import {
  commentAuthorSchema,
  commentAuthorUrlSchema,
  commentBodySchema,
  commentIdSchema,
} from '../../schema/comments';
import { parseCommentClient, resolveCommentRegion } from '../../utils/comment-env';
import { isRegionBlocked, resolveInitialCommentStatus } from '../../utils/comment-regions';
import { isHttpsRequest, safeEqual, sha256Hex } from '../../utils/security';
import {
  COMMENT_OWNER_COOKIE, commentLikeCsrf, commentOwnerCookieOptions, commentOwnerToken, commentRemovalCsrf, newCommentOwnerToken,
} from '../../utils/comment-ownership';
import { CommentError } from '../../store/comments';

const MAX_FORM_BYTES = 24_000;

async function commentForm(request: Request): Promise<URLSearchParams | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_FORM_BYTES) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    return new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)));
  } finally {
    reader.releaseLock();
  }
}

export const POST: APIRoute = async ({ request, url, clientAddress, cookies, redirect }) => {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return new Response('不支持的评论表单类型。', { status: 415 });
  }
  let form;
  try {
    form = await commentForm(request);
  } catch {
    return new Response('无法读取评论表单。', { status: 400 });
  }
  if (!form) return new Response('评论表单过大或为空。', { status: 413 });

  const rt = await getRuntime();
  const target = form.get('target') ?? '';
  const initial = publicCommentTarget(rt, target);
  if (!initial) return new Response('评论入口不存在。', { status: 404 });

  const page = Number(form.get('cp'));
  const targetNotice = (href: string, result: string, hash = 'comments') => {
    const query = new URLSearchParams({ comment: result });
    if (Number.isSafeInteger(page) && page > 1) query.set('cp', String(page));
    if (form.get('cs') === 'likes') query.set('cs', 'likes');
    return redirect(`${href}?${query}#${hash}`, 303);
  };

  const adminSession = cookies.get(SESSION_COOKIE)?.value;
  const isOwner = Boolean(readSession(rt.state, adminSession));
  const browserToken = commentOwnerToken(cookies.get(COMMENT_OWNER_COOKIE)?.value);
  if (form.get('operation') === 'like') {
    const id = commentIdSchema.safeParse(form.get('id'));
    const liked = form.get('liked');
    if (!id.success || (liked !== '1' && liked !== '0')) {
      return Response.json({ error: '喜欢请求无效。' }, { status: 400 });
    }
    if (!browserToken || !safeEqual(form.get('csrf') ?? '', commentLikeCsrf(browserToken, target))) {
      return Response.json({ error: '请刷新页面后再试。' }, { status: 403 });
    }
    const ip = clientIp(request, clientAddress, rt.trustProxy);
    if (!rt.likeLimiter.take(`comment:${ip}`)) {
      return Response.json({ error: '操作过于频繁，请稍后再试。' }, { status: 429 });
    }
    try {
      return await rt.repo.withLock(async () => {
        const access = resolveCommentAccess(rt, target, request, clientAddress);
        if (access.status === 'open') {
          const entries = await rt.comments.list(target);
          const entry = entries.find((candidate) => candidate.id === id.data);
          const parent = entry?.parent && entries.find((candidate) => candidate.id === entry.parent);
          if (entry?.status === 'approved' && (!entry.parent || (parent && (parent.status === 'approved' || parent.authorDeletion === 'public')))) {
            return Response.json(await rt.operations.setCommentLike(target, id.data, browserToken, liked === '1'));
          }
        }
        return Response.json({ error: '这条评论目前不可用。' }, { status: 404 });
      });
    } catch {
      return Response.json({ error: '暂时无法保存喜欢，请稍后再试。' }, { status: 503 });
    }
  }
  if (form.get('operation') === 'delete') {
    const id = commentIdSchema.safeParse(form.get('id'));
    const csrf = form.get('csrf') ?? '';
    if (!id.success) return new Response('无法删除这条评论。', { status: 404 });
    const asVisitor = Boolean(browserToken && safeEqual(csrf, commentRemovalCsrf(browserToken, target, id.data)));
    const asOwner = Boolean(isOwner && adminSession && safeEqual(csrf, commentRemovalCsrf(adminSession, target, id.data)));
    if (!asVisitor && !asOwner) return new Response('无法验证删除权限，请刷新后重试。', { status: 403 });

    try {
      return await rt.repo.withLock(async () => {
        const current = publicCommentTarget(rt, target);
        if (!current) return new Response('评论入口不存在。', { status: 404 });
        await rt.comments.removeByAuthor(target, id.data, asVisitor ? browserToken : undefined, asOwner);
        await Promise.all([removeCommentContact(rt, id.data), removeCommentMeta(rt, id.data)]);
        return targetNotice(current.href, 'deleted');
      });
    } catch (error) {
      if (error instanceof CommentError) return new Response(error.message, { status: error.status });
      return targetNotice(initial.href, 'unavailable');
    }
  }

  const author = commentAuthorSchema.safeParse(form.get('author'));
  const body = commentBodySchema.safeParse(form.get('body'));
  const rawUrl = (form.get('authorUrl') ?? '').trim();
  const authorUrl = commentAuthorUrlSchema.safeParse(rawUrl);
  const rawParent = (form.get('parent') ?? '').trim();
  const parent = rawParent ? commentIdSchema.safeParse(rawParent) : { success: true as const, data: undefined };

  if (!author.success || !body.success || !authorUrl.success || !parent.success) {
    return targetNotice(initial.href, 'invalid');
  }
  // 蜜罐字段拦截机器人（仅针对访客）
  if (!isOwner && form.get('website')) return targetNotice(initial.href, 'pending');

  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const regionInfo = resolveCommentRegion(request, ip, rt.trustProxy);
  const preSite = rt.repo.site();
  if (isRegionBlocked(regionInfo, preSite.comment.blockedRegions)) {
    return new Response(preSite.comment.blockedRegionMessage || '根据当地法律法规，暂不支持评论功能。', { status: 403 });
  }
  if (!isOwner && !rt.commentLimiter.take(ip)) return targetNotice(initial.href, 'limited');

  const rawEmail = (form.get('email') ?? '').trim().slice(0, 160);
  const identitySeed = rawEmail ? `email:${rawEmail.toLowerCase()}` : `author:${author.data.toLowerCase()}`;
  const visitorKey = sha256Hex(`melos-comment-visitor|${identitySeed}`).slice(0, 16);
  const emailHash = rawEmail
    ? createHash('md5').update(rawEmail.toLowerCase()).digest('hex')
    : undefined;
  const clientEnv = parseCommentClient(request.headers.get('user-agent') ?? '');
  const ownerToken = isOwner ? undefined : browserToken ?? newCommentOwnerToken();

  try {
    return await rt.repo.withLock(async () => {
      const site = rt.repo.site();
      const current = publicCommentTarget(rt, target, site);
      if (!current) return new Response('评论入口不存在。', { status: 404 });
      if (isRegionBlocked(regionInfo, site.comment.blockedRegions)) {
        return new Response(site.comment.blockedRegionMessage || '根据当地法律法规，暂不支持评论功能。', { status: 403 });
      }

      const role = isOwner ? 'owner' : 'visitor';
      const status = resolveInitialCommentStatus(
        isOwner,
        site.comment.requireAudit,
        regionInfo,
        site.comment.auditRegions,
      );
      const entry = await rt.comments.create({
        target,
        status,
        role,
        author: author.data,
        authorUrl: authorUrl.data || undefined,
        visitorKey,
        ownerToken,
        emailHash,
        os: clientEnv.os,
        browser: clientEnv.browser,
        device: clientEnv.device,
        region: regionInfo.region,
        countryCode: regionInfo.countryCode,
        body: body.data,
        parent: parent.data,
      });

      if (!browserToken && ownerToken) {
        cookies.set(COMMENT_OWNER_COOKIE, ownerToken, commentOwnerCookieOptions(isHttpsRequest(request, url, rt.trustProxy)));
      }

      await storeCommentMeta(rt, entry.id, {
        ip,
        region: regionInfo.region,
        countryCode: regionInfo.countryCode,
      }).catch(() => undefined);

      if (commentMailEnabled(rt)) {
        if (site.comment.notifyReply && rawEmail) {
          await storeCommentContact(rt, entry.id, rawEmail).catch(() =>
            rt.operations.log('mail-failed', 'warn').catch(() => undefined));
        }
        void mailComment(rt, entry, current.href);
      }

      return targetNotice(current.href, status, status === 'approved' ? entry.id : 'comments');
    });
  } catch {
    return targetNotice(initial.href, 'unavailable');
  }
};
