import { lookupGeo } from './geoip';

export interface CommentClientEnv {
  os: string;
  browser: string;
  device: 'desktop' | 'mobile' | 'tablet';
}

export interface CommentRegionInfo {
  region: string;
  countryCode: string;
  province: string;
  city: string;
}

const COUNTRY_NAMES: Record<string, string> = {
  CN: '中国',
  HK: '中国香港',
  MO: '中国澳门',
  TW: '中国台湾',
  US: '美国',
  JP: '日本',
  KR: '韩国',
  SG: '新加坡',
  GB: '英国',
  DE: '德国',
  FR: '法国',
  CA: '加拿大',
  AU: '澳大利亚',
  NL: '荷兰',
  RU: '俄罗斯',
  IN: '印度',
  LOCAL: '本地',
};

function majorVersion(ua: string, pattern: RegExp): string {
  const m = pattern.exec(ua);
  return m?.[1] ? ` ${m[1]}` : '';
}

/** 从 User-Agent 解析操作系统、浏览器（含主版本）与设备类型。 */
export function parseCommentClient(uaRaw: string): CommentClientEnv {
  const ua = (uaRaw || '').slice(0, 512);
  let device: CommentClientEnv['device'] = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|(?:Android(?!.*Mobile))/iu.test(ua)) {
    device = 'tablet';
  } else if (/Mobile|iPhone|iPod|Android|HarmonyOS|BlackBerry|IEMobile|Opera Mini/iu.test(ua)) {
    device = 'mobile';
  }

  let os = '未知系统';
  if (/HarmonyOS|OpenHarmony/iu.test(ua)) {
    os = `HarmonyOS${majorVersion(ua, /HarmonyOS[\s/](\d+)/iu)}`;
  } else if (/iPhone|iPad|iPod/iu.test(ua)) {
    const v = /OS (\d+)[_.]/iu.exec(ua)?.[1];
    os = v ? `iOS ${v}` : 'iOS';
  } else if (/Android/iu.test(ua)) {
    os = `Android${majorVersion(ua, /Android[\s/](\d+)/iu)}`;
  } else if (/Windows NT 10\.0/iu.test(ua)) {
    os = 'Windows 10/11';
  } else if (/Windows NT 6\.3/iu.test(ua)) {
    os = 'Windows 8.1';
  } else if (/Windows NT 6\.1/iu.test(ua)) {
    os = 'Windows 7';
  } else if (/Windows/iu.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X|Macintosh/iu.test(ua)) {
    const m = /Mac OS X (\d+)[_.](\d+)/iu.exec(ua);
    os = m ? `macOS ${m[1]}.${m[2]}` : 'macOS';
  } else if (/Ubuntu/iu.test(ua)) {
    os = 'Ubuntu';
  } else if (/Linux/iu.test(ua)) {
    os = 'Linux';
  }

  let browser = '未知浏览器';
  if (/MicroMessenger/iu.test(ua)) {
    browser = `微信${majorVersion(ua, /MicroMessenger\/(\d+)/iu)}`;
  } else if (/EdgA?\/|EdgiOS\//iu.test(ua)) {
    browser = `Edge${majorVersion(ua, /Edg(?:A|iOS)?\/(\d+)/iu)}`;
  } else if (/OPR\/|Opera/iu.test(ua)) {
    browser = `Opera${majorVersion(ua, /(?:OPR|Opera)\/(\d+)/iu)}`;
  } else if (/Firefox\/|FxiOS\//iu.test(ua)) {
    browser = `Firefox${majorVersion(ua, /(?:Firefox|FxiOS)\/(\d+)/iu)}`;
  } else if (/CriOS\//iu.test(ua)) {
    browser = `Chrome${majorVersion(ua, /CriOS\/(\d+)/iu)}`;
  } else if (/Chrome\//iu.test(ua) && !/Chromium/iu.test(ua)) {
    browser = `Chrome${majorVersion(ua, /Chrome\/(\d+)/iu)}`;
  } else if (/Safari\//iu.test(ua) && /Version\//iu.test(ua)) {
    browser = `Safari${majorVersion(ua, /Version\/(\d+)/iu)}`;
  } else if (/Safari\//iu.test(ua)) {
    browser = 'Safari';
  }

  return { os, browser, device };
}

