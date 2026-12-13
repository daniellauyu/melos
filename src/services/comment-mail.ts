import { adminHref } from '../utils/admin-path';
import nodemailer from 'nodemailer';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { commentsEnabled } from '../modules/registry';
import { commentIdSchema } from '../schema/comments';
import type { CommentEntry } from '../store/comments';
import { assertNotSymlink, atomicWrite } from '../store/fs';
import type { Runtime } from './runtime';
import { commentPermalink, commentReviewLink } from '../utils/comment-links';
import { WindowLimiter } from '../utils/security';

const emailSchema = z.email().max(160);
const pending = new Set<string>();
export const commentMailTestLimiter = new WindowLimiter(3, 60_000);

export function commentMailEnabled(rt: Runtime): boolean {
  const smtp = rt.state.getSmtpPublic();
  return smtp.enabled && Boolean(smtp.host) && emailSchema.safeParse(smtp.username).success && smtp.hasPassword;
}

async function notificationPath(rt: Runtime, id: string, suffix: 'contact' | 'sent') {
  await assertNotSymlink(rt.paths.stateDir);
  const dir = join(rt.paths.stateDir, 'comment-mail');
  await assertNotSymlink(dir);
  return { dir, file: join(dir, `${commentIdSchema.parse(id)}.${suffix}`) };
}

export async function storeCommentContact(rt: Runtime, id: string, email: string) {
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return;
  const { dir, file } = await notificationPath(rt, id, 'contact');
  await mkdir(dir, { recursive: true });
  await atomicWrite(file, parsed.data, 0o600);
}

export async function removeCommentContact(rt: Runtime, id: string) {
  const { file } = await notificationPath(rt, id, 'contact');
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

interface CommentMessage {
  kind: 'new-comment' | 'owner-reply';
  siteTitle: string;
  targetTitle: string;
  author: string;
  body: string;
  href: string;
  needsReview?: boolean;
  test?: boolean;
}

export function renderCommentMail(message: CommentMessage) {
  const { kind, siteTitle, targetTitle, author, body, href, needsReview, test } = message;
  const reply = kind === 'owner-reply';
  const title = reply ? '你的评论收到博主回复' : '你的博客有了新评论';
  const action = needsReview ? '去后台审核评论' : reply ? '查看这条回复' : '查看这条评论';
  const context = reply ? `${author} 回复了你在《${targetTitle}》中的评论。`
    : `访客 ${author} 在《${targetTitle}》中留言。`;
  const subject = `${test ? '【测试】' : ''}[${cleanHeader(siteTitle)}] ${title} · ${cleanHeader(targetTitle)}`;
  const note = test ? '这是一封测试邮件，使用示例内容。'
    : needsReview ? '这条评论正在等待审核，仅可在后台查看。' : '';
  const text = [title, context, body, note, `${action}：${href}`, `此邮件由 ${siteTitle} 自动发送。`].filter(Boolean).join('\n\n');
  const quote = escapeHtml(body).replace(/\r?\n/gu, '<br>');
  const headerColor = reply ? '#465988' : '#aa4b31';
  const headerEnd = reply ? '#596f9c' : '#ba663d';
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#f5f6f8;color:#242832;font:16px/1.65 Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid #e3e6eb;border-radius:12px">
<tr><td style="padding:20px 24px;background-color:${headerColor};background-image:linear-gradient(115deg,${headerColor},${headerEnd});color:#fff;border-radius:11px 11px 0 0;font-size:21px;font-weight:bold">${escapeHtml(title)}</td></tr>
<tr><td style="padding:24px;overflow-wrap:anywhere">
<p style="margin:0 0 14px">${escapeHtml(context)}</p>
<div style="padding:12px 16px;border-left:3px solid ${headerColor};background:#f3f5f8;margin:0 0 20px">${quote}</div>
${note ? `<p style="color:#535a68;font-size:14px">${escapeHtml(note)}</p>` : ''}
<a href="${escapeHtml(href)}" style="display:inline-block;background:${headerColor};color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(action)}</a>
</td></tr><tr><td style="border-top:1px solid #e3e6eb;padding:14px 24px;color:#535a68;font-size:13px">此邮件由 ${escapeHtml(siteTitle)} 自动发送。</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

const cleanHeader = (value: string) => value.replace(/[\r\n]+/gu, ' ').trim();
const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/gu, (char) => htmlEntities[char]!);

export function commentMailRecipient(rt: Runtime) {
  return rt.repo.site().profile.email || rt.state.getSmtpPublic().username;
}

async function sendCommentMessage(rt: Runtime, to: string, message: CommentMessage) {
  const smtp = rt.state.getSmtpConnection();
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.secure, requireTLS: !smtp.secure,
    auth: { user: smtp.username, pass: smtp.password },
    connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 10_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  await transport.sendMail({
    from: { name: smtp.fromName || message.siteTitle, address: smtp.username },
    to: { name: '', address: to },
    ...renderCommentMail(message),
  });
}

export const commentMailTestSchema = z.object({
  kind: z.enum(['new-comment', 'owner-reply']),
  to: emailSchema,
});

export async function sendCommentMailTest(rt: Runtime, { kind, to }: z.infer<typeof commentMailTestSchema>) {
  const site = rt.repo.site();
  const reply = kind === 'owner-reply';
  const href = new URL(reply ? '/comments/guestbook#comments' : adminHref({ adminBase: rt.state.adminBase() }, '/admin/comments?status=all'), site.url);
  await sendCommentMessage(rt, to, {
    kind, siteTitle: site.title, targetTitle: '示例文章',
    author: reply ? site.profile.name || site.title : '示例访客',
    body: reply ? '谢谢你的留言，欢迎再来交流！' : '你好，这是一条示例评论。',
    href: href.href, test: true,
  });
}

export async function mailComment(rt: Runtime, entry: CommentEntry, target: { href: string; title: string }) {
  const site = rt.repo.site();
  if (!commentMailEnabled(rt) || !commentsEnabled(site)) return;
  const reply = entry.role === 'owner' && Boolean(entry.parent);
  if (reply ? !site.comment.notifyReply : entry.role !== 'visitor' || !site.comment.notifyAdmin) return;
  if (pending.size >= 20 || pending.has(entry.id)) return;
  pending.add(entry.id);
  try {
    let to = commentMailRecipient(rt);
    if (reply) {
      const { file } = await notificationPath(rt, (entry.replyToId ?? entry.parent)!, 'contact');
      await assertNotSymlink(file);
      try { to = await readFile(file, 'utf8'); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw e;
      }
    }
    if (!emailSchema.safeParse(to).success) return;
    const sent = await notificationPath(rt, entry.id, 'sent');
    await assertNotSymlink(sent.file);
    try { await readFile(sent.file); return; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }

    const needsReview = entry.status !== 'approved';
    const path = needsReview
      ? commentReviewLink(new URLSearchParams({ target: entry.target, ci: entry.id }))?.review
      : commentPermalink(target.href, entry.id);
    if (!path) return;
    await sendCommentMessage(rt, to, {
      kind: reply ? 'owner-reply' : 'new-comment', siteTitle: site.title, targetTitle: target.title,
      author: entry.author, body: entry.body, href: new URL(reply ? path : adminHref({ adminBase: rt.state.adminBase() }, path), site.url).href, needsReview,
    });
    await mkdir(sent.dir, { recursive: true });
    await atomicWrite(sent.file, new Date().toISOString());
  } catch {
    void rt.operations.log('mail-failed', 'warn').catch(() => undefined);
  } finally {
    pending.delete(entry.id);
  }
}
