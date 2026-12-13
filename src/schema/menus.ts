import { z } from 'zod';

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const menuHref = z.string().trim().min(1).max(500).refine((value) => {
  if (/[\\\s\u0000-\u001f\u007f]/u.test(value)) return false;
  return (/^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value)) && URL.canParse(value, 'https://melos.invalid');
}, '请输入站内路径或 HTTP/HTTPS 链接');

const target = z.discriminatedUnion('type', [
  z.object({ type: z.literal('group') }),
  z.object({ type: z.literal('link'), value: menuHref }),
  z.object({ type: z.literal('content'), value: z.string().regex(/^(post|moment|page)_[0-9A-HJKMNP-TV-Z]{26}$/) }),
]);

export const MENU_ICONS = [
  'auto',
  'home',
  'article',
  'moment',
  'archive',
  'category',
  'tag',
  'search',
  'link',
  'photo',
  'about',
  'message',
  'flame',
  'apps',
  'book',
  'code',
  'compass',
  'star',
  'none',
] as const;

export type MenuIconId = string;

export const menuGroupSchema = z.object({
  id: key,
  name: z.string().trim().min(1, '请输入分组名称').max(40),
  items: z.array(z.object({
    id: key,
    parent: key.nullable(),
    label: z.string().trim().min(1, '请输入菜单名称').max(60),
    icon: z.string().trim().max(64).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u, '请输入图标名称，例如 train-subway').optional(),
    target,
  })).max(80),
}).superRefine(({ items }, ctx) => {
  const byId = new Map(items.map((item) => [item.id, item]));
  if (byId.size !== items.length) ctx.addIssue({ code: 'custom', message: '菜单项目 ID 重复' });
  for (const [index, item] of items.entries()) {
    let parent = item.parent;
    const visited = new Set([item.id]);
    while (parent !== null) {
      const entry = byId.get(parent);
      if (!entry || visited.has(parent) || visited.size >= 3) {
        ctx.addIssue({ code: 'custom', path: ['items', index, 'parent'], message: '父级必须存在，菜单最多三级且不能循环嵌套' });
        break;
      }
      visited.add(parent);
      parent = entry.parent;
    }
  }
});

export const menusSchema = z.object({
  defaultId: key.nullable(),
  groups: z.array(menuGroupSchema).max(20),
}).superRefine(({ groups, defaultId }, ctx) => {
  const ids = new Set(groups.map((group) => group.id));
  if (ids.size !== groups.length || new Set(groups.map((group) => group.name)).size !== groups.length) {
    ctx.addIssue({ code: 'custom', message: '菜单分组名称必须唯一' });
  }
  if ((groups.length && (!defaultId || !ids.has(defaultId))) || (!groups.length && defaultId !== null)) {
    ctx.addIssue({ code: 'custom', message: '请选择有效的默认菜单' });
  }
});

export type MenuGroup = z.infer<typeof menuGroupSchema>;
