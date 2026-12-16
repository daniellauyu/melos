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

export const permalinksSchema = z.object({
  postStyle: z.enum(Object.keys(postPermalinkStyles) as (keyof typeof postPermalinkStyles)[]).default(defaultPermalinks.postStyle),
  pageStyle: z.enum(['root', 'nested']).default(defaultPermalinks.pageStyle),
  suffix: z.string().trim().regex(/^\.[a-z][a-z0-9]{0,11}$/u, '后缀格式如 .html').default(defaultPermalinks.suffix),
  archives: prefix.default(defaultPermalinks.archives),
  categories: prefix.default(defaultPermalinks.categories),
  tags: prefix.default(defaultPermalinks.tags),
  links: prefix.default(defaultPermalinks.links),
  photos: prefix.default(defaultPermalinks.photos),
  journals: prefix.default(defaultPermalinks.journals),
}).superRefine((value, ctx) => {
  const seen = new Set<string>();
  for (const key of permalinkPrefixes) {
    if (reservedFiles.has(value[key] + value.suffix)) {
      ctx.addIssue({ code: 'custom', path: [key], message: '前缀与后缀组合后与系统文件冲突' });
    }
    if (seen.has(value[key])) ctx.addIssue({ code: 'custom', path: [key], message: '固定链接前缀不能重复' });
    seen.add(value[key]);
  }
});
export type Permalinks = z.infer<typeof permalinksSchema>;

export function pagePathConflict(slug: string, settings: Permalinks): boolean {
  return settings.pageStyle === 'root' && (
    permalinkPrefixes.some((key) => settings[key] === slug) ||
    reservedFiles.has(slug + settings.suffix)
  );
}
