import { mailComment } from './comment-mail';
import MarkdownIt from 'markdown-it';
import { commentsEnabled } from '../modules/registry';
import type { SiteConfig } from '../schema';
import { commentTargetSchema, GUESTBOOK_ID, guestbookHref } from '../schema/comments';
import type { CommentEntry } from '../store/comments';
import type { Kind } from '../store/repo';
import { excerpt } from '../utils/markdown';
import { publicContentHref } from './admin-content';
import type { Runtime } from './runtime';

const restricted = new MarkdownIt('zero', { html: false, breaks: true }).enable(['emphasis', 'backticks', 'newline']);
export const renderComment = (body: string) => restricted.render(body);

export function describeCommentTarget(rt: Runtime, id: string, site: SiteConfig = rt.repo.site()) {
  if (id === GUESTBOOK_ID) return { title: '留言板', href: commentsEnabled(site) ? guestbookHref : '' };
  if (!commentTargetSchema.safeParse(id).success) return null;
  const kind = id.split('_')[0] as Kind;
  const item = rt.repo.get(kind, id);
  if (!item) return null;
  return {
    title: item.meta.title || excerpt(item.body, 60) || '动态',
    href: item.meta.comments === 'hide' ? '' : publicContentHref(item, site),
  };
}

export function publicCommentTarget(rt: Runtime, target: string, site: SiteConfig = rt.repo.site()) {
  if (!commentsEnabled(site)) return null;
  const entry = describeCommentTarget(rt, target, site);
  return entry?.href ? entry : null;
}

export function publicThreads(entries: CommentEntry[]) {
  const approved = entries.filter((entry) => entry.status === 'approved');
  const replies = new Map<string, CommentEntry[]>();
  for (const entry of approved) {
    if (!entry.parent) continue;
    const thread = replies.get(entry.parent) ?? [];
    thread.push(entry);
    replies.set(entry.parent, thread);
  }
  const byTime = (a: CommentEntry, b: CommentEntry) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id);
  return approved.filter((entry) => !entry.parent).sort((a, b) => byTime(b, a))
    .map((entry) => ({ entry, replies: (replies.get(entry.id) ?? []).sort(byTime) }));
}

export async function notifyPublished(rt: Runtime, target: string, ids: string[]) {
  const info = publicCommentTarget(rt, target);
  if (!info) return;
  const threads = publicThreads(await rt.comments.list(target));
  for (const thread of threads) {
    for (const reply of thread.replies) {
      if (ids.includes(thread.entry.id) || ids.includes(reply.id)) void mailComment(rt, reply, info.href);
    }
  }
}
