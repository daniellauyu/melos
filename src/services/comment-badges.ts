import type { BadgeStyle, SiteConfig } from '../schema';
import type { CommentEntry } from '../store/comments';

type FriendIdentity = Pick<SiteConfig['links'][number], 'title' | 'avatar' | 'url' | 'placement'>;

export interface ResolvedBadge {
  friendPlacement?: FriendIdentity['placement'];
  kind: 'owner' | 'friend' | 'custom' | 'level';
  label: string;
  style?: BadgeStyle;
  color?: string;
  tier?: number;
  title: string;
}

export interface CommentAuthorStats {
  byVisitorKey: Map<string, number>;
  byAuthor: Map<string, number>;
  byHost: Map<string, number>;
  friendDomains: Map<string, FriendIdentity>;
  friendNames: Map<string, FriendIdentity>;
}

export function normalizeHost(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return raw.trim().toLowerCase().replace(/^https?:\/\//u, '').replace(/^www\./u, '').split('/')[0] ?? '';
  }
}

/** 汇总全站已审核评论的访客活跃次数与友链索引，用于徽标与成长等级判定。 */
export function buildCommentAuthorStats(
  allApproved: readonly CommentEntry[],
  site: Pick<SiteConfig, 'links'>,
  includeInactiveFriends = false,
): CommentAuthorStats {
  const byVisitorKey = new Map<string, number>();
  const byAuthor = new Map<string, number>();
  const byHost = new Map<string, number>();
  for (const item of allApproved) {
    if (item.status !== 'approved') continue;
    if (item.visitorKey) {
      byVisitorKey.set(item.visitorKey, (byVisitorKey.get(item.visitorKey) ?? 0) + 1);
    }
    const nameKey = item.author.trim().toLowerCase();
    if (nameKey) {
      byAuthor.set(nameKey, (byAuthor.get(nameKey) ?? 0) + 1);
    }
    const hostKey = normalizeHost(item.authorUrl);
    if (hostKey) {
      byHost.set(hostKey, (byHost.get(hostKey) ?? 0) + 1);
    }
  }

  const friendDomains = new Map<string, FriendIdentity>();
  const friendNames = new Map<string, FriendIdentity>();
  for (const link of site.links) {
    if (link.status !== 'approved' && !includeInactiveFriends) continue;
    const host = normalizeHost(link.url);
    const info = { title: link.title, avatar: link.avatar, url: link.url, placement: link.placement };
    if (host) friendDomains.set(host, info);
    const key = link.title.trim().toLowerCase();
    if (key) friendNames.set(key, info);
  }

  return { byVisitorKey, byAuthor, byHost, friendDomains, friendNames };
}

export function matchFriendLink(
  entry: Pick<CommentEntry, 'author' | 'authorUrl'>,
  stats: CommentAuthorStats,
): FriendIdentity | undefined {
  const host = normalizeHost(entry.authorUrl);
  if (host && stats.friendDomains.has(host)) {
    return stats.friendDomains.get(host);
  }
  const nameKey = entry.author.trim().toLowerCase();
  if (nameKey && stats.friendNames.has(nameKey)) {
    return stats.friendNames.get(nameKey);
  }
  return undefined;
}

export function buildFriendCommentActivity(entries: readonly CommentEntry[], site: Pick<SiteConfig, 'links'>) {
  const activity = new Map<string, { count: number; latest: CommentEntry }>();
  const index = buildCommentAuthorStats([], site, true);
  for (const entry of entries) {
    if (entry.status !== 'approved' || entry.role === 'owner' || entry.authorDeletion) continue;
    const friend = matchFriendLink(entry, index);
    if (!friend) continue;
    const current = activity.get(friend.url);
    const latest = !current || Date.parse(entry.createdAt) > Date.parse(current.latest.createdAt) ? entry : current.latest;
    activity.set(friend.url, { count: (current?.count ?? 0) + 1, latest });
  }
  return activity;
}

/** 解析单条评论应展示的全部徽标（博主 / 自定义专属 / 友链好友 / 累计次数成长等级）。 */
export function resolveCommentBadges(
  entry: Pick<CommentEntry, 'role' | 'author' | 'authorUrl' | 'visitorKey'>,
  site: Pick<SiteConfig, 'comment' | 'links'>,
  stats: CommentAuthorStats,
): ResolvedBadge[] {
  const badges: ResolvedBadge[] = [];
  const cfg = site.comment;

  // 1. 博主专属徽标
  if (entry.role === 'owner') {
    badges.push({
      kind: 'owner',
      label: cfg.ownerBadgeText || '博主',
      color: cfg.ownerBadgeColor || '#d4a056',
      title: '本站博主认证',
    });
    return badges;
  }

  const authorHost = normalizeHost(entry.authorUrl);
  const authorLower = entry.author.trim().toLowerCase();

  // 2. 自定义专属徽标（按昵称或网址域名匹配）
  for (const rule of cfg.customBadges ?? []) {
    const key = rule.match.trim().toLowerCase();
    if (!key) continue;
    const keyHost = normalizeHost(key);
    if (key === authorLower || (authorHost && keyHost && authorHost === keyHost)) {
      badges.push({
        kind: 'custom',
        label: rule.label,
        style: rule.style,
        title: `专属徽标：${rule.label}`,
      });
      break;
    }
  }

  // 3. 友情链接好友徽标
  const friend = matchFriendLink(entry, stats);
  if (cfg.friendBadgeEnabled && friend) {
    badges.push({
      kind: 'friend',
      friendPlacement: friend.placement,
      label: cfg.friendBadgeText || '友链',
      color: cfg.friendBadgeColor || '#10b981',
      title: `友情链接好友 · ${friend.title}`,
    });
  }

  // 4. 成长等级徽标（按全站已公开评论次数晋级，首次来访即授予 Lv.1 徽标）
  if (cfg.levelBadgeEnabled && (cfg.levelRules?.length ?? 0) > 0) {
    const visitorCount = entry.visitorKey ? (stats.byVisitorKey.get(entry.visitorKey) ?? 0) : 0;
    const friendHostCount = friend && authorHost && authorHost === normalizeHost(friend.url)
      ? (stats.byHost.get(authorHost) ?? 0)
      : 0;
    const fallbackAuthorCount = entry.visitorKey ? 0 : (stats.byAuthor.get(authorLower) ?? 0);
    const count = Math.max(1, visitorCount, friendHostCount, fallbackAuthorCount);
    const sorted = [...cfg.levelRules].sort((a, b) => a.minCount - b.minCount);
    let matchedIdx = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (count >= sorted[i]!.minCount) matchedIdx = i;
    }
    const level = sorted[matchedIdx]!;
    const tier = matchedIdx + 1;
    badges.push({
      kind: 'level',
      label: level.label,
      style: level.style,
      tier,
      title:
        count === 1
          ? `Lv.${tier} ${level.label} · 首次来访留言`
          : `Lv.${tier} ${level.label} · 全站累计 ${count} 条评论`,
    });
  }

  return badges;
}
