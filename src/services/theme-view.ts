import { siteForTheme } from '../schema';
import type { Runtime } from './runtime';

export type ThemeSite = ReturnType<typeof siteForTheme>;

export async function themeView(rt: Runtime, preview?: App.Locals['themePreview']) {
  const current = rt.repo.site();
  const id = preview ? preview.packageId : current.themePackage;
  const pack = await rt.themePackages.get(id).catch(() => undefined);
  const layout = preview?.layout ?? pack?.layout ?? current.theme;
  const options = { ...current.themeOptions[layout], ...pack?.settings };
  if (preview?.css !== undefined) options.customCss = preview.css;
  const site = siteForTheme({ ...current, themeOptions: { ...current.themeOptions, [layout]: options } }, layout);
  return { site, pack };
}
