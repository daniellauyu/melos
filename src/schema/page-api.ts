import { z } from 'zod';
import { httpUrlSchema, pageSlugSchema, postInputSchema, triStateSchema } from './index';

export const pageInputSchema = postInputSchema.pick({ title: true, description: true, seo: true, body: true, draft: true, toc: true, cover: true, banner: true })
  .extend({ slug: pageSlugSchema, comments: triStateSchema.optional() });
export const pagePatchSchema = pageInputSchema.partial().extend({
  cover: z.union([httpUrlSchema, z.literal('')]).optional(),
});
