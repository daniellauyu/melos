import { z } from 'zod';

export const permalinkPrefixes = ['archives', 'categories', 'tags', 'links', 'photos', 'journals'] as const;
export type PermalinkSection = (typeof permalinkPrefixes)[number];

export const postPermalinkStyles = {
  slug: '默认',
  year: '年份型',
  month: '年月型',
  day: '年月日型',
  id: 'ID 型',
  'id-slug': 'ID 别名型',
} as const;

export const defaultPermalinks = {
  postStyle: 'slug',
  pageStyle: 'root',
  suffix: '.html',
  archives: 'archives',
  categories: 'categories',
  tags: 'tags',
  links: 'links',
  photos: 'photos',
  journals: 'journals',
  legacySlugRedirect: true,
  redirects: [] as { from: string; to: string }[],
} as const;

const reserved = new Set([
  'admin', 'api', 'pages', 'moments', 'browse', 'comments', 'healthz', 'setup', 'login', 'logout',
  'theme', 'theme-assets', 'melos-source-themes', 'branding', 'robots', 'rss', 'sitemap', 'favicon', '404', 'static', 'install', 'cli',
  'index', 'shortcuts', 'melos-brand', 'aria-brand', 'joe-brand',
]);
// Root URLs are served alongside these built-in files.
const reservedFiles = new Set([
  'index.html', 'theme.css', 'rss.xml', 'sitemap.xml', 'robots.txt', 'llms.txt', 'install.sh', 'install.ps1',
  'admin.css', 'admin.js', 'admin-cli.js', 'admin-friend-links.js', 'admin-icons.svg', 'admin-theme-init.js',
  'aria-theme.js', 'aria-theme-init.js', 'aria-sidebar-editor.js', 'author-greeting.js', 'comment-admin.js', 'comment-settings.js', 'comments.js',
  'cover-image.js', 'friend-links.js', 'footer-directory.js', 'developer-log.js', 'featured-categories-admin.js', 'heatmap.js',
  'quick-search.js', 'search-page.js', 'home-carousel.js', 'post-feed.js', 'reader-enhance.js', 'theme-library.js',
  'comment-avatar-default.svg', 'melos-theme-example.json',
]);
const prefix = z.string().trim().max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, '前缀只能包含小写字母、数字与连字符')
  .refine((value) => !reserved.has(value), '前缀与系统路径冲突');

export function normalizeRedirectFrom(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.length > 1 ? trimmed.replace(/\/+$/u, '') : trimmed;
}

export function normalizeRedirectRules(rules: { from: string; to: string }[]): { from: string; to: string }[] {
  return rules.map((rule) => ({ from: normalizeRedirectFrom(rule.from), to: rule.to.trim() }));
}

const storedRedirectSchema = z.object({
  from: z.string().trim().min(2, '旧路径不能为空').max(300, '旧路径过长')
    .refine((value) => {
      const normalized = normalizeRedirectFrom(value);
      return normalized.startsWith('/') && !normalized.startsWith('//') && !/[\s?#]/u.test(normalized);
    }, '旧路径须以单个 / 开头，且不能包含空格、? 或 #')
    .refine((value) => {
      const normalized = normalizeRedirectFrom(value);
      return normalized !== '/' && !/^\/(?:admin(?:\/|$)|api(?:\/|$)|healthz(?:\/|$))/iu.test(normalized);
    }, '旧路径不能拦截首页、后台或系统接口'),
  to: z.string().trim().min(1, '目标路径不能为空').max(500, '目标路径过长')
    .refine((value) => !/\s/u.test(value), '目标路径不能包含空格')
    .refine((value) => (value.startsWith('/') && !value.startsWith('//')) || /^https?:\/\//iu.test(value), '目标路径须为站内路径（以 / 开头）或 http(s) 链接'),
}).refine((rule) => normalizeRedirectFrom(rule.from) !== rule.to, { path: ['to'], message: '目标路径不能与旧路径相同' });
// 历史配置可能含有带尾斜杠的自循环。读取时兼容，保存时拒绝。
export function isSelfRedirect(from: string, to: string): boolean {
  if (!to.startsWith('/')) return false;
  return normalizeRedirectFrom(from) === normalizeRedirectFrom(to.split(/[?#]/u, 1)[0]!);
}

export const permalinkRedirectSchema = storedRedirectSchema.refine(
  ({ from, to }) => !isSelfRedirect(from, to),
  { path: ['to'], message: '目标路径不能与旧路径相同' },
);
export type PermalinkRedirect = z.infer<typeof permalinkRedirectSchema>;

export function parseRedirectLines(raw: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^(.+?)\s*(?:->|=>|\|)\s*(.+)$/u.exec(trimmed);
    if (!match) {
      throw new Error(`重定向规则格式错误：「${trimmed}」，请使用“旧路径 -> 目标路径”格式`);
    }
    const rule = permalinkRedirectSchema.safeParse({ from: match[1], to: match[2] });
    if (!rule.success) throw new Error(rule.error.issues[0]!.message);
    out.push({ from: normalizeRedirectFrom(rule.data.from), to: rule.data.to });
  }
  return out;
}

export const storedPermalinksSchema = z.object({
  postStyle: z.enum(Object.keys(postPermalinkStyles) as (keyof typeof postPermalinkStyles)[]).default(defaultPermalinks.postStyle),
  pageStyle: z.enum(['root', 'nested']).default(defaultPermalinks.pageStyle),
  suffix: z.string().trim().regex(/^\.[a-z][a-z0-9]{0,11}$/u, '后缀格式如 .html').default(defaultPermalinks.suffix),
  archives: prefix.default(defaultPermalinks.archives),
  categories: prefix.default(defaultPermalinks.categories),
  tags: prefix.default(defaultPermalinks.tags),
  links: prefix.default(defaultPermalinks.links),
  photos: prefix.default(defaultPermalinks.photos),
  journals: prefix.default(defaultPermalinks.journals),
  legacySlugRedirect: z.boolean().default(defaultPermalinks.legacySlugRedirect),
  redirects: z.array(storedRedirectSchema).max(200, '自定义重定向规则最多 200 条').default([]),
}).superRefine((value, ctx) => {
  const seen = new Set<string>();
  for (const key of permalinkPrefixes) {
    if (reservedFiles.has(value[key] + value.suffix)) {
      ctx.addIssue({ code: 'custom', path: [key], message: '前缀与后缀组合后与系统文件冲突' });
    }
    if (seen.has(value[key])) ctx.addIssue({ code: 'custom', path: [key], message: '固定链接前缀不能重复' });
    seen.add(value[key]);
  }
  const seenFrom = new Set<string>();
  value.redirects.forEach((rule, index) => {
    const normalized = normalizeRedirectFrom(rule.from);
    if (seenFrom.has(normalized)) {
      ctx.addIssue({ code: 'custom', path: ['redirects', index, 'from'], message: `重复的重定向旧路径：${normalized}` });
    }
    seenFrom.add(normalized);
  });
});
export const permalinksSchema = storedPermalinksSchema.safeExtend({
  redirects: z.array(permalinkRedirectSchema).max(200, '自定义重定向规则最多 200 条').default([]),
});
export type Permalinks = z.infer<typeof permalinksSchema>;

export function pagePathConflict(slug: string, settings: Permalinks): boolean {
  return settings.pageStyle === 'root' && (
    permalinkPrefixes.some((key) => settings[key] === slug) ||
    reservedFiles.has(slug + settings.suffix)
  );
}
