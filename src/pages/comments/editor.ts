import type { APIRoute } from 'astro';
import { commentBodySchema, commentTargetSchema } from '../../schema/comments';
import { commentEditorConfig } from '../../services/comment-editor';
import { renderComment, resolveCommentAccess } from '../../services/comments';
import { MediaUploadError, uploadImgurImage } from '../../services/media-upload';
import { clientIp, getRuntime } from '../../services/runtime';
import { readCommentForm } from '../../utils/comment-form';
import { COMMENT_OWNER_COOKIE, commentEditorCsrf, commentOwnerToken } from '../../utils/comment-ownership';
import { safeEqual, WindowLimiter } from '../../utils/security';

const previewLimiter = new WindowLimiter(60, 60_000);
const uploadLimiter = new WindowLimiter(6, 10 * 60_000);
const uploadSiteLimiter = new WindowLimiter(80, 10 * 60_000);
let activeUploads = 0;

const json = (data: { html: string } | { url: string } | { error: string }, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request, url, clientAddress, cookies }) => {
  const intent = url.searchParams.get('intent');
  const target = commentTargetSchema.safeParse(url.searchParams.get('target'));
  if (!target.success || (intent !== 'preview' && intent !== 'upload')) return json({ error: '评论请求无效。' }, 400);

  const token = commentOwnerToken(cookies.get(COMMENT_OWNER_COOKIE)?.value);
  if (!token || !safeEqual(request.headers.get('X-Melos-CSRF') ?? '', commentEditorCsrf(token, target.data))) {
    return json({ error: '请刷新页面后再试。' }, 403);
  }
  const rt = await getRuntime();
  if (resolveCommentAccess(rt, target.data, request, clientAddress).status !== 'open') {
    return json({ error: '当前评论区不可用。' }, 404);
  }
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const config = commentEditorConfig(rt);

  if (intent === 'upload') {
    if (!config.uploadEnabled) return json({ error: '当前未开启评论图片上传。' }, 403);
    if (activeUploads >= 4 || !uploadLimiter.take(ip) || !uploadSiteLimiter.take('site')) {
      return json({ error: '图片上传过于频繁，请稍后再试。' }, 429);
    }
    activeUploads += 1;
    try {
      return json({ url: await uploadImgurImage(request, rt.state.getImgurClientId(), config.maxBytes) }, 201);
    } catch (error) {
      return error instanceof MediaUploadError
        ? json({ error: error.message }, error.status)
        : json({ error: '暂时无法上传图片，请稍后再试。' }, 502);
    } finally {
      activeUploads -= 1;
    }
  }

  if (!previewLimiter.take(ip)) return json({ error: '预览请求过于频繁，请稍后再试。' }, 429);
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return json({ error: '预览请求格式无效。' }, 415);
  }
  const form = await readCommentForm(request).catch(() => null);
  const body = commentBodySchema.safeParse(form?.get('body'));
  return body.success ? json({ html: renderComment(body.data, config.hosts) }) : json({ error: '请输入 1–2000 字的评论。' }, 400);
};
