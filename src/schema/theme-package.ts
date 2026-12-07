import { z } from 'zod';
import { themeOptionsSchema } from './index';

export const themePackageId = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/u)
  .refine((id) => !['ink', 'joe', 'minimal'].includes(id), '主题包 ID 不能与内置主题相同。');

export const themeAssetName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,70}\.(?:png|jpe?g|webp|gif|woff2)$/u);
export const MAX_THEME_BYTES = 3 * 1024 * 1024;
export const themePackageSchema = z.strictObject({
  format: z.literal(1),
  id: themePackageId,
  name: z.string().trim().min(1).max(60),
  version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/u),
  layout: z.enum(['ink', 'minimal', 'joe']),
  description: z.string().trim().max(240).default(''),
  settings: themeOptionsSchema.omit({ customCss: true }).optional(),
  css: z.string().max(50_000).default(''),
  assets: z.record(themeAssetName, z.string().max(2_000_000)).default({}),
}).superRefine((pack, ctx) => {
  const entries = Object.entries(pack.assets);
  if (entries.length > 20 || entries.reduce((total, [, content]) => total + content.length, 0) > 2_700_000) {
    ctx.addIssue({ code: 'custom', path: ['assets'], message: '每个主题包最多 20 个静态资源，总大小不能超过限制。' });
  }
});
export type ThemePackage = z.infer<typeof themePackageSchema>;
