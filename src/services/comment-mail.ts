import nodemailer from 'nodemailer';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { commentsEnabled } from '../modules/registry';
import { commentIdSchema } from '../schema/comments';
import type { CommentEntry } from '../store/comments';
import { assertNotSymlink, atomicWrite } from '../store/fs';
import type { Runtime } from './runtime';

const emailSchema = z.email().max(160);
const pending = new Set<string>();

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

export async function mailComment(rt: Runtime, entry: CommentEntry, publicPath: string) {
  const site = rt.repo.site();
  if (!commentMailEnabled(rt) || !commentsEnabled(site)) return;
  const reply = entry.role === 'owner' && entry.parent;
  if (reply ? !site.comment.notifyReply : !site.comment.notifyAdmin) return;
  if (pending.size >= 20 || pending.has(entry.id)) return;
  pending.add(entry.id);
  try {
    const smtp = rt.state.getSmtpConnection();
    let to = site.profile.email || smtp.username;
    if (reply) {
      const { file } = await notificationPath(rt, entry.parent!, 'contact');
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
    const target = reply ? publicPath : '/admin/comments';
    const href = new URL(target, site.url);
    if (reply) href.hash = 'comments';
    const transport = nodemailer.createTransport({
      host: smtp.host, port: smtp.port, secure: smtp.secure, requireTLS: !smtp.secure,
      auth: { user: smtp.username, pass: smtp.password },
      connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 10_000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    await transport.sendMail({
      from: { name: smtp.fromName || site.title, address: smtp.username },
      to: { name: '', address: to },
      subject: reply ? '你的评论收到回复' : 'Melos 收到新评论',
      text: reply ? `你在 ${site.title} 的评论收到博主回复。\n\n${href.href}` : `${site.title} 收到新评论。\n\n${href.href}`,
    });
    await mkdir(sent.dir, { recursive: true });
    await atomicWrite(sent.file, new Date().toISOString());
  } catch {
    void rt.operations.log('mail-failed', 'warn').catch(() => undefined);
  } finally {
    pending.delete(entry.id);
  }
}
