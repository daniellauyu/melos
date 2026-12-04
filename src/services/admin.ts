import { safeEqual } from '../utils/security';
import type { StateStore } from '../store/state';

export const SESSION_COOKIE = 'melos_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

/** 会话 Cookie 格式：username|exp|sig，sig = HMAC(SESSION_SECRET, username|exp)。 */
export function createSession(state: StateStore, username: string, now = Date.now()): string {
  const exp = String(now + SESSION_MS);
  const payload = `${username}|${exp}`;
  return `${payload}|${state.sessionSignature(payload)}`;
}

export function readSession(state: StateStore, raw: string | undefined, now = Date.now()): { username: string } | null {
  if (!raw || !state.isInstalled()) return null;
  const parts = raw.split('|');
  if (parts.length !== 3) return null;
  const [username, exp, sig] = parts as [string, string, string];
  if (Number(exp) <= now) return null;
  const expected = state.sessionSignature(`${username}|${exp}`);
  if (!safeEqual(sig, expected)) return null;
  if (username !== state.username()) return null;
  return { username };
}

/** CSRF 令牌与会话绑定：HMAC(SESSION_SECRET, 'csrf|' + 会话签名)。 */
export function csrfToken(state: StateStore, rawSession: string): string {
  const sig = rawSession.split('|')[2] ?? '';
  return state.sessionSignature(`csrf|${sig}`);
}

export function sessionCookieOptions(secure: boolean) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    maxAge: SESSION_MS / 1000,
  };
}

export function formString(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

export function formList(form: FormData, name: string): string[] {
  return formString(form, name)
    .split(/[,\n，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
