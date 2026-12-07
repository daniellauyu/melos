import type { APIRoute } from 'astro';
import { getRuntime, clientIp } from '../../services/runtime';
import { commentMailEnabled, mailComment, storeCommentContact } from '../../services/comment-mail';
import { publicCommentTarget } from '../../services/comments';
import { commentAuthorSchema, commentBodySchema } from '../../schema/comments';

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

export const POST: APIRoute = async ({ request, clientAddress, redirect }) => {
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
  const targetNotice = (href: string, result: string) => redirect(`${href}?comment=${result}#comments`, 303);
  const author = commentAuthorSchema.safeParse(form.get('author'));
  const body = commentBodySchema.safeParse(form.get('body'));
  if (!author.success || !body.success) return targetNotice(initial.href, 'invalid');
  if (form.get('website')) return targetNotice(initial.href, 'pending');
  if (!rt.commentLimiter.take(clientIp(request, clientAddress, rt.trustProxy))) return targetNotice(initial.href, 'limited');
  try {
    return await rt.repo.withLock(async () => {
      const site = rt.repo.site();
      const current = publicCommentTarget(rt, target, site);
      if (!current) return new Response('评论入口不存在。', { status: 404 });
      const status = site.comment.requireAudit ? 'pending' : 'approved';
      const entry = await rt.comments.create({ target, status, author: author.data, body: body.data, role: 'visitor' });
      if (commentMailEnabled(rt)) {
        if (site.comment.notifyReply) {
          await storeCommentContact(rt, entry.id, form.get('email') ?? '').catch(() =>
            rt.operations.log('mail-failed', 'warn').catch(() => undefined));
        }
        void mailComment(rt, entry, current.href);
      }
      return targetNotice(current.href, status);
    });
  } catch {
    return targetNotice(initial.href, 'unavailable');
  }
};
