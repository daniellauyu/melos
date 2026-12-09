import { z } from 'zod';

const categoryIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, '分类 ID 格式无效');
const categoryUrlSchema = z.union([
  z.literal(''),
  z.url({ protocol: /^https?$/, message: '封面图仅允许 http/https 地址' }),
]).default('');

export const categorySlugSchema = z
  .string()
  .trim()
  .min(1, '请输入分类别名')
  .max(64, '分类别名不能超过 64 个字符')
  .refine((value) => !/[\s/?#\\<>'"`\u0000-\u001f\u007f]/u.test(value) && value !== '.' && value !== '..', '分类别名不能包含空白或特殊路径字符');

export const categoryItemSchema = z.object({
  id: categoryIdSchema,
  name: z.string().trim().min(1, '请输入分类名称').max(40, '分类名称不能超过 40 字'),
  slug: categorySlugSchema,
  parent: categoryIdSchema.nullable().default(null),
  cover: categoryUrlSchema,
  description: z.string().trim().max(300, '分类描述不能超过 300 字').default(''),
});

export const categoriesSchema = z
  .array(categoryItemSchema)
  .max(100, '分类目录最多支持 100 个')
  .superRefine((items, ctx) => {
    const byId = new Map<string, (typeof items)[number]>();
    const names = new Set<string>();
    const slugs = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (byId.has(item.id)) {
        ctx.addIssue({ code: 'custom', path: [index, 'id'], message: '分类 ID 重复' });
      }
      byId.set(item.id, item);
      if (names.has(item.name)) {
        ctx.addIssue({ code: 'custom', path: [index, 'name'], message: `分类名称「${item.name}」已存在` });
      }
      names.add(item.name);
      const slugKey = item.slug.toLowerCase();
      if (slugs.has(slugKey)) {
        ctx.addIssue({ code: 'custom', path: [index, 'slug'], message: `分类别名「${item.slug}」已存在` });
      }
      slugs.add(slugKey);
    }

    for (const [index, item] of items.entries()) {
      let parent = item.parent;
      const visited = new Set([item.id]);
      while (parent !== null) {
        const entry = byId.get(parent);
        if (!entry || visited.has(parent) || visited.size >= 3) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'parent'],
            message: '上级目录必须存在，最多支持三级且不能循环嵌套',
          });
          break;
        }
        visited.add(parent);
        parent = entry.parent;
      }
    }
  });

export type CategoryItem = z.infer<typeof categoryItemSchema>;

/** 根据用户输入或名称生成安全的分类别名。 */
export function normalizeCategorySlug(raw: string, fallbackName: string): string {
  const source = raw.trim() || fallbackName.trim();
  const cleaned = source
    .replace(/\s+/gu, '-')
    .replace(/[/?#\\<>'"`\u0000-\u001f\u007f]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '')
    .toLowerCase()
    .slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'category';
  return cleaned;
}
