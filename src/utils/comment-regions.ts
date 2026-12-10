import type { CommentRegionRule } from '../schema';
import type { CommentRegionInfo } from './comment-env';

export interface CityPreset {
  name: string;
  aliases: readonly string[];
}

export interface CountryPreset {
  code: string;
  name: string;
  cities: readonly CityPreset[];
}

/** 国家 -> 城市/省区级联目录（内置中英文与拼音别名，兼容 Cloudflare / Vercel / Nginx GeoIP / EdgeOne）。 */
export const COMMENT_REGION_CATALOG: readonly CountryPreset[] = [
  {
    code: 'CN',
    name: '中国',
    cities: [
      { name: '北京', aliases: ['beijing', 'peking'] },
      { name: '上海', aliases: ['shanghai'] },
      { name: '广州', aliases: ['guangzhou', 'canton'] },
      { name: '深圳', aliases: ['shenzhen'] },
      { name: '杭州', aliases: ['hangzhou'] },
      { name: '成都', aliases: ['chengdu'] },
      { name: '南京', aliases: ['nanjing'] },
      { name: '武汉', aliases: ['wuhan'] },
      { name: '西安', aliases: ['xian', "xi'an"] },
      { name: '重庆', aliases: ['chongqing'] },
      { name: '天津', aliases: ['tianjin'] },
      { name: '苏州', aliases: ['suzhou'] },
      { name: '郑州', aliases: ['zhengzhou'] },
      { name: '长沙', aliases: ['changsha'] },
      { name: '青岛', aliases: ['qingdao'] },
      { name: '厦门', aliases: ['xiamen'] },
      { name: '福州', aliases: ['fuzhou'] },
      { name: '合肥', aliases: ['hefei'] },
      { name: '济南', aliases: ['jinan'] },
      { name: '沈阳', aliases: ['shenyang'] },
      { name: '大连', aliases: ['dalian'] },
      { name: '哈尔滨', aliases: ['harbin'] },
      { name: '昆明', aliases: ['kunming'] },
      { name: '宁波', aliases: ['ningbo'] },
      { name: '无锡', aliases: ['wuxi'] },
      { name: '东莞', aliases: ['dongguan'] },
      { name: '佛山', aliases: ['foshan'] },
      { name: '珠海', aliases: ['zhuhai'] },
      { name: '海口', aliases: ['haikou'] },
      { name: '三亚', aliases: ['sanya'] },
      { name: '拉萨', aliases: ['lhasa'] },
      { name: '乌鲁木齐', aliases: ['urumqi', 'wulumuqi'] },
      { name: '广东', aliases: ['guangdong'] },
      { name: '浙江', aliases: ['zhejiang'] },
      { name: '江苏', aliases: ['jiangsu'] },
      { name: '四川', aliases: ['sichuan'] },
      { name: '湖北', aliases: ['hubei'] },
      { name: '湖南', aliases: ['hunan'] },
      { name: '山东', aliases: ['shandong'] },
      { name: '河南', aliases: ['henan'] },
      { name: '河北', aliases: ['hebei'] },
      { name: '福建', aliases: ['fujian'] },
      { name: '辽宁', aliases: ['liaoning'] },
      { name: '陕西', aliases: ['shaanxi'] },
      { name: '安徽', aliases: ['anhui'] },
      { name: '江西', aliases: ['jiangxi'] },
      { name: '广西', aliases: ['guangxi'] },
      { name: '云南', aliases: ['yunnan'] },
      { name: '贵州', aliases: ['guizhou'] },
      { name: '山西', aliases: ['shanxi'] },
      { name: '黑龙江', aliases: ['heilongjiang'] },
      { name: '吉林', aliases: ['jilin'] },
      { name: '内蒙古', aliases: ['inner mongolia', 'neimenggu'] },
      { name: '新疆', aliases: ['xinjiang'] },
      { name: '西藏', aliases: ['tibet', 'xizang'] },
      { name: '海南', aliases: ['hainan'] },
      { name: '甘肃', aliases: ['gansu'] },
      { name: '青海', aliases: ['qinghai'] },
      { name: '宁夏', aliases: ['ningxia'] },
    ],
  },
  {
    code: 'HK',
    name: '中国香港',
    cities: [{ name: '香港', aliases: ['hong kong', 'hongkong'] }],
  },
  {
    code: 'MO',
    name: '中国澳门',
    cities: [{ name: '澳门', aliases: ['macau', 'macao'] }],
  },
  {
    code: 'TW',
    name: '中国台湾',
    cities: [
      { name: '台北', aliases: ['taipei'] },
      { name: '高雄', aliases: ['kaohsiung'] },
      { name: '台中', aliases: ['taichung'] },
      { name: '台南', aliases: ['tainan'] },
    ],
  },
  {
    code: 'US',
    name: '美国',
    cities: [
      { name: '纽约', aliases: ['new york', 'nyc'] },
      { name: '洛杉矶', aliases: ['los angeles', 'la'] },
      { name: '旧金山', aliases: ['san francisco'] },
      { name: '西雅图', aliases: ['seattle'] },
      { name: '芝加哥', aliases: ['chicago'] },
      { name: '华盛顿', aliases: ['washington'] },
      { name: '硅谷 / 圣何塞', aliases: ['san jose', 'silicon valley'] },
    ],
  },
  {
    code: 'JP',
    name: '日本',
    cities: [
      { name: '东京', aliases: ['tokyo'] },
      { name: '大阪', aliases: ['osaka'] },
      { name: '京都', aliases: ['kyoto'] },
      { name: '横滨', aliases: ['yokohama'] },
    ],
  },
  {
    code: 'KR',
    name: '韩国',
    cities: [
      { name: '首尔', aliases: ['seoul'] },
      { name: '釜山', aliases: ['busan'] },
    ],
  },
  {
    code: 'SG',
    name: '新加坡',
    cities: [{ name: '新加坡', aliases: ['singapore'] }],
  },
  {
    code: 'GB',
    name: '英国',
    cities: [
      { name: '伦敦', aliases: ['london'] },
      { name: '曼彻斯特', aliases: ['manchester'] },
    ],
  },
  {
    code: 'DE',
    name: '德国',
    cities: [
      { name: '柏林', aliases: ['berlin'] },
      { name: '法兰克福', aliases: ['frankfurt'] },
      { name: '慕尼黑', aliases: ['munich'] },
    ],
  },
  {
    code: 'FR',
    name: '法国',
    cities: [
      { name: '巴黎', aliases: ['paris'] },
      { name: '里昂', aliases: ['lyon'] },
    ],
  },
  {
    code: 'CA',
    name: '加拿大',
    cities: [
      { name: '多伦多', aliases: ['toronto'] },
      { name: '温哥华', aliases: ['vancouver'] },
      { name: '蒙特利尔', aliases: ['montreal'] },
    ],
  },
  {
    code: 'AU',
    name: '澳大利亚',
    cities: [
      { name: '悉尼', aliases: ['sydney'] },
      { name: '墨尔本', aliases: ['melbourne'] },
    ],
  },
  {
    code: 'RU',
    name: '俄罗斯',
    cities: [
      { name: '莫斯科', aliases: ['moscow'] },
      { name: '圣彼得堡', aliases: ['saint petersburg', 'st petersburg'] },
    ],
  },
  {
    code: 'IN',
    name: '印度',
    cities: [
      { name: '孟买', aliases: ['mumbai'] },
      { name: '新德里', aliases: ['new delhi', 'delhi'] },
      { name: '班加罗尔', aliases: ['bengaluru', 'bangalore'] },
    ],
  },
];

