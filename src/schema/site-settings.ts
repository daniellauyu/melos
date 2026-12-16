import { z } from 'zod';
import { siteSchema } from './index';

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
});
