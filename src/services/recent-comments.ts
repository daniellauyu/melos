import type { SiteConfig } from '../schema';
import type { CommentEntry } from '../store/comments';
import { resolveCommentAvatar } from './comment-avatar';
import { buildCommentAuthorStats, matchFriendLink, resolveCommentBadges, type ResolvedBadge } from './comment-badges';
import { commentExcerpt, commentVisibility, publicThreads, resolveCommentAccess } from './comments';
import type { Runtime } from './runtime';

export interface RecentComment {
  author: string;
  createdAt: string;
  excerpt: string;
  targetTitle: string;
  href: string;
  avatar: ReturnType<typeof resolveCommentAvatar>;
  badges: ResolvedBadge[];
}

export async function recentPublicComments(rt: Runtime, site: SiteConfig, request: Request, address: string): Promise<RecentComment[]> {
  if (commentVisibility(site) === 'hidden') return [];
  const collected = await rt.comments.collect().catch(() => null);
  if (!collected) return [];
  const groups = new Map<string, CommentEntry[]>();
  for (const entry of collected.entries) {
    const group = groups.get(entry.target);
    if (group) group.push(entry);
    else groups.set(entry.target, [entry]);
  }

  const visible = [...groups].flatMap(([target, entries]) => {
    const access = resolveCommentAccess(rt, target, request, address, site);
    if (!('meta' in access) || !access.meta) return [];
    const { meta } = access;
    return publicThreads(entries).flatMap(({ entry, replies }) =>
      (entry.authorDeletion ? replies : [entry, ...replies]).map((item) => ({ entry: item, target: meta })));
  });
  const filtered = site.comment.hideOwnerInRecent
    ? visible.filter(({ entry }) => entry.role !== 'owner')
    : visible;
  filtered.sort((a, b) => Date.parse(b.entry.createdAt) - Date.parse(a.entry.createdAt) || b.entry.id.localeCompare(a.entry.id));
  const authorStats = buildCommentAuthorStats(collected.entries, site);
  const ownerAvatar = site.aside.authorAvatar || site.profile.avatar || (site.siteLogo ? '/logo' : '');
  return filtered.slice(0, site.aside.recentCommentsCount).map(({ entry, target }) => ({
    author: entry.author,
    createdAt: entry.createdAt,
    excerpt: commentExcerpt(entry.body, 110),
    targetTitle: target.title,
    href: `${target.href}?ci=${entry.id}#${entry.id}`,
    avatar: resolveCommentAvatar({ entry, site, ownerAvatar, friendAvatar: matchFriendLink(entry, authorStats)?.avatar }),
    badges: resolveCommentBadges(entry, site, authorStats),
  }));
}
