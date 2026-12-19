import { postMetadataSchema, postTemplateSchema } from './post-settings';
import { customHeadSchema } from './custom-head';
import { httpUrlSchema, optionalUrlSchema } from './url';
import { ariaExtrasSchema, migrateLegacyThemeKey, themeIdSchema } from './theme-compat';
import { themeKey } from './theme-id';
export { httpUrlSchema, ariaExtrasSchema, themeIdSchema };
import { friendLinkSchema } from './friend-links';
import { z } from 'zod';
import { trafficPolicySchema } from './traffic-policy';
import { menuHref, menusSchema } from './menus';
import { categoriesSchema, categorySlugSchema } from './categories';
import { brandUrlSchema } from './branding';
import { defaultPermalinks, storedPermalinksSchema } from './permalinks';

export const CONTENT_TYPES = ['post', 'moment', 'page'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

const ULID_BODY = '[0-9A-HJKMNP-TV-Z]{26}';

export function idPattern(type: ContentType): RegExp {
  return new RegExp(`^${type}_${ULID_BODY}$`);
}

export function idSchema(type: ContentType) {
  return z.string().regex(idPattern(type), `ID 必须为 ${type}_<26位ULID>`);
}

/** 带时区偏移的 ISO 时间。 */
export const timeSchema = z.iso.datetime({ offset: true, message: '时间必须带时区，例如 2026-12-04T09:00:00+08:00' });

/** 保留路由：页面 slug 不得与这些路径冲突。 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin', 'api', 'posts', 'moments', 'browse', 'comments', 'healthz', 'setup', 'login', 'logout',
  'theme.css', 'theme-assets', 'branding', 'robots.txt', 'rss.xml', 'sitemap.xml', 'llms.txt', 'favicon.ico', '404', '_astro', 'static',
  'install.sh', 'install.ps1', 'cli',
]);

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .min(1, 'slug 不能为空')
  .max(180)
  .regex(SLUG_PATTERN, 'slug 只能包含小写字母、数字与连字符');

export const pageSlugSchema = slugSchema.refine((s) => !RESERVED_SLUGS.has(s), 'slug 与保留路由冲突');

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色须为 6 位十六进制，例如 #fb6c28');
const dateStringSchema = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式需为 YYYY-MM-DD')]).default('');
const tagSchema = z.string().trim().min(1).max(40);
export const triStateSchema = z.enum(['auto', 'show', 'hide']);
export type TriState = z.infer<typeof triStateSchema>;
export const contentCommentModeSchema = z.enum(['auto', 'show', 'hide', 'read-only']);
export type ContentCommentMode = z.infer<typeof contentCommentModeSchema>;

const seoMetaFields = z.object({
  title: z.string().trim().max(200),
  description: z.string().trim().max(300),
  keywords: z.array(tagSchema).max(20).optional(),
  ogImage: z.union([z.literal(''), httpUrlSchema]).optional(),
  canonical: z.union([z.literal(''), httpUrlSchema]).optional(),
  noindex: z.boolean(),
});

export const seoMetaSchema = seoMetaFields.extend({
  title: seoMetaFields.shape.title.default(''),
  description: seoMetaFields.shape.description.default(''),
  noindex: seoMetaFields.shape.noindex.default(false),
});
export const seoMetaPatchSchema = seoMetaFields.partial();
export type SeoMeta = z.infer<typeof seoMetaSchema>;

export const MODULE_IDS = ['posts', 'moments', 'pages', 'comments', 'archives', 'taxonomy', 'search', 'rss', 'seo', 'links', 'photos', 'analytics'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

const baseMeta = {
  createdAt: timeSchema,
  updatedAt: timeSchema,
  publishedAt: timeSchema.nullable(),
  draft: z.boolean(),
  comments: contentCommentModeSchema.optional(),
  trashedAt: timeSchema.optional(),
};

/**
 * 发布规则：发布内容必须有 publishedAt；允许设定未来时间用于定时发布（未到点前由仓库层严格隐藏）。
 * 草稿的 publishedAt 可为空或保留历史值。
 */
function publishRule(_now: number) {
  return (v: { draft: boolean; publishedAt: string | null }, ctx: z.RefinementCtx) => {
    if (!v.draft && !v.publishedAt) {
      ctx.addIssue({ code: 'custom', path: ['publishedAt'], message: '发布内容必须提供 publishedAt' });
    }
  };
}

export function postMetaSchema(now: number) {
  return z
    .object({
      id: idSchema('post'),
      title: z.string().trim().min(1).max(200),
      slug: slugSchema,
      aliases: z.array(slugSchema).max(20).default([]),
      description: z.string().max(300).default(''),
      ...baseMeta,
      categories: z.array(tagSchema).default([]),
      tags: z.array(tagSchema).default([]),
      template: postTemplateSchema.optional(),
      metadata: postMetadataSchema.optional(),
      cover: httpUrlSchema.optional(),
      pinned: z.boolean().default(false),
      toc: triStateSchema.default('auto'),
      banner: triStateSchema.default('auto'),
      copyright: triStateSchema.default('auto'),
      importedPublishedAt: timeSchema.optional(),
      importDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      seo: seoMetaSchema.optional(),
    })
    .superRefine(publishRule(now));
}

export function pageMetaSchema(now: number) {
  return z
    .object({
      id: idSchema('page'),
      title: z.string().trim().min(1).max(200),
      slug: pageSlugSchema,
      aliases: z.array(pageSlugSchema).max(20).default([]),
      description: z.string().max(300).default(''),
      ...baseMeta,
      cover: httpUrlSchema.optional(),
      banner: triStateSchema.optional(),
      toc: triStateSchema.default('auto'),
      seo: seoMetaSchema.optional(),
    })
    .superRefine(publishRule(now));
}

export function momentMetaSchema(now: number) {
  return z
    .object({
      id: idSchema('moment'),
      ...baseMeta,
      tags: z.array(tagSchema).max(20).default([]),
    })
    .superRefine(publishRule(now));
}

export function metaSchemaFor(kind: ContentType, now: number) {
  if (kind === 'post') return postMetaSchema(now);
  if (kind === 'page') return pageMetaSchema(now);
  return momentMetaSchema(now);
}

const timezoneSchema = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('zh-CN', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, '无效的时区');

/* ---------- Halo 博客基础配置分组 ---------- */

export const aiRobotsAgents = ['Google-Extended', 'Applebot-Extended', 'GPTBot', 'OAI-SearchBot'] as const;

const siteSeoSchema = z.object({
  titleTemplate: z.string().trim().max(80).default('%s · %site'),
  defaultDescription: z.string().trim().max(300).default(''),
  keywords: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  defaultOgImage: optionalUrlSchema,
  twitterHandle: z.string().trim().max(40).default(''),
  robotsTxt: z.string().max(1000).default(''),
  robotsDisallowAi: z.array(z.enum(aiRobotsAgents)).max(aiRobotsAgents.length).default([]),
  llmsTxtEnabled: z.boolean().default(true),
  baiduPushEnabled: z.boolean().default(false),
  baiduPushToken: z.string().trim().max(120).default(''),
  indexnowEnabled: z.boolean().default(false),
  indexnowKey: z.string().trim().regex(/^(?:[a-zA-Z0-9-]{8,128})?$/, 'IndexNow Key 须为 8–128 位字母、数字或连字符').default(''),
  autoPushOnPublish: z.boolean().default(true),
  bingWebmasterApiKey: z.string().trim().max(120).default(''),
});

export const BADGE_STYLES = ['sprout', 'amber', 'azure', 'violet', 'crimson', 'mythic', 'emerald', 'gold'] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];

