import { z } from 'zod';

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
  'admin', 'api', 'posts', 'moments', 'healthz', 'setup', 'login', 'logout',
  'theme.css', 'robots.txt', 'favicon.ico', '404', '_astro', 'static',
]);

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .min(1, 'slug 不能为空')
  .max(100)
  .regex(SLUG_PATTERN, 'slug 只能包含小写字母、数字与连字符');

export const pageSlugSchema = slugSchema.refine((s) => !RESERVED_SLUGS.has(s), 'slug 与保留路由冲突');

export const httpUrlSchema = z.url({ protocol: /^https?$/, message: '仅允许 http/https 地址' });
const optionalUrlSchema = z.union([z.literal(''), httpUrlSchema]).default('');

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色须为 6 位十六进制，例如 #fb6c28');
const dateStringSchema = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式需为 YYYY-MM-DD')]).default('');
const tagSchema = z.string().trim().min(1).max(40);
export const triStateSchema = z.enum(['auto', 'show', 'hide']);
export type TriState = z.infer<typeof triStateSchema>;

export const seoMetaSchema = z.object({
  title: z.string().trim().max(200).default(''),
  description: z.string().trim().max(300).default(''),
  noindex: z.boolean().default(false),
});
export type SeoMeta = z.infer<typeof seoMetaSchema>;

