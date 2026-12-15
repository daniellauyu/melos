import { mailComment } from './comment-mail';
import MarkdownIt from 'markdown-it';
import { commentsEnabled } from '../modules/registry';
import type { ContentCommentMode, SiteConfig } from '../schema';
import { commentTargetSchema, GUESTBOOK_ID, guestbookHref } from '../schema/comments';
import { CommentError, type CommentEntry } from '../store/comments';
import type { Kind } from '../store/repo';
import { excerpt } from '../utils/markdown';
import { publicContentHref } from './admin-content';
import { clientIp, type Runtime } from './runtime';
import { parseCommentClient, resolveCommentRegion, type CommentRegionInfo } from '../utils/comment-env';
import { isRegionBlocked } from '../utils/comment-regions';
import { storeCommentMeta } from './comment-meta';

const commentMarkdown = new MarkdownIt({ html: false, breaks: true });
const renderImage = commentMarkdown.renderer.rules.image!;
commentMarkdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  tokens[index]?.attrSet('rel', 'ugc nofollow noopener noreferrer');
  return renderer.renderToken(tokens, index, options);
};
commentMarkdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index]!;
  const src = token.attrGet('src') ?? '';
  if (!URL.canParse(src)) return commentMarkdown.utils.escapeHtml(token.content);
  const url = new URL(src);
  const legacy = env.legacyImages.includes(src);
  if (url.protocol !== 'https:' || url.username || url.password || (!legacy && !env.imageHosts.includes(url.hostname))) {
    return commentMarkdown.utils.escapeHtml(token.content);
  }
  if (legacy && url.hostname === 'img.t.sinajs.cn' && url.pathname.startsWith('/t4/appstyle/expression/')) {
    token.attrSet('class', 'cmt-legacy-emoji');
  }
  token.attrSet('loading', 'lazy');
  token.attrSet('decoding', 'async');
  token.attrSet('referrerpolicy', 'no-referrer');
  return renderImage(tokens, index, options, env, renderer);
};
export const renderComment = (body: string, imageHosts: readonly string[] = [], legacyImages: readonly string[] = []) =>
  commentMarkdown.render(body, { imageHosts, legacyImages });

export function commentExcerpt(body: string, limit: number): string {
  const blocks = commentMarkdown.parse(body, {});
  const text = blocks.map((block) => {
    if (block.type === 'fence' || block.type === 'code_block') return block.content;
    return (block.children ?? []).map((token) => {
      if (token.type === 'text' || token.type === 'code_inline') return token.content;
      if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
      if (token.type === 'image') return ' [图片] ';
      return '';
    }).join('');
  }).join(' ').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(text);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : text || '查看评论';
}

export function describeCommentTarget(rt: Runtime, id: string, site: SiteConfig = rt.repo.site()) {
  if (id === GUESTBOOK_ID) {
    return { title: '留言板', href: commentsEnabled(site) ? guestbookHref : '', canPost: commentVisibility(site) === 'open' };
  }
  if (!commentTargetSchema.safeParse(id).success) return null;
  const kind = id.split('_')[0] as Kind;
  const item = rt.repo.get(kind, id);
  if (!item) return null;
  return {
    title: item.meta.title || excerpt(item.body, 60) || '动态',
    href: item.meta.comments === 'hide' ? '' : publicContentHref(item, site),
    canPost: commentVisibility(site, item.meta.comments) === 'open',
  };
}

export function publicCommentTarget(rt: Runtime, target: string, site: SiteConfig = rt.repo.site()) {
  if (commentVisibility(site) === 'hidden') return null;
  const entry = describeCommentTarget(rt, target, site);
  return entry?.href ? entry : null;
}

export function commentVisibility(site: Pick<SiteConfig, 'modules' | 'comment'>, mode?: ContentCommentMode) {
  if (!commentsEnabled(site) || mode === 'hide') return 'hidden';
  if (site.comment.closedAll) return site.comment.showWhenClosed ? 'read-only' : 'hidden';
  return mode === 'read-only' ? 'read-only' : 'open';
}

type CommentTarget = { title: string; href: string };