export const commentLevelRuleSchema = z.object({
  minCount: z.number().int().min(1).max(10000),
  label: z.string().trim().min(1).max(16),
  style: z.enum(BADGE_STYLES).default('amber'),
});
export type CommentLevelRule = z.infer<typeof commentLevelRuleSchema>;

export const customCommentBadgeSchema = z.object({
  match: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(16),
  style: z.enum(BADGE_STYLES).default('gold'),
});
export type CustomCommentBadge = z.infer<typeof customCommentBadgeSchema>;

export const commentRegionRuleSchema = z.object({
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/u, '国家代码需为 2 位字母'),
  city: z.string().trim().max(60).default(''),
});
export type CommentRegionRule = z.infer<typeof commentRegionRuleSchema>;

export const DEFAULT_COMMENT_LEVELS: CommentLevelRule[] = [
  { minCount: 1, label: '初遇', style: 'sprout' },
  { minCount: 2, label: '心鸣', style: 'amber' },
  { minCount: 5, label: '凝音', style: 'azure' },
  { minCount: 10, label: '蕴韵', style: 'violet' },
  { minCount: 20, label: '清商', style: 'crimson' },
  { minCount: 50, label: '知音', style: 'mythic' },
];

const commentSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  requireAudit: z.boolean().default(false),
  notifyAdmin: z.boolean().default(false),
  notifyReply: z.boolean().default(false),
  pageSize: z.number().int().min(5).max(50).default(10),
  replyPageSize: z.number().int().min(5).max(50).default(10),
  allowImageUpload: z.boolean().default(true),
  placeholder: z.string().trim().max(120).default('说点什么吧...'),
  avatarStyle: z.enum(['initials', 'wavatar', 'identicon', 'retro', 'mp']).default('mp'),
  avatarSource: z.enum(['site-favicon', 'cravatar', 'default-only']).default('site-favicon'),
  faviconApi: z.string().trim().max(200).default('https://favicon.im/{domain}?larger=true'),
  defaultAvatar: optionalUrlSchema,
  gravatarMirror: z.string().trim().max(200).default(''),
  showEnv: z.boolean().default(true),
  hideOwnerInRecent: z.boolean().default(false),
  ownerBadgeText: z.string().trim().min(1).max(16).default('博主'),
  ownerBadgeColor: hexColorSchema.default('#d4a056'),
  friendBadgeEnabled: z.boolean().default(true),
  friendBadgeText: z.string().trim().min(1).max(16).default('友链'),
  friendBadgeColor: hexColorSchema.default('#10b981'),
  levelBadgeEnabled: z.boolean().default(true),
  levelRules: z.array(commentLevelRuleSchema).max(10).default(DEFAULT_COMMENT_LEVELS),
  customBadges: z.array(customCommentBadgeSchema).max(50).default([]),
  closedAll: z.boolean().default(false),
  showWhenClosed: z.boolean().default(false),
  closedAllMessage: z.string().trim().min(1).max(160).default('博主关闭了所有页面的评论'),
  closedPostMessage: z.string().trim().min(1).max(160).default('当前文章无法评论'),
  blockedRegions: z.array(commentRegionRuleSchema).max(100).default([]),
  blockedRegionMessage: z.string().trim().min(1).max(160).default('根据当地法律法规，暂不支持评论功能。'),
  auditRegions: z.array(commentRegionRuleSchema).max(100).default([]),
});