export const MODULE_IDS = ['posts', 'moments', 'pages'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

const baseMeta = {
  createdAt: timeSchema,
  updatedAt: timeSchema,
  publishedAt: timeSchema.nullable(),
  draft: z.boolean(),
};

/**
 * 发布规则：发布内容必须有 publishedAt；V1 不允许未来发布时间（定时发布）。
 * 草稿的 publishedAt 可为空或保留历史值。
 */
function publishRule(now: number) {
  return (v: { draft: boolean; publishedAt: string | null }, ctx: z.RefinementCtx) => {
    if (!v.draft && !v.publishedAt) {
      ctx.addIssue({ code: 'custom', path: ['publishedAt'], message: '发布内容必须提供 publishedAt' });
    }
    if (v.publishedAt && Date.parse(v.publishedAt) > now + 60_000) {
      ctx.addIssue({ code: 'custom', path: ['publishedAt'], message: 'V1 不支持定时发布，publishedAt 不能是未来时间' });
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
      categories: z.array(tagSchema).max(10).default([]),
      tags: z.array(tagSchema).max(20).default([]),
      cover: httpUrlSchema.optional(),
      pinned: z.boolean().default(false),
      toc: triStateSchema.default('auto'),
      copyright: triStateSchema.default('auto'),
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

const siteSeoSchema = z.object({
  titleTemplate: z.string().trim().max(80).default('%s · %site'),
  defaultDescription: z.string().trim().max(300).default(''),
  keywords: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  defaultOgImage: optionalUrlSchema,
  twitterHandle: z.string().trim().max(40).default(''),
  robotsTxt: z.string().max(1000).default(''),
});

const commentSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  requireAudit: z.boolean().default(true),
  notifyAdmin: z.boolean().default(true),
  notifyReply: z.boolean().default(true),
  pageSize: z.number().int().min(5).max(50).default(10),
  placeholder: z.string().trim().max(120).default('保持理智，相信未来'),
  avatarStyle: z.enum(['initials', 'wavatar', 'identicon', 'retro', 'mp']).default('initials'),
  gravatarMirror: z.string().trim().max(200).default(''),
});

const mediaSettingsSchema = z.object({
  maxFileSizeMB: z.number().int().min(1).max(50).default(10),
});

/* ---------- Joe 2.0 主题分组配置 ---------- */

const appearanceSchema = z.object({
  colorMode: z.enum(['auto', 'light', 'dark']).default('auto'),
  accentLight: hexColorSchema.default('#fb6c28'),
  accentDark: hexColorSchema.default('#9999ff'),
  maxWidth: z.enum(['1180px', '1280px', '1360px']).default('1180px'),
  showGridBg: z.boolean().default(true),
  bgImageLight: optionalUrlSchema,
  bgImageDark: optionalUrlSchema,
  enableBackToTop: z.boolean().default(true),
  enableProgressBar: z.boolean().default(true),
});

const navbarSettingsSchema = z.object({
  sticky: z.boolean().default(true),
  glass: z.boolean().default(true),
  fullWidth: z.boolean().default(false),
});

const homeSettingsSchema = z.object({
  showHero: z.boolean().default(true),
  heroKicker: z.string().trim().max(60).default('Melos · 个人写作空间'),
  postsPerPage: z.number().int().min(3).max(20).default(8),
  momentsCount: z.number().int().min(0).max(10).default(3),
  showThumbnails: z.boolean().default(true),
  defaultThumb: optionalUrlSchema,
  emptyText: z.string().trim().max(100).default('这里还没有内容，去后台写第一篇吧。'),
});

const asideSettingsSchema = z.object({
  enable: z.boolean().default(true),
  position: z.enum(['right', 'left']).default('right'),
  authorName: z.string().trim().max(60).default(''),
  authorAvatar: optionalUrlSchema,
  authorBanner: optionalUrlSchema,
  authorBio: z.string().trim().max(200).default(''),
  avatarShape: z.enum(['circle', 'rounded']).default('circle'),
  showNotice: z.boolean().default(true),
  showStats: z.boolean().default(true),
  showLatestPosts: z.boolean().default(false),
  latestPostsCount: z.number().int().min(1).max(10).default(5),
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
  enableToc: z.boolean().default(true),
  showReadingTime: z.boolean().default(true),
  enableCodeCopy: z.boolean().default(true),
  showCopyright: z.boolean().default(true),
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
});

const footerSettingsSchema = z.object({
  icp: z.string().trim().max(80).default(''),
  police: z.string().trim().max(80).default(''),
  text: z.string().trim().max(200).default(''),
  startDate: dateStringSchema,
  showRuntime: z.boolean().default(false),
  showPoweredBy: z.boolean().default(true),
});

export const DEFAULT_SITE_SEO = siteSeoSchema.parse({});
export const DEFAULT_COMMENT_SETTINGS = commentSettingsSchema.parse({});
export const DEFAULT_MEDIA_SETTINGS = mediaSettingsSchema.parse({});
export const DEFAULT_APPEARANCE = appearanceSchema.parse({});
export const DEFAULT_NAVBAR_SETTINGS = navbarSettingsSchema.parse({});
export const DEFAULT_HOME_SETTINGS = homeSettingsSchema.parse({});
export const DEFAULT_ASIDE_SETTINGS = asideSettingsSchema.parse({});
export const DEFAULT_POST_SETTINGS = postSettingsSchema.parse({});
export const DEFAULT_CODE_BLOCK_SETTINGS = codeBlockSettingsSchema.parse({});
export const DEFAULT_SOCIAL_SETTINGS = socialSettingsSchema.parse({});
export const DEFAULT_FOOTER_SETTINGS = footerSettingsSchema.parse({});

export const siteSchema = z.object({
  title: z.string().trim().min(1).max(100),
  slogan: z.string().max(200).default(''),
  description: z.string().max(300).default(''),
  logo: optionalUrlSchema,
  favicon: optionalUrlSchema,
  notice: z.string().trim().max(2000).default(''),
  url: z.url({ protocol: /^https?$/, message: '站点地址必须是 http/https 完整地址' }),
  timezone: timezoneSchema,
  theme: z.enum(['ink', 'minimal', 'joe']),
  allowIndexing: z.boolean().default(true),
  modules: z
    .object({
      posts: z.boolean().default(true),
      moments: z.boolean().default(true),
      pages: z.boolean().default(true),
    })
    .strict(),
  nav: z.array(z.object({ label: z.string().min(1).max(30), href: z.string().max(200) })).max(20).default([]),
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

/** 手机 API：创建动态 */
export const momentCreateSchema = z.object({
  content: z.string().max(10_000).default(''),
  images: z.array(httpUrlSchema).max(20).default([]),
  tags: z.array(tagSchema).max(20).default([]),
  draft: z.boolean().default(false),
});

/** 手机 API：创建/更新文章 */
export const postInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  slug: slugSchema,
  description: z.string().max(300).default(''),
  categories: z.array(tagSchema).max(10).default([]),
  tags: z.array(tagSchema).max(20).default([]),
  cover: httpUrlSchema.optional(),
  pinned: z.boolean().optional(),
  toc: triStateSchema.optional(),
  copyright: triStateSchema.optional(),
  seo: seoMetaSchema.optional(),
  body: z.string().max(200_000).default(''),
  draft: z.boolean().default(true),
});
