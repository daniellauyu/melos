import { z } from 'zod';
import { siteSchema } from './index';
import { normalizeRedirectFrom, permalinkRedirectSchema } from './permalinks';

const { title, slogan, description, url, timezone, theme, allowIndexing, seo } = siteSchema.shape;
const { keywords, defaultDescription, llmsTxtEnabled, baiduPushEnabled, baiduPushToken, indexnowEnabled, indexnowKey, autoPushOnPublish, bingWebmasterApiKey } = seo.unwrap().shape;

export const siteSettingsPatchSchema = z.strictObject({
  title: title.optional(),
  slogan: slogan.unwrap().optional(),
  description: description.unwrap().optional(),
  url: url.optional(),
  timezone: timezone.optional(),
  theme: theme.unwrap().optional(),
  allowIndexing: allowIndexing.unwrap().optional(),
  seo: z.strictObject({
    keywords: keywords.unwrap().optional(),
    defaultDescription: defaultDescription.unwrap().optional(),
    llmsTxtEnabled: llmsTxtEnabled.unwrap().optional(),
    baiduPushEnabled: baiduPushEnabled.unwrap().optional(),
    baiduPushToken: baiduPushToken.unwrap().optional(),
    indexnowEnabled: indexnowEnabled.unwrap().optional(),
    indexnowKey: indexnowKey.unwrap().optional(),
    autoPushOnPublish: autoPushOnPublish.unwrap().optional(),
    bingWebmasterApiKey: bingWebmasterApiKey.unwrap().optional(),
  }).optional(),
  comment: z.strictObject({
    hideOwnerInRecent: z.boolean().optional(),
  }).optional(),
  post: z.strictObject({
    showShare: z.boolean().optional(),
  }).optional(),
  permalinks: z.strictObject({
    legacySlugRedirect: z.boolean().optional(),
    redirects: z.array(permalinkRedirectSchema).max(200, '自定义重定向规则最多 200 条').optional(),
  }).superRefine((value, ctx) => {
    if (!value.redirects) return;
    const seenFrom = new Set<string>();
    value.redirects.forEach((rule, index) => {
      const normalized = normalizeRedirectFrom(rule.from);
      if (seenFrom.has(normalized)) {
        ctx.addIssue({ code: 'custom', path: ['redirects', index, 'from'], message: `重复的重定向旧路径：${normalized}` });
      }
      seenFrom.add(normalized);
    });
  }).optional(),
});