const mediaSettingsSchema = z.object({
  maxFileSizeMB: z.number().int().min(1).max(50).default(10),
});

/* ---------- Aria 旗舰主题分组配置 ---------- */

export const LIKE_EFFECTS = ['pulse', 'spark', 'ink', 'combo'] as const;
export type LikeEffect = (typeof LIKE_EFFECTS)[number];

export const BG_PATTERNS = ['grid', 'dots', 'diagonal', 'crosshatch', 'blueprint', 'ruled', 'aurora', 'cosmos', 'none'] as const;
export type BgPattern = (typeof BG_PATTERNS)[number];

const appearanceBaseSchema = z.object({
  colorMode: z.enum(['auto', 'light', 'dark']).default('auto'),
  accentLight: hexColorSchema.default('#fb6c28'),
  accentDark: hexColorSchema.default('#9999ff'),
  maxWidth: z.string().trim().refine((value) =>
    (/^[1-9]\d{2,4}px$/u.test(value) && Number.parseInt(value, 10) >= 320)
      || /^(?:[5-9]\d|100)%$/u.test(value),
  '请输入至少 320px 的像素值，或 50%–100% 的整数百分比').default('1180px'),
  fullWidthPostColumns: z.enum(['2', '3', '4']).default('4'),
  showGridBg: z.boolean().default(true),
  bgPattern: z.enum(BG_PATTERNS).default('grid'),
  bgColorLight: z.union([hexColorSchema, z.literal('')]).default(''),
  bgColorDark: z.union([hexColorSchema, z.literal('')]).default(''),
  bgImageLight: optionalUrlSchema,
  bgImageDark: optionalUrlSchema,
  enableBackToTop: z.boolean().default(true),
  enableProgressBar: z.boolean().default(true),
  likeEffect: z.enum(LIKE_EFFECTS).default('pulse'),
});

const appearanceSchema = z.preprocess((raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  if (obj.bgPattern === undefined && obj.showGridBg === false) {
    obj.bgPattern = 'none';
  } else if (typeof obj.bgPattern === 'string' && obj.showGridBg === undefined) {
    obj.showGridBg = obj.bgPattern !== 'none';
  }
  return obj;
}, appearanceBaseSchema);

