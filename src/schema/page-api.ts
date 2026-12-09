import { pageSlugSchema, postInputSchema, triStateSchema } from './index';

export const pageInputSchema = postInputSchema.pick({ title: true, description: true, seo: true, body: true, draft: true, toc: true })
  .extend({ slug: pageSlugSchema, comments: triStateSchema.optional() });
export const pagePatchSchema = pageInputSchema.partial();
