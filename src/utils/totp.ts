import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './security';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function totpSecret(): string {
  const bytes = randomBytes(20);
  let buffer = 0;
  let bits = 0;
  let value = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      value += alphabet[(buffer >>> bits) & 31];
    }
  }
  return value;
}

export function totpCode(secret: string, step: number, digits = 6): string {
  const key = Buffer.alloc(Math.floor(secret.length * 5 / 8));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of secret) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('无效的验证密钥。');
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key[index++] = (buffer >>> bits) & 255;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac.at(-1)! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

export function matchTotp(secret: string, code: string, lastStep: number, now = Date.now()): number | undefined {
  if (!/^\d{6}$/u.test(code)) return;
  const step = Math.floor(now / 30_000);
  return [step, step - 1, step + 1].find((candidate) =>
    candidate >= 0 && candidate > lastStep && safeEqual(totpCode(secret, candidate), code));
}

export const normalizeRecoveryCode = (value: string) => value.toUpperCase().replace(/[\s-]/gu, '');
export function recoveryCodes() {
  return Array.from({ length: 8 }, () => randomBytes(10).toString('hex').toUpperCase().match(/.{1,5}/g)!.join('-'));
}
