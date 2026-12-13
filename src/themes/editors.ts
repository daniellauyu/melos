import type { SiteConfig } from '../schema';
import type { SettingsProps } from './admin-api';
import { themeDirectory, THEMES } from './registry';

interface ThemeEditor {
  Settings: (props: SettingsProps) => unknown;
  parseSettings: (tab: string, form: FormData, site: SettingsProps['site']) => Record<string, unknown>;
}

const panels = import.meta.glob<ThemeEditor['Settings']>('./*/Settings.astro', { eager: true, import: 'default' });
const parsers = import.meta.glob<ThemeEditor['parseSettings']>('./*/settings.ts', { eager: true, import: 'parseSettings' });

export const themeEditors = new Map<SiteConfig['theme'], ThemeEditor>();
for (const theme of THEMES) {
  if (!theme.settings?.some(group => !group.fields)) continue;
  const dir = themeDirectory(theme.id);
  const Settings = panels[`${dir}/Settings.astro`];
  const parseSettings = parsers[`${dir}/settings.ts`];
  if (!Settings || !parseSettings) throw new Error(`主题 ${theme.id} 缺少设置面板或解析器`);
  themeEditors.set(theme.id, { Settings, parseSettings });
}
