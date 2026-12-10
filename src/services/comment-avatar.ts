import type { SiteConfig } from '../schema';
import type { CommentEntry } from '../store/comments';

export const DEFAULT_COMMENT_AVATAR = '/comment-avatar-default.svg';
export const DEFAULT_FAVICON_API = 'https://favicon.im/{domain}?larger=true';
export const DEFAULT_CRAVATAR_MIRROR = 'https://cravatar.cn/avatar';

function isPublicHostname(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/\.$/u, '');
  if (!clean || !clean.includes('.')) return false;
  if (clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) return false;
  // 拒绝 IPv4 / IPv6 字面量
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(clean) || clean.includes(':')) return false;
  return /^[a-z0-9.-]+$/u.test(clean);
}

/** 从访客填写的网站 URL 生成公开 Favicon 头像链接（仅在浏览器端加载，服务端不发起外网请求）。 */
export function buildSiteFaviconUrl(authorUrl: string | undefined, template = DEFAULT_FAVICON_API): string {
  if (!authorUrl) return '';
  let host = '';
  try {
    const parsed = new URL(authorUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    host = parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!isPublicHostname(host)) return '';
  const tpl = (template || DEFAULT_FAVICON_API).trim();
  if (!/^https?:\/\//iu.test(tpl) || /[<>"'\s]/u.test(tpl)) return '';
  const encoded = encodeURIComponent(host);
  return tpl.includes('{domain}') ? tpl.replace(/\{domain\}/gu, encoded) : `${tpl.replace(/\/$/u, '')}/${encoded}`;
}

/** 根据脱敏邮箱 MD5 哈希生成 Cravatar / Gravatar 头像链接。 */
export function buildCravatarUrl(
  emailHash: string | undefined,
  mirror = DEFAULT_CRAVATAR_MIRROR,
  avatarStyle = 'mp',
): string {
  if (!emailHash || !/^[a-f0-9]{32}$/u.test(emailHash)) return '';
  const base = (mirror || DEFAULT_CRAVATAR_MIRROR).trim().replace(/\/$/u, '');
  if (!/^https?:\/\//iu.test(base) || /[<>"'\s]/u.test(base)) return '';
  const d = ['wavatar', 'identicon', 'retro', 'mp'].includes(avatarStyle) ? avatarStyle : 'mp';
  return `${base}/${emailHash}?s=96&d=${d}`;
}

/** 按优先级解析单条评论的头像地址与加载失败兜底默认头像。 */
export function resolveCommentAvatar(params: {
  entry: Pick<CommentEntry, 'role' | 'authorUrl' | 'emailHash'>;
  site: Pick<SiteConfig, 'comment'>;
  ownerAvatar?: string;
  friendAvatar?: string;
}): { src: string; fallback: string } {
  const { entry, site, ownerAvatar = '', friendAvatar = '' } = params;
  const fallback = site.comment.defaultAvatar || DEFAULT_COMMENT_AVATAR;

  if (entry.role === 'owner' && ownerAvatar) {
    return { src: ownerAvatar, fallback };
  }
  if (friendAvatar) {
    return { src: friendAvatar, fallback };
  }

  const mode = site.comment.avatarSource || 'site-favicon';
  if (mode === 'default-only') {
    return { src: fallback, fallback };
  }

  const faviconUrl = buildSiteFaviconUrl(entry.authorUrl, site.comment.faviconApi);
  const cravatarUrl = buildCravatarUrl(entry.emailHash, site.comment.gravatarMirror, site.comment.avatarStyle);

  if (mode === 'cravatar') {
    return { src: cravatarUrl || faviconUrl || fallback, fallback };
  }

  // 默认 site-favicon：优先按网站 URL 拉取站点图标；无网址时退回 Cravatar（若配置）或默认头像
  return { src: faviconUrl || (site.comment.gravatarMirror ? cravatarUrl : '') || fallback, fallback };
}
