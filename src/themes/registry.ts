import inkCss from './ink/theme.css?raw';
import minimalCss from './minimal/theme.css?raw';
import joeCss from './joe/theme.css?raw';

/**
 * 主题契约：元数据 + 样式表。
 * 主题通过 body 上的 theme-<id> 类与 theme.css（及按需布局槽位）呈现视觉风格，
 * 切换主题仅修改 content/site.yml，无需重启或重新构建。
 */
export interface MelosTheme {
  id: 'ink' | 'minimal' | 'joe';
  name: string;
  description: string;
  css: string;
}

export const THEMES: readonly MelosTheme[] = [
  { id: 'joe', name: 'Joe 2.0 卡片', description: '网格纸底、双栏卡片、亮暗切换、文章目录与暖橙强调', css: joeCss },
  { id: 'ink', name: 'Ink 纸感', description: '衬线字体、暖白纸面、文学感留白', css: inkCss },
  { id: 'minimal', name: 'Minimal 清爽', description: '无衬线字体、冷白背景、现代简洁排版', css: minimalCss },
];

export function getTheme(id: string): MelosTheme | undefined {
  return THEMES.find((t) => t.id === id);
}
