import type { SiteConfig } from '../schema';
import { MODULE_DEFS, enabledModules } from '../modules/registry';
import type { ModuleId } from '../schema';

export interface NavItem {
  label: string;
  href: string;
}

export function enabledSet(site: SiteConfig): Set<ModuleId> {
  return enabledModules(site.modules);
}

/**
 * 导航：站点配置覆盖（去掉指向已关闭模块的条目）；未配置时由启用模块自动生成。
 */
export function navFor(site: SiteConfig): NavItem[] {
  const enabled = enabledSet(site);
  const closedPrefixes = MODULE_DEFS.filter((d) => !enabled.has(d.id)).flatMap((d) => d.routePrefixes);
  const isClosed = (href: string) => closedPrefixes.some((p) => href === p || href.startsWith(`${p}/`));
  if (site.nav.length > 0) {
    return site.nav.filter((n) => !isClosed(n.href));
  }
  const items: NavItem[] = [{ label: '首页', href: '/' }];
  for (const d of MODULE_DEFS) {
    if (enabled.has(d.id) && d.nav) items.push(d.nav);
  }
  return items;
}

export function formatDate(iso: string | null, timezone: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}
