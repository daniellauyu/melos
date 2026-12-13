import { hmacHex } from './security';

export const MOMENT_LIKE_COOKIE = 'melos_moment_like';

export function momentLikeToken(value?: string): string | undefined {
  return value && /^[A-Za-z0-9_-]{43}$/u.test(value) ? value : undefined;
}

export function momentLikeProof(token: string, id: string): string {
  return hmacHex(token, `moment-like:${id}`);
}

export function momentLikeCookieOptions(secure: boolean) {
  return { path: '/', httpOnly: true, secure, sameSite: 'lax' as const, maxAge: 365 * 24 * 60 * 60 };
}
