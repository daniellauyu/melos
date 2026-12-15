import { z } from 'zod';
import { siteSchema } from './index';

const { title, slogan, description, url, timezone, theme, allowIndexing, seo } = siteSchema.shape;
const { keywords, defaultDescription } = seo.unwrap().shape;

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
  }).optional(),
  comment: z.strictObject({
    hideOwnerInRecent: z.boolean().optional(),
  }).optional(),
  post: z.strictObject({
    showShare: z.boolean().optional(),
  }).optional(),
});
