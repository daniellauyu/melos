import ariaCss from './aria/theme.css?raw';
import inkCss from './ink/theme.css?raw';
import minimalCss from './minimal/theme.css?raw';
import { themeIdSchema } from '../schema';

/**
 * 主题契约：元数据 + 样式表。
 * 主题通过 body 上的 theme-<id> 类与 theme.css（及按需布局槽位）呈现视觉风格，
 * 切换主题仅修改 content/site.yml，无需重启或重新构建。
 */
export interface MelosTheme {
  id: 'aria' | 'ink' | 'minimal';
  name: string;
  description: string;
  css: string;
}

export const THEMES: readonly MelosTheme[] = [
  { id: 'aria', name: 'Aria · 咏叹', description: 'Melos 默认旗舰主题：双栏杂志、推荐专题、多维文章流、双热力图与亮暗双色', css: ariaCss },
  { id: 'ink', name: 'Ink · 纸感', description: '衬线字体、暖白纸面、文学感留白', css: inkCss },
  { id: 'minimal', name: 'Minimal · 清爽', description: '无衬线字体、冷白背景、现代简洁排版', css: minimalCss },
];

export function getTheme(id: string): MelosTheme | undefined {
  const normalized = themeIdSchema.safeParse(id).data;
  return THEMES.find((t) => t.id === normalized);
}