export function isLocalIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/iu, '').trim();
  if (!clean || clean === 'unknown' || clean === '::1' || clean === 'localhost') return true;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.)/u.test(clean)) return true;
  const m172 = /^172\.(\d+)\./u.exec(clean);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^(?:fc|fd|fe80:)/iu.test(clean)) return true;
  return false;
}

function cleanGeoText(raw: string | null): string {
  if (!raw) return '';
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.replace(/[\u0000-\u001f\u007f<>]/gu, '').trim().slice(0, 32);
  } catch {
    return raw.replace(/[\u0000-\u001f\u007f<>]/gu, '').trim().slice(0, 32);
  }
}

/**
 * 解析 IP 归属地（纯本地无外网请求）：
 * 1. 启用反代信任且存在反代/CDN 地理请求头时优先读取；
 * 2. 否则使用内置 ip2region_v4.xdb 离线内存库按客户端 IP 实时解析；
 * 3. 未命中时区分局域网与未知地区。
 */
export function resolveCommentRegion(request: Request, ip: string, trustProxy: boolean): CommentRegionInfo {
  if (trustProxy) {
    const countryHeader =
      request.headers.get('cf-ipcountry') ??
      request.headers.get('eo-client-ip-country') ??
      request.headers.get('x-vercel-ip-country') ??
      request.headers.get('x-geoip-country-code') ??
      request.headers.get('x-ip-country') ??
      request.headers.get('x-country-code') ??
      '';
    const code = countryHeader.trim().toUpperCase();
    const province = cleanGeoText(
      request.headers.get('cf-region') ??
        request.headers.get('eo-client-ip-region') ??
        request.headers.get('x-vercel-ip-country-region') ??
        request.headers.get('x-geoip-region') ??
        request.headers.get('x-ip-region'),
    );
    const city = cleanGeoText(
      request.headers.get('cf-ipcity') ??
        request.headers.get('eo-client-ip-city') ??
        request.headers.get('x-vercel-ip-city') ??
        request.headers.get('x-geoip-city') ??
        request.headers.get('x-ip-city') ??
        request.headers.get('x-real-city'),
    );

    if (code && /^[A-Z]{2}$/u.test(code) && code !== 'XX' && code !== 'T1') {
      const countryName = COUNTRY_NAMES[code] ?? code;
      const parts = [countryName];
      if (province && province.toUpperCase() !== code && province !== countryName) parts.push(province);
      if (city && city.toUpperCase() !== code && city !== province && city !== countryName) parts.push(city);
      return {
        region: parts.join(' · ').slice(0, 60),
        countryCode: code,
        province,
        city,
      };
    }

    if (province || city) {
      const parts = [province, city].filter((p, idx, arr) => Boolean(p) && arr.indexOf(p) === idx);
      return { region: parts.join(' · ').slice(0, 60), countryCode: 'CN', province, city };
    }
  }

  return resolveCommentRegionFromIp(ip);
}

