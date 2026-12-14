import { join } from 'node:path';
import maxmind, { type CityResponse } from 'maxmind';
import { accessLogHeaderLimit, campaignKeys, type AccessLogRow } from '../schema/access-logs';
import { adminEntryPattern, isAdminPath } from '../utils/admin-path';
import { isLocalIp, resolveCommentRegion } from '../utils/comment-env';
import { formatGeoLabel, lookupGeo } from '../utils/geoip';

const sensitiveParam = /(?:auth|password|passwd|token|secret|session|credential|signature|api[-_]?key|email)|^(?:code|key|sig|state|csrf)$/iu;

function receivedReferer(raw: string | null): string | undefined {
  if (!raw || raw.length > accessLogHeaderLimit) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    const path = decodeURIComponent(url.pathname);
    if (isAdminPath(path) || adminEntryPattern.test('/' + path.split('/')[1]) ||
        /^\/(?:api|oauth|\.well-known)(?:\/|$)/iu.test(path)) return undefined;
    if (!url.username && !url.password && !url.hash &&
        ![...url.searchParams.keys()].some(key => sensitiveParam.test(key))) return raw;
    url.username = '';
    url.password = '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (sensitiveParam.test(key)) url.searchParams.delete(key);
    }
    return url.href.length <= accessLogHeaderLimit ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function accessLogDetails(request: Request, url: URL, ip: string | undefined, trustProxy: boolean) {
  const headers = request.headers;
  const language = headers.get('accept-language')?.split(',')[0]?.split(';')[0]?.trim();
  const navigation = headers.get('sec-fetch-site');
  const campaign: NonNullable<AccessLogRow['campaign']> = {};
  for (const key of campaignKeys) {
    const value = url.searchParams.get(key)?.replace(/\p{Cc}/gu, '').trim();
    if (value) campaign[key] = value.slice(0, 200);
  }
  const agent = headers.get('user-agent');
  const geo = ip && !isLocalIp(ip) && resolveCommentRegion(request, ip, trustProxy);
  return {
    ip,
    userAgent: agent?.slice(0, accessLogHeaderLimit) || undefined,
    referer: receivedReferer(headers.get('referer')),
    region: geo && (geo.countryCode || geo.province || geo.city) ? geo.region : undefined,
    language: language && /^[\w*-]{1,35}$/u.test(language) ? language : undefined,
    navigation: navigation === 'same-origin' || navigation === 'same-site' || navigation === 'cross-site' || navigation === 'none'
      ? navigation : undefined,
    campaign: Object.keys(campaign).length ? campaign : undefined,
  } satisfies Partial<AccessLogRow>;
}

const geoReaders = new Map<string, ReturnType<typeof maxmind.open<CityResponse>>>();
const countryNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' });

export function accessLogRegion(stateDir: string, row: AccessLogRow) {
  if (!row.ip) return undefined;
  if (isLocalIp(row.ip) || row.ip === '::') return '本地 / 内网';
  if (row.region) return row.region;
  const offline = lookupGeo(row.ip);
  if (offline) {
    const label = formatGeoLabel(offline);
    if (label) return label;
  }
  const path = join(stateDir, 'geoip', 'GeoLite2-City.mmdb');
  let reader = geoReaders.get(path);
  if (!reader) {
    reader = maxmind.open<CityResponse>(path);
    geoReaders.set(path, reader);
  }
  const ip = row.ip;
  return reader.then(db => {
    const record = db.get(ip);
    if (!record) return undefined;
    const name = (place: { names?: { 'zh-CN'?: string; en?: string } } | undefined) =>
      place?.names?.['zh-CN'] ?? place?.names?.en;
    const country = record.country?.iso_code;
    const parts = [name(record.country) ?? (country && countryNames.of(country)), name(record.subdivisions?.[0]), name(record.city)];
    return [...new Set(parts.filter(Boolean))].join(' · ') || undefined;
  }).catch(() => undefined);
}