const logoRadiusSchema = z
  .string()
  .trim()
  .max(20)
  .regex(/^(?:0|\d{1,3}(?:\.\d+)?(?:px|%|rem|em))$/u, '圆角值格式如 4px 或 50%')
  .default('5px');

const logoHrefSchema = z
  .string()
  .trim()
  .max(200)
  .refine(
    (v) => v === '' || v === '#' || /^\/(?!\/)/u.test(v) || /^https?:\/\//iu.test(v),
    'LOGO 跳转链接需留空、#、站内路径或 http(s)://',
  )
  .default('');

const navbarSettingsSchema = z.object({
  sticky: z.boolean().default(true),
  glass: z.boolean().default(true),
  menuAlign: z.enum(['left', 'center', 'right']).default('left'),
  showLogo: z.boolean().default(true),
  showTitle: z.boolean().default(true),
  logoHref: logoHrefSchema,
  logoRadius: logoRadiusSchema,
  showMenuIcons: z.boolean().default(true),
  menuIconHoverAnim: z.boolean().default(true),
  showSearch: z.boolean().default(true),
  searchStyle: z.enum(['pill', 'icon']).default('pill'),
  activeTextShadow: z.boolean().default(false),
  showTravellings: z.boolean().default(false),
  showForeverBlog: z.boolean().default(false),
});

export const featuredCategoryItemSchema = z.object({
  name: z.string().trim().min(1).max(40),
  title: z.string().trim().max(40).default(''),
  banner: optionalUrlSchema,
  href: z
    .string()
    .trim()
    .max(200)
    .refine(
      (v) => v === '' || /^\/(?!\/)/u.test(v) || /^https?:\/\//iu.test(v),
      '跳转链接需留空、站内路径或 http(s)://',
    )
    .default(''),
});
export type FeaturedCategoryItem = z.infer<typeof featuredCategoryItemSchema>;

export const COVER_FALLBACK_MODES = ['text-only', 'editorial-card', 'default-rotate'] as const;
export type CoverFallbackMode = (typeof COVER_FALLBACK_MODES)[number];

const homeSettingsSchema = z.object({
  showHero: z.boolean().default(false),
  heroKicker: z.string().trim().max(60).default(''),
  postsPerPage: z.number().int().min(3).max(40).default(8),
  postsPagination: z.enum(['load-more', 'numbered']).default('load-more'),
  momentsCount: z.number().int().min(0).max(10).default(3),
  showThumbnails: z.boolean().default(true),
  coverFallbackMode: z.enum(COVER_FALLBACK_MODES).default('text-only'),
  defaultThumbPool: z.array(httpUrlSchema).max(24).default([]),
  showHomeHeatmap: z.boolean().default(true),
  showArchiveHeatmap: z.boolean().default(true),
  showPublicVisitHeatmap: z.boolean().default(true),
  showFeaturedCategories: z.boolean().default(false),
  featuredTitle: z.string().trim().min(1).max(40).default('推荐分类'),
  featuredMoreText: z.string().trim().max(24).default('全部分类'),
  featuredColumns: z.enum(['3', '4']).default('4'),
  featuredBadgeStyle: z.enum(['count', 'temp', 'none']).default('count'),
  featuredItems: z.array(featuredCategoryItemSchema).max(12).default([]),
  defaultThumb: optionalUrlSchema,
  emptyText: z.string().trim().max(100).default('这里还没有内容，去后台写第一篇吧。'),
});

export const SITE_STATS_KEYS = [
  'posts',
  'categories',
  'tags',
  'words',
  'runtime',
  'lastActivity',
  'moments',
  'visits',
  'online',
] as const;
export type SiteStatsKey = (typeof SITE_STATS_KEYS)[number];

export const DEFAULT_SITE_STATS_ITEMS: SiteStatsKey[] = [
  'posts',
  'categories',
  'tags',
  'words',
  'runtime',
  'lastActivity',
];

const sidebarCardOrderSchema = z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u)).max(64)
  .refine(ids => new Set(ids).size === ids.length, '同一侧栏内的组件不能重复');

const sidebarColumnsSchema = z.object({ left: sidebarCardOrderSchema, right: sidebarCardOrderSchema });