export type CommentAccessState =
  | { status: 'off' }
  | { status: 'closed-all' | 'closed-post'; message: string; meta?: CommentTarget }
  | { status: 'blocked-region'; message: string; regionInfo: CommentRegionInfo }
  | { status: 'open'; meta: CommentTarget; regionInfo: CommentRegionInfo };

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
  let mode: ContentCommentMode | undefined;
  let meta: CommentTarget;
  if (target === GUESTBOOK_ID) {
    meta = { title: '留言板', href: guestbookHref };
  } else {
    if (!commentTargetSchema.safeParse(target).success) return { status: 'off' };
    const kind = target.split('_')[0] as Kind;
    const item = rt.repo.get(kind, target);
    if (!item) return { status: 'off' };
    const href = publicContentHref(item, site);
    if (!href) return { status: 'off' };
    mode = item.meta.comments;
    meta = {
      title: item.meta.title || excerpt(item.body, 60) || '动态',
      href,
    };
  }

  const visibility = commentVisibility(site, mode);
  const closed = site.comment.closedAll
    ? { status: 'closed-all' as const, message: site.comment.closedAllMessage }
    : { status: 'closed-post' as const, message: site.comment.closedPostMessage };
  if (visibility === 'hidden') return closed;

  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const regionInfo = resolveCommentRegion(request, ip, rt.trustProxy);
  if (isRegionBlocked(regionInfo, site.comment.blockedRegions)) {
    return {
      status: 'blocked-region',
      message: site.comment.blockedRegionMessage || '根据当地法律法规，暂不支持评论功能。',
      regionInfo,
    };
  }

  if (visibility === 'read-only') return { ...closed, meta };
  return { status: 'open', meta, regionInfo };
}

export function publicThreads(entries: CommentEntry[], showPending?: (entry: CommentEntry) => boolean) {
  const visible = entries.filter((entry) => entry.status === 'approved' || (entry.status === 'pending' && showPending?.(entry)));
  const hiddenPending = new Set(entries.filter(entry => entry.status === 'pending' && !showPending?.(entry)).map(entry => entry.id));
  const replies = new Map<string, CommentEntry[]>();
  for (const entry of visible) {
    if (!entry.parent) continue;
    if (entry.role === 'owner' && entry.replyToId && hiddenPending.has(entry.replyToId)) continue;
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
  const entries = await rt.comments.list(target);
  const approved = new Set(entries.filter((entry) => entry.status === 'approved').map((entry) => entry.id));
  for (const thread of publicThreads(entries)) {
    for (const reply of thread.replies) {
      const recipient = reply.replyToId ?? thread.entry.id;
      if (reply.role === 'owner' && approved.has(recipient)
        && (ids.includes(thread.entry.id) || ids.includes(reply.id) || ids.includes(recipient))) {
        void mailComment(rt, reply, info);
      }
    }
  }
}

export async function replyAsOwner(rt: Runtime, input: { target: string; id: string; etag: string; body: string; approveParent?: boolean }, request: Request, address: string) {
  const ip = clientIp(request, address, rt.trustProxy);
  const { region, countryCode } = resolveCommentRegion(request, ip, rt.trustProxy);
  const { os, browser, device } = parseCommentClient(request.headers.get('user-agent') ?? '');
  const reply = await rt.repo.withLock(() => {
    const site = rt.repo.site();
    const target = describeCommentTarget(rt, input.target, site);
    if (!target) throw new CommentError(404, '评论入口不存在。');
    if (!target.canPost) {
      throw new CommentError(403, '该评论区已关闭发表。');
    }
    return rt.comments.create({
      target: input.target, parent: input.id, parentVersion: input.etag, body: input.body, approveParent: input.approveParent,
      status: 'approved', role: 'owner', author: (site.aside.authorName || site.profile.name || site.title).slice(0, 60),
      os, browser, device, region, countryCode,
    });
  });
  await storeCommentMeta(rt, reply.id, { ip, region, countryCode }).catch(() => undefined);
  const publishedIds = input.approveParent ? [reply.id, input.id, reply.parent ?? input.id] : [reply.id];
  void notifyPublished(rt, reply.target, publishedIds).catch(() => undefined);
  return reply;
}
