import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Geo {
  cc?: string;      // ISO 3166-1 alpha-2，如 'CN' / 'SG'；内网为 'LAN'
  prov?: string;    // 省 / 州
  city?: string;    // 市
  isp?: string;     // 运营商
  country?: string; // 国家名（中国为中文，海外为英文）
}

const HEADER_LEN = 256;
const VECTOR_INDEX_COLS = 256;
const VECTOR_INDEX_SIZE = 8;
const VECTOR_INDEX_BYTES = VECTOR_INDEX_COLS * VECTOR_INDEX_COLS * VECTOR_INDEX_SIZE;
const SEGMENT_INDEX_SIZE = 14;
const decoder = new TextDecoder('utf-8');

let cachedBuffer: Uint8Array | null | undefined;

function loadDefaultBuffer(): Uint8Array | null {
  if (cachedBuffer !== undefined) return cachedBuffer;
  const candidates = [
    process.env.MELOS_GEOIP_XDB,
    resolve(process.cwd(), 'src/assets/geoip/ip2region_v4.xdb'),
    fileURLToPath(new URL('../assets/geoip/ip2region_v4.xdb', import.meta.url)),
  ].filter((p): p is string => Boolean(p));

  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const buf = readFileSync(path);
      if (buf.byteLength >= HEADER_LEN + VECTOR_INDEX_BYTES) {
        cachedBuffer = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        return cachedBuffer;
      }
    } catch {
      // 损坏或无权限读取时安全跳过
    }
  }
  cachedBuffer = null;
  return null;
}

/** 仅用于测试重置缓存。 */
export function resetGeoCache(): void {
  cachedBuffer = undefined;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateIpv4(a: number, b: number): boolean {
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  return (
    lower === '::1' ||
    /^f[cd][0-9a-f]{2}:/u.test(lower) ||
    /^fe[89ab][0-9a-f]:/u.test(lower)
  );
}

function cleanPart(raw: string | undefined): string | undefined {
  const value = (raw ?? '').trim();
  return !value || value === '0' ? undefined : value;
}

function parseRegionRecord(raw: string): Geo | null {
  const parts = raw.split('|');
  if (parts.length < 4) return null;
  let country = cleanPart(parts[0]);
  const prov = cleanPart(parts[1]);
  const city = cleanPart(parts[2]);
  const isp = cleanPart(parts[3]);
  let cc = cleanPart(parts[4])?.toUpperCase();

  if (country === '中国' && !cc) cc = 'CN';
  else if (cc === 'CN' && !country) country = '中国';
  if (!cc && country?.toLowerCase() === 'reserved') return null;

  const geo: Geo = {};
  if (cc) geo.cc = cc;
  if (prov) geo.prov = prov;
  if (city) geo.city = city;
  if (isp) geo.isp = isp;
  if (country) geo.country = country;
  return Object.keys(geo).length ? geo : null;
}

/** 在指定 xdb 内存缓冲中查询 IPv4 归属地（纯内存、无外网、越界安全返回 null）。 */
export function lookupGeoInBuffer(buf: Uint8Array | null, rawIp: string): Geo | null {
  const trimmed = (rawIp || '').trim();
  if (!trimmed) return null;

  const stripped = trimmed.replace(/^::ffff:/iu, '');
  if (isPrivateIpv6(stripped)) return { cc: 'LAN' };

  const octets = parseIpv4Octets(stripped);
  if (!octets) return null;
  const [a, b, c, d] = octets;
  if (isPrivateIpv4(a, b)) return { cc: 'LAN' };

  if (!buf || buf.byteLength < HEADER_LEN + VECTOR_INDEX_BYTES) return null;

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const vOffset = HEADER_LEN + (a * VECTOR_INDEX_COLS + b) * VECTOR_INDEX_SIZE;
  if (vOffset + VECTOR_INDEX_SIZE > buf.byteLength) return null;

  const sPtr = view.getUint32(vOffset, true);
  const ePtr = view.getUint32(vOffset + 4, true);
  if (sPtr === 0 || ePtr === 0 || sPtr > ePtr || ePtr + SEGMENT_INDEX_SIZE > buf.byteLength) {
    return null;
  }

  const target = (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
  let low = 0;
  let high = Math.floor((ePtr - sPtr) / SEGMENT_INDEX_SIZE);

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const p = sPtr + mid * SEGMENT_INDEX_SIZE;
    if (p < HEADER_LEN || p + SEGMENT_INDEX_SIZE > buf.byteLength) return null;

    const sip = view.getUint32(p, true);
    if (target < sip) {
      high = mid - 1;
      continue;
    }
    const eip = view.getUint32(p + 4, true);
    if (target > eip) {
      low = mid + 1;
      continue;
    }

    const dataLen = view.getUint16(p + 8, true);
    const dataPtr = view.getUint32(p + 10, true);
    if (dataLen === 0 || dataPtr + dataLen > buf.byteLength) return null;

    const raw = decoder.decode(buf.subarray(dataPtr, dataPtr + dataLen));
    return parseRegionRecord(raw);
  }

  return null;
}

/** 离线查询 IP 归属地（首次调用将 ip2region_v4.xdb 一次性加载入内存）。 */
export function lookupGeo(ip: string): Geo | null {
  return lookupGeoInBuffer(loadDefaultBuffer(), ip);
}

/** 格式化展示文案：中国展示「城市/省 · 运营商」，海外展示国家，内网展示「内网」。 */
export function formatGeoLabel(geo: Geo | null): string {
  if (!geo) return '';
  if (geo.cc === 'LAN') return '内网';
  if (geo.cc !== 'CN') return geo.country || geo.cc || '';
  const rawPlace = geo.city || geo.prov || '';
  const place = rawPlace.replace(/市$/u, '') || geo.country || '';
  if (!place) return '';
  return geo.isp ? `${place} · ${geo.isp}` : place;
}