const adSlotSchema = z.object({
  enabled: z.boolean().default(true),
  title: z.string().trim().min(1).max(80),
  href: menuHref,
  image: z.union([z.literal(''), menuHref]).default(''),
});
const asideSettingsSchema = z.object({
  ads: z.object({ left: adSlotSchema.optional(), right: adSlotSchema.optional(), posts: adSlotSchema.optional() }).optional(),
  authorStats: z.array(z.enum(['posts', 'moments', 'pages', 'categories', 'tags'])).max(3)
    .refine(items => new Set(items).size === items.length, '博主统计项不能重复').default(['posts', 'moments', 'pages']),
  widgetWeights: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), z.number().int().min(0).max(999))
    .refine(value => Object.keys(value).length <= 64).default(() => ({})),
  enable: z.boolean().default(true),
  position: z.enum(['right', 'left']).default('right'),
  homeColumns: z.enum(['1', '2', '3']).default('2'),
  secondaryCategories: z.boolean().default(true),
  secondaryUpdatedPosts: z.boolean().default(true),
  columns: sidebarColumnsSchema.optional(),
  pageColumns: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u), sidebarColumnsSchema)
    .refine(value => Object.keys(value).length <= 32).optional(),
  authorName: z.string().trim().max(60).default(''),
  authorAvatar: optionalUrlSchema,
  authorBanner: optionalUrlSchema,
  authorBio: z.string().trim().max(200).default(''),
  authorAvatarBackground: hexColorSchema.default('#2b211e'),
  avatarShape: z.enum(['circle', 'rounded']).default('circle'),
  showNotice: z.boolean().default(true),
  showStats: z.boolean().default(true),
  showSiteStatsCard: z.boolean().default(true),
  siteStatsTitle: z.string().trim().min(1).max(30).default('站点统计'),
  siteStatsItems: z
    .array(z.enum(SITE_STATS_KEYS))
    .max(SITE_STATS_KEYS.length)
    .default(DEFAULT_SITE_STATS_ITEMS),
  showLatestPosts: z.boolean().default(false),
  latestPostsCount: z.number().int().min(1).max(10).default(5),
  showRecentComments: z.boolean().default(true),
  recentCommentsCount: z.number().int().min(1).max(10).default(5),
  recentCommentAvatarShape: z.enum(['rounded', 'circle']).default('rounded'),
  recentCommentFriendStyle: z.enum(['badge', 'corner', 'icon', 'ring']).default('badge'),
  showMoments: z.boolean().default(true),
  showTags: z.boolean().default(true),
  maxTags: z.number().int().min(5).max(50).default(20),
  showQrcode: z.boolean().default(false),
  qrcodeImage: optionalUrlSchema,
  qrcodeTitle: z.string().trim().max(60).default('关注交流'),
  qrcodeDesc: z.string().trim().max(120).default('扫码关注最新更新'),
  showLifeCountdown: z.boolean().default(false),
});

const postSettingsSchema = z.object({
  listPageSize: z.number().int().min(5).max(50).default(12),
  excerptLength: z.number().int().min(40).max(300).default(120),
  rssCount: z.number().int().min(5).max(50).default(20),
  rssFullText: z.boolean().default(false),
  enableToc: z.boolean().default(true),
  showBanner: z.boolean().default(false),
  showReadingTime: z.boolean().default(true),
  showShare: z.boolean().default(true),
  enableCodeCopy: z.boolean().default(true),
  showCopyright: z.boolean().default(true),
  showCopyrightNotice: z.boolean().default(true),
  copyrightNoticeText: z.string().trim().max(300).default('若内容或图片失效，欢迎留言反馈。转载或引用请注明出处。'),
  copyrightText: z.string().trim().max(300).default('本文采用原创保护协议，转载请注明出处。'),
  showPager: z.boolean().default(true),
  openLinksInNewTab: z.boolean().default(false),
});

const codeBlockSettingsSchema = z.object({
  macDots: z.boolean().default(true),
  wordWrap: z.boolean().default(false),
  collapseLong: z.boolean().default(false),
  maxHeight: z.number().int().min(180).max(900).default(420),
});

const socialSettingsSchema = z.object({
  email: z.string().trim().max(120).default(''),
  github: optionalUrlSchema,
  gitee: optionalUrlSchema,
  zhihu: optionalUrlSchema,
  juejin: optionalUrlSchema,
  bilibili: optionalUrlSchema,
  telegram: optionalUrlSchema,
  weibo: optionalUrlSchema,
  x: optionalUrlSchema,
  dribbble: optionalUrlSchema,
  neteaseMusic: optionalUrlSchema,
  tiktok: optionalUrlSchema,
  xiaohongshu: optionalUrlSchema,
});

