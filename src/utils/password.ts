import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/**
 * 常见弱密码。判定：不区分大小写，原文或"去掉末尾数字与符号后"的结果命中即拒绝。
 */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password', 'passw0rd', '123456', '12345678', '123456789', '1234567890', '123456789012',
  '111111', '000000', '123123', 'qwerty', 'qwertyuiop', '1q2w3e4r', '1qaz2wsx', 'abc123',
  'iloveyou', 'admin', 'administrator', 'welcome', 'letmein', 'monkey', 'dragon', 'master',
  'melos', 'wordpress',
]);

/** 返回未满足的规则说明；空数组表示通过。 */
export function checkPasswordStrength(password: string, username: string): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    problems.push(`长度需为 ${PASSWORD_MIN}–${PASSWORD_MAX} 个字符`);
  }
  let classes = 0;
  if (/[a-z]/.test(password)) classes++;
  if (/[A-Z]/.test(password)) classes++;
  if (/[0-9]/.test(password)) classes++;
  if (/[^a-zA-Z0-9]/.test(password)) classes++;
  if (classes < 3) problems.push('需包含大写字母、小写字母、数字、符号中的至少三类');
  if (username && password.toLowerCase().includes(username.toLowerCase())) {
    problems.push('不得包含管理员用户名');
  }
  const lower = password.toLowerCase();
  const stripped = lower.replace(/[^a-z]+$/, '');
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(stripped) || COMMON_PASSWORDS.has(lower.replace(/[^a-z0-9]+$/, ''))) {
    problems.push('不得为常见弱密码');
  }
  if (/(.)\1\1/.test(password)) {
    problems.push('不得包含连续三位以上相同字符');
  }
  return problems;
}

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

/** 格式：scrypt$N$r$p$salt(base64)$hash(base64) */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const PASSWORD_VERIFY_MAX = 256;

export function verifyPassword(password: string, stored: string): boolean {
  if (!password || password.length > PASSWORD_VERIFY_MAX || Buffer.byteLength(password, 'utf8') > PASSWORD_VERIFY_MAX * 2) {
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  const actual = scryptSync(password, salt, expected.length, { N: n, r, p });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 生成满足规则的强密码（供安装页“生成强密码”按钮使用）。 */
export function generateStrongPassword(username: string): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digit = '23456789';
  const symbol = '!@#$%^&*-_=+?';
  const all = upper + lower + digit + symbol;
  for (let attempt = 0; attempt < 50; attempt++) {
    const pick = (set: string) => set[randomBytes(1)[0]! % set.length]!;
    const chars = [pick(upper), pick(lower), pick(digit), pick(symbol)];
    while (chars.length < 20) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomBytes(1)[0]! % (i + 1);
      [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }
    const pw = chars.join('');
    if (checkPasswordStrength(pw, username).length === 0) return pw;
  }
  throw new Error('无法生成满足规则的密码');
}
