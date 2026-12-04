import { randomBytes } from 'node:crypto';

// Crockford Base32（不含 I L O U），与 ULID 规范一致。
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 生成 26 位 ULID（48 位时间戳 + 80 位随机数）。 */
export function ulid(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32]! + time;
    t = Math.floor(t / 32);
  }
  const rnd = randomBytes(16);
  let random = '';
  for (let i = 0; i < 16; i++) {
    random += ALPHABET[rnd[i]! % 32]!;
  }
  return time + random;
}

/** 稳定 JSON（键排序），用于请求摘要。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}
