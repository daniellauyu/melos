import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sourceThemeSchema, validateSourceTheme } from '../src/schema/source-theme';
import { siteForTheme, siteSchema } from '../src/schema';
import { ariaExtrasSchema, migrateLegacyThemeKey } from '../src/schema/theme-compat';
import { fieldValue, parseFields } from '../src/themes/fields';
import { isThemeAsset, offlineMarkup, staticFilename } from '../src/services/static-export';

const field = { key: 'size', label: '字号', min: 14, max: 20, step: 0.5, default: 16 };
const group = { id: 'reading', label: '排版', fields: [field] };
const theme = {
  id: 'aria', engine: 'melos', name: 'Demo', version: '1.0.0', description: 'Demo', themeApiVersion: 1,
  swatches: ['#abcdef','#111111','#dddddd'], entry: 'src/Shell.astro', style: 'src/theme.css',
  assets: ['aria-brand', 'aria-theme.js', 'aria-theme-init.js'], settings: [group],
};

it('源码清单拒绝未知字段、冲突 ID、不兼容版本和非法资源', () => {
  expect(sourceThemeSchema.safeParse(theme).success).toBe(true);
  for (const patch of [
    { unknown: true }, { id: 'ink' }, { themeApiVersion: 2 }, { entry: '../Shell.astro' },
    { settings: [group, group] }, { settings: [{ ...group, fields: [field, field] }] },
    { settings: [{ ...group, id: 'custom' }] }, { assets: ['../escape.js'] },
    { settings: [{ ...group, fields: [{ ...field, default: 16.25 }] }] },
  ]) expect(sourceThemeSchema.safeParse({ ...theme, ...patch }).success).toBe(false);
});

it('数字字段遵守默认值、边界和步长，只读取已声明字段', () => {
  const form = new FormData();
  form.set('unrelated', '1');
  expect(fieldValue(field, { size: 22 })).toBe(16);
  expect(fieldValue(field, { size: 15.5 })).toBe(15.5);
  for (const value of ['', 'abc', '22', '14.25']) {
    form.set('size', value);
    expect(() => parseFields([field], form)).toThrow();
  }
  form.set('size', '16.5');
  expect(parseFields([field], form)).toEqual({ size: 16.5 });
});

it('声明版本范围并保留未知主题的配置和样式历史', () => {
  const id = 'lake-view';
  const source = { ...theme, id, assets: [], melosVersion: { min: '0.1.18', maxExclusive: '0.3.0' } };
  expect(validateSourceTheme(source, '0.2.0').id).toBe(id);
  expect(() => validateSourceTheme(source, '0.1.17')).toThrow('当前为 0.1.17');
  expect(() => validateSourceTheme(source, '0.3.0')).toThrow('当前为 0.3.0');
  const site = siteSchema.parse({
    title: 'Demo', url: 'https://example.org', timezone: 'Asia/Shanghai', modules: {}, theme: id,
    themeOptions: { [id]: { fields: { size: 18 } }, joe: { fields: { fontSize: 16 } } },
    themeCssHistory: { [id]: 'body {}' },
  });
  expect(site.theme).toBe(id);
  expect(siteForTheme(site, id).fields).toEqual({ size: 18 });
  expect(site.themeOptions.aria?.fields).toEqual({ fontSize: 16 });
  expect(site.themeCssHistory[id]).toBe('body {}');
});

it('快照区分排序和翻页，保留静态导航并移除在线交互', () => {
  expect(staticFilename('/?sort=updated&page=3', '.htm')).toBe('index~sort-updated~page-3.html');
  expect(staticFilename('/journal.htm?p=2', '.htm')).toBe('journal~page-2.htm');
  expect(offlineMarkup('<button data-search-open>查找</button><a href="/">首页</a><script src="/quick-search.js"></script>'))
    .toBe('<a href="/">首页</a>');
});

it('静态导出只接收清单声明的脚本及品牌目录下的 SVG', () => {
  const assets = new Set(theme.assets);
  expect(isThemeAsset(assets, '/aria-theme.js')).toBe(true);
  expect(isThemeAsset(assets, '/aria-brand/logo.svg')).toBe(true);
  for (const path of ['/other.js', '/aria-brand', '/aria-brand/../logo.svg', '/aria-brand/x.js', '/aria-theme.js/x.svg']) {
    expect(isThemeAsset(assets, path)).toBe(false);
  }
});

it('核心源码不包含专属 --aria-* CSS 变量引用', () => {
  const srcRoot = join(process.cwd(), 'src');
  const ariaDir = join(srcRoot, 'themes', 'aria');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full === ariaDir) continue;
        walk(full);
      } else if (/\.(astro|ts|js|css)$/u.test(entry.name)) {
        if (readFileSync(full, 'utf8').includes('--aria-')) offenders.push(full);
      }
    }
  };
  walk(srcRoot);
  expect(offenders).toEqual([]);
});

it('新旧 Aria 配置往返兼容并保留第三方主题扩展字段', () => {
  const migrated = migrateLegacyThemeKey({ joe: { fields: { fontSize: 17 } }, 'third-party': { fields: { cols: 3 } } });
  expect(migrated).toEqual({ aria: { fields: { fontSize: 17 } }, 'third-party': { fields: { cols: 3 } } });
  const extras = ariaExtrasSchema.parse({
    carousel: true,
    carouselSource: 'manual',
    carouselCount: 3,
    carouselItems: [{ title: '精选', href: '/posts/demo', image: 'https://example.org/a.webp' }],
    featuredCategories: ['技术'],
  });
  expect(extras.carouselItems).toHaveLength(1);
  const first = siteSchema.parse({
    title: 'Demo',
    url: 'https://example.org',
    timezone: 'Asia/Shanghai',
    modules: {},
    theme: 'joe',
    themeOptions: {
      joe: { fields: { fontSize: 17 }, extras },
      'custom-theme': { fields: { density: 2, accent: 1 } },
    },
  });
  expect(first.theme).toBe('aria');
  const second = siteSchema.parse(JSON.parse(JSON.stringify(first)));
  expect(second.theme).toBe('aria');
  expect(second.themeOptions.aria?.fields).toEqual({ fontSize: 17 });
  expect(second.themeOptions['custom-theme']?.fields).toEqual({ density: 2, accent: 1 });
});