export const SOCIAL_URL_CHANNELS = [
  { key: 'weibo', label: '微博' },
  { key: 'x', label: 'X' },
  { key: 'dribbble', label: 'Dribbble' },
  { key: 'github', label: 'GitHub' },
  { key: 'neteaseMusic', label: '网易云音乐' },
  { key: 'bilibili', label: '哔哩哔哩' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'xiaohongshu', label: '小红书' },
  { key: 'gitee', label: 'Gitee' },
  { key: 'juejin', label: '掘金' },
  { key: 'zhihu', label: '知乎' },
  { key: 'telegram', label: 'Telegram' },
] as const satisfies readonly { key: Exclude<keyof z.infer<typeof socialSettingsSchema>, 'email'>; label: string }[];

const footerDirectorySchema = z.object({
  enabled: z.boolean().default(false),
  showSocial: z.boolean().default(true),
  showHomeFriends: z.boolean().default(true),
  autoScrollFriends: z.boolean().default(true),
  homeFriendPreviewCount: z.number().int().min(0).max(48).default(16),
  links: z.array(z.object({
    group: z.string().trim().min(1, '请填写分组').max(40).regex(/^[^|\r\n]+$/u),
    label: z.string().trim().min(1, '请填写链接名称').max(60).regex(/^[^|\r\n]+$/u),
    href: menuHref,
  })).max(48, '页脚链接最多可配置 48 条').default([]),
});

const footerBadgeSchema = z.object({
  enabled: z.boolean().default(false),
  href: menuHref.default('https://www.foreverblog.cn/go.html'),
  dayImage: httpUrlSchema.default('https://www.foreverblog.cn/assets/logo/wormhole_v2_dark.webp'),
  nightImage: httpUrlSchema.default('https://www.foreverblog.cn/assets/logo/wormhole_v2_light.webp'),
});
const footerSettingsSchema = z.object({
  foreverBlog: footerBadgeSchema.prefault({}),
  moeIcp: z.string().trim().regex(/^\d{0,20}$/u, '请输入数字备案号').default(''),
  icp: z.string().trim().max(80).default(''),
  police: z.string().trim().max(80).default(''),
  linkHtml: z.string().trim().max(2000).default(''),
  text: z.string().trim().max(200).default(''),
  startDate: dateStringSchema,
  showRuntime: z.boolean().default(false),
  showPoweredBy: z.boolean().default(true),
  showRss: z.boolean().default(true),
  showSitemap: z.boolean().default(true),
  showTrafficBadges: z.boolean().default(true),
  fullWidth: z.boolean().default(false),
  visitOffset: z.number().int().min(0).max(100_000_000).default(0),
  directory: footerDirectorySchema.prefault({}),
});

export const DEFAULT_SITE_SEO = siteSeoSchema.parse({});
export const DEFAULT_COMMENT_SETTINGS = commentSettingsSchema.parse({});
export const DEFAULT_MEDIA_SETTINGS = mediaSettingsSchema.parse({});
// Only these non-text settings can travel between sites.
export const sharedAppearanceSchema = appearanceBaseSchema.pick({
  colorMode: true, accentLight: true, accentDark: true, maxWidth: true,
  fullWidthPostColumns: true, showGridBg: true, bgPattern: true, enableBackToTop: true,
  enableProgressBar: true, likeEffect: true,
});
export const sharedLayoutSchema = asideSettingsSchema.pick({
  homeColumns: true, position: true, secondaryCategories: true, secondaryUpdatedPosts: true,
});

export const DEFAULT_APPEARANCE = appearanceSchema.parse({});
export const DEFAULT_NAVBAR_SETTINGS = navbarSettingsSchema.parse({});
export const DEFAULT_HOME_SETTINGS = homeSettingsSchema.parse({});
export const DEFAULT_ASIDE_SETTINGS = asideSettingsSchema.parse({});
export const DEFAULT_POST_SETTINGS = postSettingsSchema.parse({});
export const DEFAULT_CODE_BLOCK_SETTINGS = codeBlockSettingsSchema.parse({});
export const DEFAULT_SOCIAL_SETTINGS = socialSettingsSchema.parse({});
export const DEFAULT_FOOTER_SETTINGS = footerSettingsSchema.parse({});

const momentsAppearanceSchema = z.object({
  title: z.string().trim().min(1).max(60).default('动态'),
  emptyText: z.string().trim().min(1).max(120).default('暂无动态。'),
  effect: z.enum(['none', 'fade', 'rise']).default('none'),
  maxHeight: z.number().int().min(100).max(1500).default(300),
});

