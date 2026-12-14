import { z } from 'zod';
import { httpUrlSchema, pageSlugSchema, postFields, postInputSchema, seoMetaPatchSchema, triStateSchema } from './index';

const pageFields = postFields.pick({ title: true, description: true, seo: true, body: true, draft: true, toc: true, cover: true, banner: true })
  .extend({ slug: pageSlugSchema, comments: triStateSchema.optional() });

export const pageInputSchema = postInputSchema.pick({ title: true, description: true, seo: true, body: true, draft: true, toc: true, cover: true, banner: true })
  .extend({ slug: pageSlugSchema, comments: triStateSchema.optional() });
export const pagePatchSchema = pageFields.partial().extend({
  cover: z.union([httpUrlSchema, z.literal('')]).optional(),
  seo: seoMetaPatchSchema.nullable().optional(),
});
