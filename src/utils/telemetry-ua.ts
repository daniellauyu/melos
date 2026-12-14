export type TelemetryDevice = 'desktop' | 'mobile' | 'tablet';

export interface TelemetryClient {
  device: TelemetryDevice;
  browser: string;
  label: string;
}

const DEVICE_LABELS: Record<TelemetryDevice, string> = {
  desktop: '电脑',
  mobile: '手机',
  tablet: '平板',
};

const BOT_PATTERN =
  /(?:bot|spider|crawl|slurp|bingpreview|mediapartners|headlesschrome|phantomjs|lighthouse|pagespeed|curl\/|wget\/|python-requests|python-urllib|go-http-client|java\/|okhttp|axios|node-fetch|undici|postmanruntime|httpie|scrapy|uptime|monitor|pingdom|datadog|statuscake)/iu;

export function isTelemetryBot(uaRaw: string): boolean {
  const ua = (uaRaw || '').trim();
  if (!ua) return true;
  return BOT_PATTERN.test(ua);
}

/** 轻量规则解析设备与浏览器（优先识别国内办公容器：企业微信/微信/飞书/钉钉）。 */
export function parseTelemetryClient(uaRaw: string): TelemetryClient {
  const ua = (uaRaw || '').slice(0, 512);
  let device: TelemetryDevice = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|(?:Android(?!.*Mobile))/iu.test(ua)) {
    device = 'tablet';
  } else if (/Mobile|iPhone|iPod|Android|HarmonyOS|BlackBerry|IEMobile|Opera Mini/iu.test(ua)) {
    device = 'mobile';
  }

  let browser = '其他';
  if (/wxwork/iu.test(ua)) browser = '企业微信';
  else if (/MicroMessenger/iu.test(ua)) browser = '微信';
  else if (/Lark|Feishu/iu.test(ua)) browser = '飞书';
  else if (/DingTalk/iu.test(ua)) browser = '钉钉';
  else if (/EdgA?\/|EdgiOS\//iu.test(ua)) browser = 'Edge';
  else if (/Firefox\/|FxiOS\//iu.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//iu.test(ua)) browser = 'Chrome';
  else if (/Safari\//iu.test(ua)) browser = 'Safari';

  return {
    device,
    browser,
    label: `${DEVICE_LABELS[device]} · ${browser}`,
  };
}

/** 清洗来路：仅保留外部主机名（剥离路径与 query，排除站内跳转，最长 120 字符）。 */
export function cleanReferrerHost(raw: string | null | undefined, siteHost?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
    if (!host || host.length > 120) return '';
    const own = (siteHost || '').toLowerCase().split(':')[0];
    if (own && host === own) return '';
    return host;
  } catch {
    return '';
  }
}

/** 来路主机名中文归类。 */
export function referrerLabel(host: string): string {
  const h = (host || '').trim().toLowerCase();
  if (!h) return '直接打开';
  if (/(?:^|\.)work\.weixin\.qq\.com$/u.test(h)) return '企业微信';
  if (/(?:^|\.)(?:weixin|wechat)\.qq\.com$|servicewechat\.com$/u.test(h)) return '微信';
  if (/(?:^|\.)(?:qq\.com|qzone\.qq\.com)$/u.test(h) && !h.includes('mail.qq.com')) return 'QQ';
  if (/(?:^|\.)(?:feishu\.cn|larksuite\.com)$/u.test(h)) return '飞书';
  if (/(?:^|\.)dingtalk\.com$/u.test(h)) return '钉钉';
  if (/(?:^|\.)(?:mail\.qq\.com|mail\.163\.com|mail\.google\.com|outlook\.live\.com|outlook\.office\.com)$/u.test(h)) return '邮件';
  if (/(?:^|\.)(?:google\.[a-z.]+|bing\.com|baidu\.com|sogou\.com|so\.com|duckduckgo\.com|yandex\.[a-z.]+|yahoo\.[a-z.]+|ecosia\.org)$/u.test(h)) return '搜索引擎';
  return h;
}
