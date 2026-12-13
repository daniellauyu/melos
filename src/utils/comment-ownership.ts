import { hmacHex, randomToken, safeEqual } from './security';

export const COMMENT_OWNER_COOKIE = 'melos_comment_owner';
export const COMMENT_OWNER_LIKE = 'owner';

export function commentOwnerToken(value?: string): string | undefined {
  return value && /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : undefined;
}

export function newCommentOwnerToken(): string {
  return randomToken();
}

export function commentOwnerProof(token: string, id: string): string {
  return hmacHex(token, `comment-owner:${id}`);
}

export function ownsComment(
  entry: { id: string; role: 'visitor' | 'owner'; ownerProof?: string },
  token: string | undefined,
  isOwner: boolean,
): boolean {
  if (entry.role === 'owner') return isOwner;
  return Boolean(token && entry.ownerProof && safeEqual(entry.ownerProof, commentOwnerProof(token, entry.id)));
}

export function commentRemovalCsrf(token: string, target: string, id: string): string {
  return hmacHex(token, `remove-comment:${target}:${id}`);
}

export function commentLikeProof(token: string, id: string): string {
  return hmacHex(token, `comment-like:${id}`);
}

export function commentLikeCsrf(token: string, target: string): string {
  return hmacHex(token, `comment-like-csrf:${target}`);
}

export function commentEditorCsrf(token: string, target: string): string {
  return hmacHex(token, `comment-editor-csrf:${target}`);
}

export function commentOwnerCookieOptions(secure: boolean) {
  return { path: '/', httpOnly: true, secure, sameSite: 'lax' as const, maxAge: 365 * 24 * 60 * 60 };
}