const COUNTRY_NAME_MAP = new Map(COMMENT_REGION_CATALOG.map((c) => [c.code, c.name]));

export function countryLabel(code: string): string {
  const upper = code.trim().toUpperCase();
  return COUNTRY_NAME_MAP.get(upper) ?? upper;
}

export function formatRegionRule(rule: CommentRegionRule): string {
  const country = countryLabel(rule.country);
  return rule.city ? `${country} · ${rule.city}` : `${country}（全部地区）`;
}

function normalizePlace(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/(?:特别行政区|自治区|省|市|区|县)$/u, '')
    .replace(/\s+(?:city|shi|sheng|province|municipality)$/iu, '')
    .replace(/['’.\-_]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function expandCityTokens(countryCode: string, cityRaw: string): Set<string> {
  const tokens = new Set<string>();
  const norm = normalizePlace(cityRaw);
  if (!norm) return tokens;
  tokens.add(norm);
  tokens.add(norm.replace(/\s+/gu, ''));

  const country = COMMENT_REGION_CATALOG.find((c) => c.code === countryCode);
  if (country) {
    for (const preset of country.cities) {
      const presetTokens = [preset.name, ...preset.aliases].map(normalizePlace).filter(Boolean);
      const compact = presetTokens.map((t) => t.replace(/\s+/gu, ''));
      if (presetTokens.includes(norm) || compact.includes(norm.replace(/\s+/gu, ''))) {
        for (const t of presetTokens) {
          tokens.add(t);
          tokens.add(t.replace(/\s+/gu, ''));
        }
      }
    }
  }
  return tokens;
}

/** 判断访客当前解析出的国家/城市是否命中后台配置的屏蔽规则。 */
export function isRegionBlocked(
  info: Pick<CommentRegionInfo, 'countryCode' | 'province' | 'city' | 'region'>,
  rules: readonly CommentRegionRule[] | undefined,
): boolean {
  if (!rules || rules.length === 0) return false;
  const visitorCountry = (info.countryCode || '').trim().toUpperCase();
  if (!visitorCountry) return false;

  const visitorPlaces = new Set<string>();
  for (const part of [info.city, info.province, ...(info.region ? info.region.split(/[·,/|]/u) : [])]) {
    if (!part) continue;
    const norm = normalizePlace(part);
    if (!norm) continue;
    visitorPlaces.add(norm);
    visitorPlaces.add(norm.replace(/\s+/gu, ''));
  }

  for (const rule of rules) {
    const ruleCountry = rule.country.trim().toUpperCase();
    if (ruleCountry !== visitorCountry) continue;
    // 未指定城市表示屏蔽整个国家
    if (!rule.city.trim()) return true;
    const targets = expandCityTokens(ruleCountry, rule.city);
    for (const token of targets) {
      if (visitorPlaces.has(token)) return true;
    }
  }
  return false;
}

/** 语义化别名：判断访客归属地是否命中给定的国家/城市规则列表（可用于地区屏蔽或地区先审后发）。 */
export const matchesRegionRules = isRegionBlocked;

/** 计算评论提交后的初始审核状态：博主直接公开，全局开启审核或命中指定审核地区时进入后台待审。 */
export function resolveInitialCommentStatus(
  isOwner: boolean,
  requireAudit: boolean,
  regionInfo: Pick<CommentRegionInfo, 'countryCode' | 'province' | 'city' | 'region'>,
  auditRegions: readonly CommentRegionRule[] | undefined,
): 'approved' | 'pending' {
  if (isOwner) return 'approved';
  if (requireAudit || matchesRegionRules(regionInfo, auditRegions)) return 'pending';
  return 'approved';
}
