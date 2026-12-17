import { z } from 'zod';

export const ANALYTICS_EVENTS = [
  'search',
  'code_copy',
  'share_copy',
  'like',
  'outbound_click',
  'lightbox_open',
  'toc_jump',
  'read_complete',
  'rss_click',
  'article_impression', 'article_click',
  'moment_impression', 'moment_click', 'moment_read', 'moment_like',
  'announcement_impression', 'announcement_click', 'announcement_read',
  'home_click', 'home_read',
] as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];

export const ANALYTICS_EVENT_LABELS: Record<AnalyticsEventName, string> = {
  read_complete: '文章完读',
  search: '站内搜索',
  code_copy: '代码复制',
  share_copy: '链接分享',
  like: '文章点赞',
  lightbox_open: '灯箱看图',
  toc_jump: '目录跳转',
  outbound_click: '外链点击',
  rss_click: 'RSS 链接点击',
  article_impression: '文章卡片展示',
  article_click: '文章卡片点击',
  moment_impression: '动态展示',
  moment_click: '动态点击',
  moment_read: '动态阅读',
  moment_like: '动态点赞',
  announcement_impression: '公告展示',
  announcement_click: '公告链接点击',
  announcement_read: '公告阅读',
  home_click: '首页链接点击',
  home_read: '首页停留',
};

export const DEVICE_KINDS = ['desktop', 'mobile', 'tablet', 'bot'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const trackEventSchema = z.object({
  name: z.enum(ANALYTICS_EVENTS),
  path: z
    .string()
    .trim()
    .regex(/^\/[a-zA-Z0-9/_.%-]{0,900}$/u, '无效路径')
    .default('/'),
  label: z
    .string()
    .trim()
    .max(60)
    .transform((s) => s.replace(/[\u0000-\u001f\u007f]/gu, '').trim())
    .default(''),
  referrer: z.string().max(240).optional(),
});

export type TrackEventInput = z.infer<typeof trackEventSchema>;

/** 轻量归类设备类型（仅聚合计数，不保存原始 User-Agent）。 */
export function classifyDevice(userAgent: string): DeviceKind {
  const ua = userAgent.toLowerCase();
  if (!ua || /bot|spider|crawl|slurp|curl|wget|python-requests|httpclient|uptime|headless/u.test(ua)) return 'bot';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/u.test(ua)) return 'tablet';
  if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/u.test(ua)) return 'mobile';
  return 'desktop';
}

/** 轻量归类浏览器名称。 */
export function classifyBrowser(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (!ua || /bot|spider|crawl|curl|wget/u.test(ua)) return '爬虫/工具';
  if (/edg\//u.test(ua)) return 'Edge';
  if (/opr\/|opera/u.test(ua)) return 'Opera';
  if (/firefox|fxios/u.test(ua)) return 'Firefox';
  if (/micromessenger/u.test(ua)) return '微信内置';
  if (/chrome|crios/u.test(ua)) return 'Chrome';
  if (/safari/u.test(ua)) return 'Safari';
  return '其他';
}

/** 轻量归类访问来源（仅提取主机名，剥离查询串与敏感路径）。 */
export function classifyReferrer(referer: string, siteHost: string): string {
  const raw = referer.trim();
  if (!raw) return '直接访问';
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '直接访问';
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    if (!host) return '直接访问';
    const own = siteHost.toLowerCase().replace(/^www\./u, '');
    if (own && host === own) return '站内跳转';
    return host.slice(0, 80);
  } catch {
    return '直接访问';
  }
}
