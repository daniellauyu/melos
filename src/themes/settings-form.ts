import { siteForTheme, themeOptionsSchema, type SiteConfig, type ThemeOptions } from '../schema';
import { formString } from '../services/admin';
import { validateThemeCss } from '../utils/theme-css';
import { themeEditors } from './editors';
import { parseFields } from './fields';
import type { MelosTheme } from './registry';

export function parseThemeSettings(theme: MelosTheme, tab: string, form: FormData, current: SiteConfig): ThemeOptions {
  const group = theme.settings?.find(group => group.id === tab);
  const editor = themeEditors.get(theme.id);
  let candidate: Record<string, unknown>;
  if (group?.fields) {
    candidate = { fields: parseFields(group.fields, form) };
  } else if (group && editor) {
    candidate = editor.parseSettings(tab, form, siteForTheme(current, theme.id));
  } else if (tab === 'custom') {
    const customCss = formString(form, 'customCss');
    validateThemeCss(customCss);
    candidate = {
      customCss,
      ...(!theme.settings?.some(group => group.id === 'appearance') && {
        appearance: {
          ...siteForTheme(current, theme.id).appearance,
          colorMode: formString(form, 'colorMode'),
          likeEffect: formString(form, 'likeEffect') || 'pulse',
        },
      }),
    };
  } else {
    throw new Error('该主题没有可预览或保存的设置组。');
  }
  return themeOptionsSchema.parse(candidate);
}
