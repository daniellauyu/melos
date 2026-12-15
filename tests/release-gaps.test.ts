import { describe, expect, it } from 'vitest';
import { pageSeo } from '../src/services/seo';
import { siteSchema, seoMetaSchema, momentPatchSchema, postPatchSchema } from '../src/schema';
import { slotContributions } from '../src/modules/registry';
import { renderMarkdown, markdownReferences } from '../src/utils/markdown';
import { validateThemeCss } from '../src/utils/theme-css';
import type { StoredItem } from '../src/store/repo';

const site = siteSchema.parse({
  title: 'Melos', url: 'https://blog.example.com', timezone: 'UTC', theme: 'ink',
  modules: { seo: true, rss: true, comments: true },
});
const item: StoredItem = {
  kind: 'post', id: 'post_test', file: '', etag: '',
  meta: {
    id: 'post_test', title: '</script>标题', draft: false,
    publishedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', tags: ['标签'],
    seo: seoMetaSchema.parse({
      title: '标题覆盖', keywords: ['关键词'], ogImage: 'https://img.example.com/og.jpg',
      canonical: 'https://other.example.com/post',
    }),
  },
  body: '正文摘要',
};

describe('公开内容渲染', () => {
  const input = { site, pathname: '/posts/sample', title: '文章', description: '', ogImage: '',
    content: item, preview: false, noindex: false };

  it('解析单篇 SEO，安全序列化 JSON-LD', () => {
    const seo = pageSeo(input);
    expect(seo).toMatchObject({
      active: true, blocked: false, pageTitle: '标题覆盖', summary: '正文摘要', keywords: '关键词',
      canonical: 'https://other.example.com/post', image: 'https://img.example.com/og.jpg',
    });
    expect(seo.structuredData).not.toContain('</script>');
    expect(JSON.parse(seo.structuredData ?? '')).toMatchObject({
      '@type': 'BlogPosting', headline: '</script>标题',
    });
    expect(seoMetaSchema.safeParse({ canonical: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('关闭 SEO 模块时取消扩展输出，保留 noindex', () => {
    const seo = pageSeo({ ...input, site: { ...site, modules: { ...site.modules, seo: false }, allowIndexing: false } });
    expect(seo.active).toBe(false);
    expect(seo.blocked).toBe(true);
    expect(seo.canonical).toBeUndefined();
    expect(seo.structuredData).toBeUndefined();
  });

  it('文章无专属分享图时优先封面，其次正文图片，再回退到默认图和站点标志', () => {
    const firstImage = { ...item, meta: { ...item.meta, seo: undefined, description: '文章摘要' },
      body: '正文\n\n![缩略图](/media/preview.webp)' };
    const defaultOgImage = 'https://img.example.com/default.png';
    const articleSite = { ...site, seo: { ...site.seo, defaultOgImage } };
    const render = (content: StoredItem) => pageSeo({ ...input, site: articleSite, content, noindex: true });
    expect(render(firstImage)).toMatchObject({
      summary: '文章摘要', image: 'https://blog.example.com/media/preview.webp',
      shareUrl: 'https://blog.example.com/posts/sample', canonical: undefined, blocked: true,
    });
    expect(render({ ...firstImage, meta: { ...firstImage.meta, cover: 'https://img.example.com/cover.png' } }).image)
      .toBe('https://img.example.com/cover.png');
    expect(render({ ...firstImage, body: '没有图片' }).image).toBe(defaultOgImage);
    expect(pageSeo({
      ...input, site: { ...site, logo: 'https://img.example.com/logo.png' }, content: { ...firstImage, body: '没有图片' },
    }).image).toBe('https://img.example.com/logo.png');
  });

  it('模块关闭或插槽无贡献时返回空数组', () => {
    expect(slotContributions(site, 'head')).toEqual(['rss-link']);
    expect(slotContributions(site, 'post:after-content')).toEqual(['comments']);
    expect(slotContributions(site, 'footer')).toEqual([]);
    const disabled = { ...site, modules: { ...site.modules, comments: false, rss: false } };
    expect(slotContributions(disabled, 'post:after-content')).toEqual([]);
    expect(slotContributions(disabled, 'head')).toEqual([]);
  });

  it('高亮常用语言，未知语言回退并保持 HTML 转义', () => {
    expect(renderMarkdown('```ts\nconst x = "<img>";\n```')).toContain('class="shiki');
    const unknown = renderMarkdown('```madeup\n<script>\n```');
    expect(unknown).toContain('&lt;script&gt;');
    expect(unknown).not.toContain('class="shiki');
    expect(markdownReferences('[旧链接](/old)\n\n![图片](https://img.example.com/photo.jpg)')).toEqual([
      { type: 'link', url: '/old' }, { type: 'image', url: 'https://img.example.com/photo.jpg' },
    ]);
  });

  it('CSS 验证指出有问题的位置', () => {
    expect(() => validateThemeCss('body { color: red; }')).not.toThrow();
    expect(() => validateThemeCss('body {')).toThrow('第 1 行');
  });
});

it('部分更新不会填充创建默认值或清空已有正文', () => {
  expect(postPatchSchema.parse({ slug: 'new-slug' })).toEqual({ slug: 'new-slug' });
  expect(momentPatchSchema.parse({ tags: ['新标签'] })).toEqual({ tags: ['新标签'] });
});

it('所有已注册主题均显式声明亮暗 color-scheme 与 Shiki 代码块样式', async () => {
  const { readFile } = await import('node:fs/promises');
  const { THEMES } = await import('../src/themes/registry');
  for (const { id } of THEMES) {
    const css = await readFile(new URL(`../src/themes/${id}/theme.css`, import.meta.url), 'utf8');
    expect(css).toContain('color-scheme: light');
    expect(css).toContain('color-scheme: dark');
    expect(css).toContain('pre.shiki');
  }
});