/** 仅根据客户端 IP 离线查询评论归属地（用于无反代地理头或历史“未知地区”评论回溯补齐）。 */
export function resolveCommentRegionFromIp(ip: string): CommentRegionInfo {
  const unknownRegion = {
    region: isLocalIp(ip) ? '局域网' : '未知地区',
    countryCode: '',
    province: '',
    city: '',
  };
  const geo = lookupGeo(ip);
  if (!geo) return unknownRegion;
  if (geo.cc === 'LAN') {
    return { region: '局域网', countryCode: '', province: '', city: '' };
  }

  let countryCode = geo.cc && /^[A-Z]{2}$/u.test(geo.cc) ? geo.cc : '';
  const province = geo.prov ?? '';
  const city = geo.city ?? '';
  const placeText = `${province} ${city}`;
  if (placeText.includes('香港')) countryCode = 'HK';
  else if (placeText.includes('澳门')) countryCode = 'MO';
  else if (placeText.includes('台湾')) countryCode = 'TW';

  const countryName = (countryCode && COUNTRY_NAMES[countryCode]) || geo.country || countryCode;
  if (!countryCode) return unknownRegion;

  const parts: string[] = [];
  if (countryName) parts.push(countryName);
  if (province && province !== countryName && !['HK', 'MO'].includes(countryCode)) parts.push(province);
  if (city && city !== province && city !== countryName) parts.push(city);

  return {
    region: (parts.join(' · ') || unknownRegion.region).slice(0, 60),
    countryCode,
    province,
    city,
  };
}

/** 展示评论归属地：历史评论存为“未知地区”或为空时，按 IP 用离线库实时补齐。 */
export function formatCommentDisplayRegion(savedRegion?: string, ip?: string): string {
  const cleaned = (savedRegion || '').replace(/\s*·\s*本地$/u, '').trim();
  if (cleaned && cleaned !== '未知地区') return cleaned;
  if (ip) return resolveCommentRegionFromIp(ip).region;
  return cleaned;
}

function normalizeHost(raw?: string): string {
  if (!raw) return '';
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return '';
  }
}

/** 校验未登录访客是否冒用博主昵称、本站域名或博主邮箱。 */
export function detectOwnerImpersonation(
  input: { author?: string; authorUrl?: string; email?: string },
  site: {
    title?: string;
    url?: string;
    aside?: { authorName?: string };
    profile?: { name?: string; website?: string; email?: string };
    social?: { email?: string };
  },
): 'author' | 'url' | 'email' | null {
  const author = (input.author ?? '').trim().toLowerCase();
  if (author) {
    const ownerNames = [site.aside?.authorName, site.profile?.name, site.title]
      .map((v) => (v ?? '').trim().toLowerCase())
      .filter(Boolean);
    if (ownerNames.includes(author)) return 'author';
  }
  const urlHost = normalizeHost(input.authorUrl);
  if (urlHost) {
    const ownerHosts = [site.url, site.profile?.website].map(normalizeHost).filter(Boolean);
    if (ownerHosts.includes(urlHost)) return 'url';
  }
  const email = (input.email ?? '').trim().toLowerCase();
  if (email) {
    const ownerEmails = [site.profile?.email, site.social?.email]
      .map((v) => (v ?? '').trim().toLowerCase())
      .filter(Boolean);
    if (ownerEmails.includes(email)) return 'email';
  }
  return null;
}

/** 生成贴合截图的相对时间文案（刚刚 / X分钟前 / X小时前 / X天前 / YYYY-MM-DD）。 */
export function formatRelativeTime(iso: string, timezone: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}小时前`;
  const days = Math.floor(diffSec / 86_400);
  if (days < 365) return `${days}天前`;
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

export function osIconKind(os = ''): 'apple' | 'windows' | 'android' | 'linux' | 'harmony' | 'device' {
  const s = os.toLowerCase();
  if (s.includes('mac') || s.includes('ios')) return 'apple';
  if (s.includes('win')) return 'windows';
  if (s.includes('android')) return 'android';
  if (s.includes('harmony')) return 'harmony';
  if (s.includes('linux') || s.includes('ubuntu')) return 'linux';
  return 'device';
}

export function browserIconKind(browser = ''): 'chrome' | 'safari' | 'edge' | 'firefox' | 'wechat' | 'globe' {
  const s = browser.toLowerCase();
  if (s.includes('edge')) return 'edge';
  if (s.includes('chrome')) return 'chrome';
  if (s.includes('safari')) return 'safari';
  if (s.includes('firefox')) return 'firefox';
  if (s.includes('微信') || s.includes('wechat')) return 'wechat';
  return 'globe';
}
