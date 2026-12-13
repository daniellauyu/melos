import { permalinkModules, postListPath, sectionForPath, taxonomyPath } from './permalinks';
import type { FeaturedCategoryItem } from '../schema';
import type { ThemeSite } from './theme-view';
import type { StoredItem } from '../store/repo';
import { enabledModules, moduleForPath } from '../modules/registry';

export interface ResolvedFeaturedCategory {
  name: string;
  title: string;
  href: string;
  banner: string;
  count: number;
  external: boolean;
}

/**
 * 解析首页「推荐分类 / 专题介绍」卡片数据：
 * Banner 回退链：推荐项专属 banner → 分类目录封面 cover → 该分类最新文章封面 → 空（组件使用内置渐变背景）。
 */
export function resolveFeaturedCategories(
  site: Pick<ThemeSite, 'home' | 'categories' | 'modules' | 'permalinks'>,
  publishedPosts: readonly StoredItem[],
  legacyCategories: readonly string[] = [],
): ResolvedFeaturedCategory[] {
  if (!site.modules.posts) return [];

  // 兼容旧版推荐分类字符串列表
  let rawItems: FeaturedCategoryItem[] = [];
  if (site.home.showFeaturedCategories && site.home.featuredItems.length > 0) {
    rawItems = site.home.featuredItems;
  } else if (!site.home.showFeaturedCategories && site.home.featuredItems.length === 0 && legacyCategories.length > 0) {
    rawItems = legacyCategories.map((name) => ({ name, title: '', banner: '', href: '' }));
  }
  if (!rawItems.length) return [];

  const enabled = enabledModules(site.modules);

  const categoryCoverByName = new Map<string, string>();
  for (const cat of site.categories) {
    if (cat.cover) categoryCoverByName.set(cat.name, cat.cover);
  }

  const countByCat = new Map<string, number>();
  const latestPostCoverByCat = new Map<string, string>();
  for (const post of publishedPosts) {
    for (const cat of post.meta.categories ?? []) {
      countByCat.set(cat, (countByCat.get(cat) ?? 0) + 1);
      if (!latestPostCoverByCat.has(cat) && post.meta.cover) {
        latestPostCoverByCat.set(cat, post.meta.cover);
      }
    }
  }

  const out: ResolvedFeaturedCategory[] = [];
  for (const item of rawItems) {
    const defaultHref = site.modules.taxonomy
      ? taxonomyPath(site, 'categories', item.name)
      : `${postListPath(site)}?category=${encodeURIComponent(item.name)}`;
    const href = item.href || defaultHref;
    const external = /^https?:\/\//iu.test(href);
    if (!external && href.startsWith('/')) {
      const pathname = href.split(/[?#]/u)[0] || '/';
      const section = sectionForPath(site, pathname);
      const mod = section ? permalinkModules[section]
        : pathname.replace(/\/$/u, '') === postListPath(site) ? 'posts' : moduleForPath(pathname);
      if (mod !== null && !enabled.has(mod)) continue;
    }
    const banner = item.banner || categoryCoverByName.get(item.name) || latestPostCoverByCat.get(item.name) || '';
    out.push({
      name: item.name,
      title: item.title || item.name,
      href,
      banner,
      count: countByCat.get(item.name) ?? 0,
      external,
    });
  }
  return out;
}
