import inkCss from './ink/theme.css?raw';
import minimalCss from './minimal/theme.css?raw';

/**
 * 主题契约（M0）：元数据 + 样式表。页面结构由 Astro 布局统一渲染，
 * 主题通过 body 上的 theme-<id> 类与 theme.css 改变视觉表现。
 */
export interface MelosTheme {
  id: 'ink' | 'minimal';
  name: string;
  description: string;
  css: string;
}

export const THEMES: readonly MelosTheme[] = [
  { id: 'ink', name: 'Ink 纸感', description: '衬线字体、暖白纸面、文学感留白', css: inkCss },
  { id: 'minimal', name: 'Minimal 清爽', description: '无衬线字体、冷白背景、现代简洁排版', css: minimalCss },
];

export function getTheme(id: string): MelosTheme | undefined {
  return THEMES.find((t) => t.id === id);
}
