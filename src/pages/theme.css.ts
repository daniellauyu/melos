import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { readThemeOverrideCss } from '../services/theme-overrides';
import { themeView } from '../services/theme-view';
import { packageCss } from '../store/theme-packages';
import { THEMES, getTheme } from '../themes/registry';

export const GET: APIRoute = async ({ url }) => {
  const rt = await getRuntime();
  const selectedPack = url.searchParams.get('pack');
  const preview = getTheme(url.searchParams.get('layout') ?? '');
  const { site, pack } = await themeView(rt, preview ? { layout: preview.id, packageId: selectedPack ?? undefined } : undefined);
  const theme = getTheme(site.theme) ?? THEMES[0]!;
  let css = readThemeOverrideCss(rt.paths.stateDir, theme.id) ?? theme.css;
  if (pack) {
    try { css += `\n${packageCss(pack)}`; } catch { /* Keep the bundled layout when installed styles are invalid. */ }
  }
  return new Response(css, { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' } });
};
