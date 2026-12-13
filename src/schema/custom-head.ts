import { z } from 'zod';

const snippet = z.string().max(12_000).default('');
export const customHeadSchema = z.object({
  global: snippet,
  content: snippet,
  analytics: snippet,
});

export type CustomHead = z.infer<typeof customHeadSchema>;
