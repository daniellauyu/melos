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

export const httpUrlSchema = z.url({ protocol: /^https?$/, message: '仅允许 http/https 图片地址' });

const tagSchema = z.string().trim().min(1).max(40);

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

export const siteSchema = z.object({
  title: z.string().trim().min(1).max(100),
  slogan: z.string().max(200).default(''),
  description: z.string().max(300).default(''),
  url: z.url({ protocol: /^https?$/, message: '站点地址必须是 http/https 完整地址' }),
  timezone: timezoneSchema,
  theme: z.enum(['ink', 'minimal']),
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
  body: z.string().max(200_000).default(''),
  draft: z.boolean().default(true),
});