const themeOptionsBaseSchema = z.object({
  aria: ariaExtrasSchema.optional(),
  fields: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,47}$/u), z.number())
    .refine(values => Object.keys(values).length <= 128).optional(),
  appearance: appearanceSchema.optional(),
  navbar: navbarSettingsSchema.optional(),
  home: homeSettingsSchema.pick({
    showHero: true,
    heroKicker: true,
    showThumbnails: true,
    coverFallbackMode: true,
    defaultThumbPool: true,
    showHomeHeatmap: true,
    showArchiveHeatmap: true,
    showPublicVisitHeatmap: true,
    showFeaturedCategories: true,
    featuredTitle: true,
    featuredMoreText: true,
    featuredColumns: true,
    featuredBadgeStyle: true,
    featuredItems: true,
    defaultThumb: true,
    emptyText: true,
  }).optional(),
  aside: asideSettingsSchema.optional(),
  codeBlock: codeBlockSettingsSchema.optional(),
  social: socialSettingsSchema.optional(),
  footer: footerSettingsSchema.pick({
    startDate: true,
    showRuntime: true,
    showPoweredBy: true,
    showRss: true,
    showSitemap: true,
    showTrafficBadges: true,
    visitOffset: true,
  }).extend({
    linkHtml: footerSettingsSchema.shape.linkHtml.optional(),
    foreverBlog: footerBadgeSchema.optional(),
    moeIcp: footerSettingsSchema.shape.moeIcp.optional(),
    directory: footerDirectorySchema.optional(),
    fullWidth: z.boolean().optional(),
  }).optional(),
  notice: z.string().trim().max(5000).optional(),
  customCss: z.string().max(20_000).optional(),
  moments: momentsAppearanceSchema.optional(),
});

export const themeOptionsSchema = z.preprocess(migrateLegacyThemeKey, themeOptionsBaseSchema);
export const themePackageSettingsSchema = z.preprocess(
  migrateLegacyThemeKey,
  themeOptionsBaseSchema.omit({ customCss: true, notice: true }),
);
export type ThemeOptions = z.infer<typeof themeOptionsBaseSchema>;
export const profileSchema = z.object({
  name: z.string().trim().max(60).default(''),
  avatar: optionalUrlSchema,
  bio: z.string().trim().max(240).default(''),
  website: optionalUrlSchema,
  email: z.union([z.literal(''), z.email().max(160)]).default(''),
  showEmail: z.boolean().default(false),
});

