import { installedThemeDirectory, validateSourceTheme, type SourceTheme } from '../schema/source-theme';
import packageInfo from '../../package.json';
import inkCss from './ink/theme.css?raw';
import minimalCss from './minimal/theme.css?raw';
import { themeIdSchema, type SiteConfig } from '../schema';

/**
 * 主题契约：元数据 + 样式表。
 * 主题通过 body 上的 theme-<id> 类与 theme.css（及按需布局槽位）呈现视觉风格，
 * 切换主题仅修改 content/site.yml，无需重启或重新构建。
 */
export interface MelosTheme {
  id: SiteConfig['theme'];
  name: string;
  description: string;
  css: string;
  version?: string;
  swatches?: string[];
  settings?: SourceTheme['settings'];
}

const sources = import.meta.glob<string>(['./*/theme.css', './*/Shell.astro'], {
  eager: true, query: '?raw', import: 'default',
});
const manifests = import.meta.glob('./*/theme.json', { eager: true, import: 'default' });
const directories = new Map<string, string>();
const installed = Object.entries(manifests).map(([path, raw]) => {
  let manifest: SourceTheme;
  try { manifest = validateSourceTheme(raw, packageInfo.version); }
  catch (error) { throw new Error(`主题清单 ${path} 无效 ${(error as Error).message}`); }
  const dir = path.slice(0, -'/theme.json'.length);
  if (![`./${manifest.id}`, `./${installedThemeDirectory(manifest.id)}`].includes(dir)) throw new Error(`主题目录与 ID 不一致 ${path}`);
  if (directories.has(manifest.id)) throw new Error(`重复的主题 ID ${manifest.id}`);
  const css = sources[`${dir}/theme.css`];
  if (typeof css !== 'string' || !sources[`${dir}/Shell.astro`]) throw new Error(`主题 ${manifest.id} 缺少样式或布局`);
  directories.set(manifest.id, dir);
  return { ...manifest, css };
});

export function themeDirectory(id: string) {
  return directories.get(id) ?? `./${id}`;
}

export const THEMES: readonly MelosTheme[] = [
  ...installed,
  { id: 'ink', swatches: ['#faf7f0', '#2b2622', '#8a4b2a'], name: 'Ink · 纸感', description: '衬线字体、暖白纸面、文学感留白', css: inkCss },
  { id: 'minimal', swatches: ['#ffffff', '#111827', '#2563eb'], name: 'Minimal · 清爽', description: '无衬线字体、冷白背景、现代简洁排版', css: minimalCss },
];

export function getTheme(id: string): MelosTheme | undefined {
  const normalized = themeIdSchema.safeParse(id).data;
  return THEMES.find((t) => t.id === normalized);
}
