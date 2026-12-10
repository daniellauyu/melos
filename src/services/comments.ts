import { mailComment } from './comment-mail';
import MarkdownIt from 'markdown-it';
import { commentsEnabled } from '../modules/registry';
import type { SiteConfig } from '../schema';
import { commentTargetSchema, GUESTBOOK_ID, guestbookHref } from '../schema/comments';
import type { CommentEntry } from '../store/comments';
import type { Kind } from '../store/repo';
import { excerpt } from '../utils/markdown';
import { publicContentHref } from './admin-content';
import { clientIp, type Runtime } from './runtime';
import { parseCommentClient, resolveCommentRegion, type CommentRegionInfo } from '../utils/comment-env';
import { isRegionBlocked } from '../utils/comment-regions';
import { storeCommentMeta } from './comment-meta';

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
  if (!commentsEnabled(site) || site.comment.closedAll) return null;
  const entry = describeCommentTarget(rt, target, site);
  return entry?.href ? entry : null;
}

export type CommentAccessState =
  | { status: 'off' }
  | { status: 'closed-all'; message: string }
  | { status: 'closed-post'; message: string }
  | { status: 'blocked-region'; message: string; regionInfo: CommentRegionInfo }
  | { status: 'open'; meta: { title: string; href: string }; regionInfo: CommentRegionInfo };

/** 计算当前请求对指定评论目标的可见与可提交状态（整站关闭 / 单篇关闭 / 地区屏蔽 / 正常开放）。 */
export function resolveCommentAccess(
  rt: Runtime,
  target: string,
  request: Request,
  clientAddress: string,
  site: SiteConfig = rt.repo.site(),
): CommentAccessState {
  if (!commentsEnabled(site)) return { status: 'off' };

  // 先核实目标内容本身是公开可访问的（草稿或所属内容模块关闭时绝不泄露评论提示卡片）
  let itemClosed = false;
  let meta: { title: string; href: string } | null = null;
  if (target === GUESTBOOK_ID) {
    meta = { title: '留言板', href: guestbookHref };
  } else {
    if (!commentTargetSchema.safeParse(target).success) return { status: 'off' };
    const kind = target.split('_')[0] as Kind;
    const item = rt.repo.get(kind, target);
    if (!item) return { status: 'off' };
    const href = publicContentHref(item, site);
    if (!href) return { status: 'off' };
    itemClosed = item.meta.comments === 'hide';
    meta = {
      title: item.meta.title || excerpt(item.body, 60) || '动态',
      href,
    };
  }

  if (site.comment.closedAll) {
    return {
      status: 'closed-all',
      message: site.comment.closedAllMessage || '博主关闭了所有页面的评论',
    };
  }

  if (itemClosed) {
    return {
      status: 'closed-post',
      message: site.comment.closedPostMessage || '当前文章无法评论',
    };
  }

  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const regionInfo = resolveCommentRegion(request, ip, rt.trustProxy);
  if (isRegionBlocked(regionInfo, site.comment.blockedRegions)) {
    return {
      status: 'blocked-region',
      message: site.comment.blockedRegionMessage || '根据当地法律法规，暂不支持评论功能。',
      regionInfo,
    };
  }

  return { status: 'open', meta, regionInfo };
}

export function publicThreads(entries: CommentEntry[], showPending?: (entry: CommentEntry) => boolean) {
  const visible = entries.filter((entry) => entry.status === 'approved' || (entry.status === 'pending' && showPending?.(entry)));
  const replies = new Map<string, CommentEntry[]>();
  for (const entry of visible) {
    if (!entry.parent) continue;
    const thread = replies.get(entry.parent) ?? [];
    thread.push(entry);
    replies.set(entry.parent, thread);
  }
  const byTime = (a: CommentEntry, b: CommentEntry) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id);
  const roots = visible.filter((entry) => !entry.parent);
  roots.push(...entries.filter((entry) => !entry.parent && entry.authorDeletion === 'public' && replies.has(entry.id)));
  return roots.sort((a, b) => byTime(b, a))
    .map((entry) => ({ entry, replies: (replies.get(entry.id) ?? []).sort(byTime) }));
}

export const POPULAR_COMMENT_MIN_LIKES = 3;

export function sortCommentThreads(
  threads: ReturnType<typeof publicThreads>,
  likes: Readonly<Record<string, readonly string[]>>,
  mostLiked: boolean,
) {
  const priority = (entry: CommentEntry) => {
    const total = entry.status === 'approved' ? (likes[entry.id]?.length ?? 0) : 0;
    return mostLiked || total >= POPULAR_COMMENT_MIN_LIKES ? total : 0;
  };
  // 同优先级保留原本的时间倒序，回复继续按对话顺序展示。
  return [...threads].sort((a, b) => priority(b.entry) - priority(a.entry));
}

export async function notifyPublished(rt: Runtime, target: string, ids: string[]) {
  const info = publicCommentTarget(rt, target);
  if (!info) return;
  const threads = publicThreads(await rt.comments.list(target));
  for (const thread of threads) {
    for (const reply of thread.replies) {
      if ((thread.entry.status === 'approved' && ids.includes(thread.entry.id)) || ids.includes(reply.id)) {
        void mailComment(rt, reply, info.href);
      }
    }
  }
}

export async function replyAsOwner(rt: Runtime, input: { target: string; id: string; etag: string; body: string }, request: Request, address: string) {
  const site = rt.repo.site();
  const ip = clientIp(request, address, rt.trustProxy);
  const { region, countryCode } = resolveCommentRegion(request, ip, rt.trustProxy);
  const { os, browser, device } = parseCommentClient(request.headers.get('user-agent') ?? '');
  const reply = await rt.comments.create({
    target: input.target, parent: input.id, parentVersion: input.etag, body: input.body,
    status: 'approved', role: 'owner', author: (site.aside.authorName || site.profile.name || site.title).slice(0, 60),
    os, browser, device, region, countryCode,
  });
  await storeCommentMeta(rt, reply.id, { ip, region, countryCode }).catch(() => undefined);
  void notifyPublished(rt, reply.target, [reply.id]).catch(() => undefined);
  return reply;
}
