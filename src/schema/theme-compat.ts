import { z } from 'zod';
import { httpUrlSchema, optionalUrlSchema } from './url';
import { legacyThemeId, themeKey } from './theme-id';
import { brandUrlSchema } from './branding';

// Keep validating stored settings even when the original source theme is absent.
export const ariaExtrasSchema = z.object({
  carousel: z.boolean().default(false),
  carouselSource: z.enum(['recent', 'manual']).default('recent'),
  carouselCount: z.number().int().min(2).max(8).default(4),
  carouselStyle: z.enum(['droplet', 'cinema', 'classic']).default('droplet'),
  carouselRatio: z.enum(['auto', '3:1', '5:2', '2:1', '16:9']).default('auto'),
  carouselImageFit: z.enum(['cover', 'contain']).default('cover'),
  carouselInterval: z.number().int().min(0).max(20).default(0),
  carouselItems: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    href: z.union([httpUrlSchema, z.string().regex(/^\/(?!\/)[^\\\s]*$/u)]),
    image: optionalUrlSchema,
  })).max(8).default([]),
  featuredCategories: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  search: z.object({
    subtitle: z.string().trim().max(120).default(''),
    placeholder: z.string().trim().max(120).default(''),
    colorfulTopics: z.boolean().default(false),
    outlinedTopics: z.boolean().default(false),
    searchTitleIcon: brandUrlSchema('searchTitleIcon'),
    searchRecommendationsIcon: brandUrlSchema('searchRecommendationsIcon'),
    searchBanner: brandUrlSchema('searchBanner'),
  }).prefault({}),
  sectionBanners: z.object({
    moments: optionalUrlSchema,
    archives: optionalUrlSchema,
    categories: optionalUrlSchema,
    tags: optionalUrlSchema,
  }).prefault({}),
  archiveTitle: z.string().trim().min(1).max(60).default('归档'),
  archivePeriod: z.enum(['month', 'year']).default('month'),
  tagsTitle: z.string().trim().min(1).max(60).default('标签'),
  categoriesTitle: z.string().trim().min(1).max(60).default('分类'),
  photosTitle: z.string().trim().min(1).max(60).default('相册'),
  linksTitle: z.string().trim().min(1).max(60).default('友情链接'),
  guestbookTitle: z.string().trim().min(1).max(60).default('留言板'),
  articleAside: z.boolean().default(true),
  momentsAside: z.boolean().default(true),
  photosGap: z.number().int().min(4).max(32).default(16),
});

export function migrateLegacyThemeKey(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = { ...(raw as Record<string, unknown>) };
  if (Object.hasOwn(obj, legacyThemeId) && !Object.hasOwn(obj, 'aria')) {
    obj.aria = obj[legacyThemeId];
  }
  delete obj[legacyThemeId];
  return obj;
}

export const themeIdSchema = z.preprocess((v) => (v === legacyThemeId ? 'aria' : v), themeKey);