export const siteSchema = z.object({
  title: z.string().trim().min(1).max(100),
  profile: profileSchema.default(() => profileSchema.parse({})),
  slogan: z.string().max(200).default(''),
  description: z.string().max(300).default(''),
  logo: brandUrlSchema('logo'),
  logoDark: brandUrlSchema('logoDark'),
  siteLogo: brandUrlSchema('siteLogo'),
  favicon: brandUrlSchema('favicon'),
  faviconDark: brandUrlSchema('faviconDark'),
  notice: z.string().trim().max(5000).default(''),
  noticeDraft: z.string().trim().min(1).max(5000).optional(),
  url: z.url({ protocol: /^https?$/, message: '站点地址必须是 http/https 完整地址' }),
  timezone: timezoneSchema,
  theme: themeIdSchema.default('aria'),
  themePackage: themeKey.optional(),
  themeCssHistory: z.preprocess(migrateLegacyThemeKey, z.record(themeKey, z.string().max(20_000))).default({}),
  themeOptions: z.preprocess(migrateLegacyThemeKey, z.record(themeKey, themeOptionsSchema)).default({}),
  menus: menusSchema.default({ defaultId: null, groups: [] }),
  categories: categoriesSchema.default([]),
  categoryRedirects: z.record(categorySlugSchema, categorySlugSchema)
    .refine(redirects => Object.keys(redirects).length <= 100).default({}),
  permalinks: storedPermalinksSchema.default(defaultPermalinks),
  allowIndexing: z.boolean().default(true),
  welcomeOnInstall: z.literal(true).optional(),
  accessLogRetentionDays: z.int().min(1).max(90).default(14),
  trafficPolicy: trafficPolicySchema.prefault({}),
  customHead: customHeadSchema.optional(),
  modules: z
    .object({
      posts: z.boolean().default(true),
      moments: z.boolean().default(true),
      pages: z.boolean().default(true),
      comments: z.boolean().optional(),
      archives: z.boolean().optional(),
      taxonomy: z.boolean().optional(),
      search: z.boolean().optional(),
      rss: z.boolean().optional(),
      seo: z.boolean().optional(),
      links: z.boolean().optional(),
      photos: z.boolean().optional(),
      analytics: z.boolean().optional(),
    })
    .strict(),
  nav: z.array(z.object({ label: z.string().min(1).max(30), href: z.string().max(200) })).max(20).default([]),
  links: z.array(friendLinkSchema).max(500).default([]),
  friendLinks: z.object({
    expiryDays: z.number().int().min(1).max(365).default(30),
    profile: z.object({
      title: z.string().trim().min(1).max(80),
      url: httpUrlSchema,
      avatar: httpUrlSchema,
      description: z.string().trim().min(1).max(240),
    }).optional(),
  }).prefault({}),
  photos: z.array(z.object({ title: z.string().trim().min(1).max(80), url: httpUrlSchema, description: z.string().trim().max(240).default('') })).max(100).default([]),
  mediaAllowedHosts: z.array(z.string().min(1).max(253)).max(50).default([]),
  seo: siteSeoSchema.default(() => ({ ...DEFAULT_SITE_SEO })),
  comment: commentSettingsSchema.default(() => ({ ...DEFAULT_COMMENT_SETTINGS })),
  media: mediaSettingsSchema.default(() => ({ ...DEFAULT_MEDIA_SETTINGS })),
  appearance: appearanceSchema.default(() => ({ ...DEFAULT_APPEARANCE })),
  navbar: navbarSettingsSchema.default(() => ({ ...DEFAULT_NAVBAR_SETTINGS })),
  home: homeSettingsSchema.default(() => ({ ...DEFAULT_HOME_SETTINGS })),
  aside: asideSettingsSchema.default(() => ({ ...DEFAULT_ASIDE_SETTINGS })),
  post: postSettingsSchema.default(() => ({ ...DEFAULT_POST_SETTINGS })),
  codeBlock: codeBlockSettingsSchema.default(() => ({ ...DEFAULT_CODE_BLOCK_SETTINGS })),
  social: socialSettingsSchema.default(() => ({ ...DEFAULT_SOCIAL_SETTINGS })),
  footer: footerSettingsSchema.default(() => ({ ...DEFAULT_FOOTER_SETTINGS })),
  customCss: z.string().max(20_000).default(''),
});
export type SiteConfig = z.infer<typeof siteSchema>;

export function siteForTheme(site: SiteConfig, theme = site.theme) {
  const options = site.themeOptions[theme];
  return {
    ...site,
    ...options,
    theme,
    appearance: { ...site.appearance, ...options?.appearance },
    navbar: { ...site.navbar, ...options?.navbar },
    home: { ...site.home, ...options?.home },
    footer: { ...site.footer, ...options?.footer },
    moments: options?.moments ?? momentsAppearanceSchema.parse({}),
    aria: options?.aria ?? ariaExtrasSchema.parse({}),
  };
}

const momentFields = z.object({
  content: z.string().max(10_000),
  images: z.array(httpUrlSchema).max(20),
  tags: z.array(tagSchema).max(20),
  draft: z.boolean(),
});

export const momentCreateSchema = momentFields.extend({
  content: momentFields.shape.content.default(''),
  images: momentFields.shape.images.default([]),
  tags: momentFields.shape.tags.default([]),
  draft: momentFields.shape.draft.default(false),
});
export const momentPatchSchema = momentFields.partial();

export const postFields = z.object({
  title: z.string().trim().min(1).max(200),
  slug: slugSchema,
  description: z.string().max(300),
  categories: z.array(tagSchema),
  tags: z.array(tagSchema),
  template: postTemplateSchema.optional(),
  metadata: postMetadataSchema.optional(),
  publishedAt: timeSchema.optional(),
  comments: contentCommentModeSchema.optional(),
  cover: z.union([z.literal(''), httpUrlSchema]).optional(),
  pinned: z.boolean().optional(),
  toc: triStateSchema.optional(),
  banner: triStateSchema.optional(),
  copyright: triStateSchema.optional(),
  seo: seoMetaSchema.optional(),
  body: z.string().max(200_000),
  draft: z.boolean(),
});

export const postInputSchema = postFields.extend({
  description: postFields.shape.description.default(''),
  categories: postFields.shape.categories.default([]),
  tags: postFields.shape.tags.default([]),
  body: postFields.shape.body.default(''),
  draft: postFields.shape.draft.default(true),
});
export const postPatchSchema = postFields.partial().extend({ seo: seoMetaPatchSchema.nullable().optional() });
