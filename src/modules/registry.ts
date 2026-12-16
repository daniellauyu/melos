import { MODULE_IDS, type ModuleId, type SiteConfig } from '../schema';

export type ThemeSlot = 'head' | 'header:actions' | 'home:sections' | 'post:before-content'
  | 'post:after-content' | 'footer' | 'body:end';

export type SlotContribution = 'rss-link' | 'comments';

export interface ModuleDef {
  id: ModuleId;
  label: string;
  deps: ModuleId[];
  /** 该模块独占的静态路由前缀，例如 /posts。 */
  routePrefixes: string[];
  /** 导航入口；为空表示不在默认导航中出现。 */
  nav?: { label: string; href: string };
  slots?: Partial<Record<ThemeSlot, readonly SlotContribution[]>>;
}

/** 已实现的模块。 */
export const MODULE_DEFS: ModuleDef[] = [
  { id: 'posts', label: '文章', deps: [], routePrefixes: ['/posts'], nav: { label: '文章', href: '/posts/' } },
  { id: 'moments', label: '动态', deps: [], routePrefixes: ['/moments'], nav: { label: '动态', href: '/moments/' } },
  // pages 使用 /[slug] 动态路由，不占用静态前缀。
  { id: 'pages', label: '页面', deps: [], routePrefixes: [] },
  { id: 'comments', label: '评论', deps: [], routePrefixes: ['/comments/guestbook', '/comments/submit', '/comments/editor'], nav: { label: '留言', href: '/comments/guestbook' }, slots: { 'post:after-content': ['comments'] } },
  { id: 'archives', label: '归档', deps: [], routePrefixes: ['/browse/archives'], nav: { label: '归档', href: '/browse/archives' } },
  { id: 'taxonomy', label: '分类和标签', deps: [], routePrefixes: ['/browse/categories', '/browse/tags'], nav: { label: '分类', href: '/browse/categories' } },
  { id: 'search', label: '站内搜索', deps: [], routePrefixes: ['/search', '/browse/search'], nav: { label: '搜索', href: '/search' } },
  { id: 'rss', label: 'RSS', deps: [], routePrefixes: ['/rss.xml'], slots: { head: ['rss-link'] } },
  { id: 'seo', label: '站点地图', deps: [], routePrefixes: ['/sitemap.xml', '/llms.txt'] },
  { id: 'links', label: '友情链接', deps: [], routePrefixes: ['/browse/links', '/links'], nav: { label: '友链', href: '/browse/links' } },
  { id: 'photos', label: '相册', deps: [], routePrefixes: ['/browse/photos'], nav: { label: '相册', href: '/browse/photos' } },
  { id: 'analytics', label: '访问统计', deps: [], routePrefixes: [] },
];

/** 静态站点路径：不受任何内容模块开关控制。 */
export const CORE_PATHS = ['/404', '/admin', '/api', '/healthz', '/theme.css', '/theme-assets', '/melos-source-themes', '/branding', '/logo', '/robots.txt', '/install.sh', '/install.ps1', '/cli'];

/**
 * 校验模块注册表：重复 ID、依赖缺失、循环依赖、路由冲突。
 * 启动时调用，失败直接抛错，不静默降级。
 */
export function validateModuleDefs(defs: ModuleDef[] = MODULE_DEFS): void {
  const ids = new Set<string>();
  for (const d of defs) {
    if (ids.has(d.id)) throw new Error(`模块 ID 重复: ${d.id}`);
    ids.add(d.id);
    if (!(MODULE_IDS as readonly string[]).includes(d.id)) throw new Error(`未知模块: ${d.id}`);
  }
  for (const d of defs) {
    for (const dep of d.deps) {
      if (!ids.has(dep)) throw new Error(`模块 ${d.id} 依赖缺失: ${dep}`);
    }
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, stack: string[]): void => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') throw new Error(`模块循环依赖: ${[...stack, id].join(' -> ')}`);
    state.set(id, 'visiting');
    const def = defs.find((d) => d.id === id);
    for (const dep of def?.deps ?? []) visit(dep, [...stack, id]);
    state.set(id, 'done');
  };
  for (const d of defs) visit(d.id, []);

  const prefixOwner = new Map<string, string>();
  for (const d of defs) {
    for (const p of d.routePrefixes) {
      if (CORE_PATHS.includes(p)) throw new Error(`模块 ${d.id} 路由与核心路径冲突: ${p}`);
      const owner = prefixOwner.get(p);
      if (owner) throw new Error(`路由冲突: ${p} 同时属于 ${owner} 与 ${d.id}`);
      prefixOwner.set(p, d.id);
    }
  }
}

/** 根据站点开关计算启用集合；启用模块的依赖必须同样启用，否则报错。 */
export function enabledModules(
  flags: Partial<Record<ModuleId, boolean>>,
  defs: ModuleDef[] = MODULE_DEFS,
): Set<ModuleId> {
  const enabled = new Set<ModuleId>();
  for (const d of defs) {
    if (!flags[d.id]) continue;
    for (const dep of d.deps) {
      if (!flags[dep]) throw new Error(`模块 ${d.id} 已启用，但依赖 ${dep} 未启用`);
    }
    enabled.add(d.id);
  }
  return enabled;
}

/** 判断路径是否由某个已关闭模块负责。返回 null 表示与模块无关（核心路径或未知路径）。 */
export function commentsEnabled(site: Pick<SiteConfig, 'modules' | 'comment'>): boolean {
  return site.modules.comments ?? site.comment.enabled;
}

export function moduleFlags(site: SiteConfig): Partial<Record<ModuleId, boolean>> {
  return { ...site.modules, comments: commentsEnabled(site) };
}

export function slotContributions(site: SiteConfig, slot: ThemeSlot): SlotContribution[] {
  const flags = moduleFlags(site);
  return MODULE_DEFS.flatMap((module) => flags[module.id] ? module.slots?.[slot] ?? [] : []);
}

export function moduleForPath(pathname: string, defs: ModuleDef[] = MODULE_DEFS): ModuleId | 'pages' | null {
  if (CORE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  for (const d of defs) {
    for (const p of d.routePrefixes) {
      if (pathname === p || pathname.startsWith(`${p}/`)) return d.id;
    }
  }
  const single = /^\/[^/]+\/?$/.test(pathname);
  if (single) return 'pages';
  return null;
}
