import { presentationFor, type ViewOptions } from '../themes/presentation';
import { siteForTheme } from '../schema';
import { fieldValue, mergeThemeSettings } from '../themes/fields';
import { getTheme } from '../themes/registry';
import type { Runtime } from './runtime';

export type ThemeConfig = ReturnType<typeof siteForTheme>;
export type ThemeSite = ThemeConfig & { display: ViewOptions };

export async function themeView(rt: Runtime, preview?: App.Locals['themePreview']) {
  const current = rt.repo.site();
  const id = preview ? preview.packageId : current.themePackage;
  const candidate = await rt.themePackages.get(id).catch(() => undefined);
  const requested = preview?.layout ?? candidate?.layout ?? current.theme;
  const layout = getTheme(requested)?.id ?? 'ink';
  // 缺少对应布局时保留磁盘配置，避免把另一主题包的样式套用到 Ink。
  const pack = candidate?.layout === layout ? candidate : undefined;
  const options = mergeThemeSettings({ ...current.themeOptions[layout], ...pack?.settings }, preview?.options);
  const site = siteForTheme({ ...current, themeOptions: { ...current.themeOptions, [layout]: options } }, layout);
  const groups = getTheme(layout)?.settings ?? [];
  // Validate saved values against the installed release without rewriting missing or older themes.
  site.fields = Object.fromEntries(groups.flatMap(group =>
    group.fields?.map(field => [field.key, fieldValue(field, site.fields)]) ?? []));
  const display = presentationFor(layout)?.views?.(site) ?? {};
  return { site: { ...site, display }, pack };
}
