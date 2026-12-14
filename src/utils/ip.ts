import { isIP } from 'node:net';

/** Collapse alternate IPv6 spellings and IPv4-mapped IPv6 addresses. */
export function normalizeIp(value: string): string | undefined {
  const address = value.trim();
  const family = isIP(address);
  if (family === 4) return address;
  if (family !== 6 || address.includes('%')) return undefined;

  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/u.exec(canonical);
  if (!mapped) return canonical;
  return mapped.slice(1).flatMap((word) => {
    const bits = Number.parseInt(word, 16);
    return [bits >> 8, bits & 255];
  }).join('.');
}
