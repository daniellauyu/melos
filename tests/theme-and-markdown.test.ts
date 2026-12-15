import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { themeView } from '../src/services/theme-view';
import type { Runtime } from '../src/services/runtime';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteForTheme, siteSchema, themeOptionsSchema } from '../src/schema';
import { ContentRepo } from '../src/store/repo';
import { StateStore } from '../src/store/state';
import { getTheme, THEMES } from '../src/themes/registry';
import { readingMinutes, renderMarkdownWithToc } from '../src/utils/markdown';

it('Markdown 表格为日期保留整行，普通文字仍可换行', () => {
  const { html } = renderMarkdownWithToc([
    '| 时间点 | 事件 |',
    '| --- | --- |',
    '| 2015.01.15 | 注册域名 |',
    '| `2024-3-20` | 发布文章 |',
    '| 2026/12/11 | 更新博客 |',
    '| 2015.01.15 注册域名 | 日期和说明同列 |',
  ].join('\n'));
  expect(html).toContain('<div class="markdown-table-scroll"><table>');
  expect(html).toContain('<td class="markdown-date-cell">2015.01.15</td>');
  expect(html).toContain('<td class="markdown-date-cell"><code>2024-3-20</code></td>');
  expect(html).toContain('<td class="markdown-date-cell">2026/12/11</td>');
  expect(html).toContain('<td>2015.01.15 注册域名</td>');
});

describe('Aria 默认旗舰主题与注册表', () => {
  const installed = existsSync('src/themes/aria/Shell.astro') && existsSync('src/themes/aria/theme.css');
  it('按实际布局注册可用主题，并兼容旧版 joe 别名', () => {
    expect(THEMES.map((t) => t.id)).toEqual(installed ? ['aria', 'ink', 'minimal'] : ['ink', 'minimal']);
    const aria = getTheme('aria');
    expect(getTheme('joe')).toBe(aria);
    if (!installed) return expect(aria).toBeUndefined();
    expect(aria?.name).toContain('Aria');
    const css = readFileSync('src/themes/aria/theme.css', 'utf8');
    expect(css).toContain('.theme-aria');
    expect(css).toContain('data-mode');
  });

  it('缺少 Aria 时使用 Ink，不应用 Aria 主题包或更改原配置', async () => {
    const current = siteSchema.parse({
      title: 'melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai',
      modules: { posts: true, moments: true, pages: true }, theme: 'aria', themePackage: 'custom-aria',
    });
    const saved = structuredClone(current);
    const candidate = { layout: 'aria', settings: { customCss: '.aria{}' } };
    const rt = { repo: { site: () => current }, themePackages: { get: async () => candidate } } as unknown as Runtime;
    const { site, pack } = await themeView(rt);
    expect(site.theme).toBe(installed ? 'aria' : 'ink');
    expect(pack).toEqual(installed ? candidate : undefined);
    expect(site.customCss).toBe(installed ? '.aria{}' : '');
    expect(current).toEqual(saved);
  });

  it('展示选项按当前布局和预览计算，旧配置不会串到内置主题或写回磁盘', async () => {
    const current = siteSchema.parse({
      title: 'test', url: 'https://example.org', timezone: 'UTC', theme: 'ink',
      modules: { posts: true, moments: true, pages: true },
      themeOptions: { joe: { joe: { archiveTitle: '旧站', archivePeriod: 'year' } } },
    });
    const before = structuredClone(current);
    const rt = { repo: { site: () => current }, themePackages: { get: async () => undefined } } as unknown as Runtime;
    const preview = await themeView(rt, { layout: 'aria' });
    expect(preview.site.display.titles?.archives).toBe(installed ? '旧站' : undefined);
    expect(preview.site.display.archivePeriod).toBe(installed ? 'year' : undefined);
    expect((await themeView(rt)).site.display).toEqual({});
    expect(current).toEqual(before);
  });

  it('站点 Schema 默认使用 aria 主题，并自动兼容迁移旧版 joe 配置', () => {
    const defaultParsed = siteSchema.parse({
      title: 'melos',
      url: 'http://localhost:3000',
      timezone: 'Asia/Shanghai',
      modules: { posts: true, moments: true, pages: true },
    });
    expect(defaultParsed.theme).toBe('aria');
    expect(defaultParsed.appearance.accentLight).toBe('#fb6c28');
    expect(defaultParsed.home.postsPerPage).toBe(8);
    expect(defaultParsed.home.postsPagination).toBe('load-more');
    expect(defaultParsed.aside.enable).toBe(true);
    expect(defaultParsed.post.enableToc).toBe(true);
    expect(defaultParsed.footer.icp).toBe('');

    const legacy = siteSchema.parse({
      title: 'melos',
      url: 'http://localhost:3000',
      timezone: 'Asia/Shanghai',
      theme: 'joe',
      themeOptions: {
        joe: {
          joe: { carousel: true, carouselCount: 5 },
          notice: '旧配置公告',
        },
      },
      modules: { posts: true, moments: true, pages: true },
    });
    expect(legacy.theme).toBe('aria');
    expect(legacy.themeOptions.aria?.aria?.carousel).toBe(true);
    expect(legacy.themeOptions.aria?.aria?.carouselCount).toBe(5);
    expect(legacy.themeOptions.aria?.notice).toBe('旧配置公告');
  });

  it('拒绝非法十六进制主题色', () => {
    expect(() =>
      siteSchema.parse({
        title: 'melos',
        url: 'http://localhost:3000',
        timezone: 'Asia/Shanghai',
        theme: 'aria',
        modules: { posts: true, moments: true, pages: true },
        appearance: { accentLight: 'red' },
      }),
    ).toThrow(/十六进制/);
  });

  it('允许为 Aria 单独配置页脚导航并校验链接地址', () => {
    const link = { group: '浏览', label: '分类目录', href: '/categories' };
    const site = siteSchema.parse({
      title: 'Melos', url: 'https://example.com', timezone: 'Asia/Shanghai', modules: {},
      footer: { text: '页脚文案' },
      themeOptions: { aria: { footer: { directory: { enabled: true, showHomeFriends: false, links: [link] } } } },
    });
    expect(siteForTheme(site, 'aria').footer).toMatchObject({
      text: '页脚文案', directory: { enabled: true, showHomeFriends: false, autoScrollFriends: true, homeFriendPreviewCount: 16, links: [link] },
    });
    expect(siteForTheme(site, 'ink').footer.directory.enabled).toBe(false);
    expect(themeOptionsSchema.safeParse({
      footer: { directory: { links: [{ ...link, href: 'javascript:alert(1)' }] } },
    }).success).toBe(false);
  });

  it('保存新增社交渠道并限制页脚友链预览数量', () => {
    const social = {
      x: 'https://x.com/example', dribbble: 'https://dribbble.com/example',
      neteaseMusic: 'https://music.163.com/#/user/home?id=42', tiktok: 'https://www.tiktok.com/@example',
      xiaohongshu: 'https://www.xiaohongshu.com/user/profile/example',
    };
    expect(themeOptionsSchema.parse({ social, footer: { directory: { homeFriendPreviewCount: 0 } } })).toMatchObject({
      social, footer: { directory: { homeFriendPreviewCount: 0 } },
    });
    expect(themeOptionsSchema.parse({ footer: { directory: { friendPreviewCount: 4 } } }).footer?.directory).not.toHaveProperty('friendPreviewCount');
    expect(themeOptionsSchema.parse({ footer: { directory: { autoScrollFriends: false, homeFriendPreviewCount: 32 } } }).footer?.directory)
      .toMatchObject({ autoScrollFriends: false, homeFriendPreviewCount: 32 });
    expect(themeOptionsSchema.safeParse({ footer: { directory: { homeFriendPreviewCount: 49 } } }).success).toBe(false);
  });

  it('文章置顶优先排序且单篇配置与 SEO 正确落盘', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-aria-cfg-'));
    try {
      await writeFile(
        path.join(dir, 'site.yml'),
        'title: t\nurl: http://localhost:3000\ntimezone: Asia/Shanghai\ntheme: aria\nmodules:\n  posts: true\n  moments: true\n  pages: true\n',
        'utf8',
      );
      let tick = Date.parse('2026-12-06T08:00:00+08:00');
      const repo = new ContentRepo(dir, () => (tick += 1000));
      await repo.load();

      const olderPinned = await repo.create('post', {
        title: '置顶文章',
        slug: 'pinned-post',
        body: '## 章节\n\n正文',
        draft: false,
        pinned: true,
        toc: 'hide',
        copyright: 'show',
        seo: { title: '自定义标题', description: '自定义描述', noindex: true },
      });
      await repo.create('post', {
        title: '更新但未置顶',
        slug: 'newer-normal',
        body: '正文',
        draft: false,
      });

      const list = repo.published('post');
      expect(list[0]?.id).toBe(olderPinned.id);
      expect(list[0]?.meta.toc).toBe('hide');
      expect(list[0]?.meta.copyright).toBe('show');
      expect(list[0]?.meta.seo).toEqual({ title: '自定义标题', description: '自定义描述', noindex: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Markdown 目录提取与阅读时长', () => {
  it('提取 h2-h4 目录并注入锚点，同时拦截原始 HTML XSS', () => {
    const md = [
      '## 第一节 开始',
      '',
      '正文内容 <script>alert(1)</script>',
      '',
      '### 子标题 `Code`',
      '',
      '#### 细节说明',
    ].join('\n');
    const { html, toc } = renderMarkdownWithToc(md);
    expect(toc).toEqual([
      { id: 'heading-1', level: 2, text: '第一节 开始' },
      { id: 'heading-2', level: 3, text: '子标题 Code' },
      { id: 'heading-3', level: 4, text: '细节说明' },
    ]);
    expect(html).toContain('<h2 id="heading-1">第一节 开始<a class="heading-anchor" href="#heading-1"');
    expect(html).toContain('<h3 id="heading-2">子标题 <code>Code</code><a class="heading-anchor" href="#heading-2"');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('中英文阅读时间估算至少为 1 分钟', () => {
    expect(readingMinutes('短文')).toBe(1);
    expect(readingMinutes('字'.repeat(1050))).toBe(3);
  });
});

describe('Halo 风格敏感凭证与扩展配置隔离', () => {
  it('SMTP 密码与图床 Token 存于 STATE_DIR 且公开读取不回传明文', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-secrets-'));
    try {
      const store = new StateStore(dir);
      await store.load();
      await store.saveSmtp({
        enabled: true,
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        username: 'bot@example.com',
        fromName: 'Melos',
        password: 'super-secret-smtp-pass',
      });
      await store.saveMedia({
        provider: 'easyimage',
        endpoint: 'https://img.example.com/api/index.php',
        token: 'easyimage-secret-token',
      });

      const smtpPub = store.getSmtpPublic();
      expect(smtpPub.hasPassword).toBe(true);
      expect('password' in smtpPub).toBe(false);

      const mediaPub = store.getMediaPublic();
      expect(mediaPub.hasToken).toBe(true);
      expect('token' in mediaPub).toBe(false);

      await store.saveImgurClientId('FixtureClientId');
      const reloaded = new StateStore(dir);
      await reloaded.load();
      expect(reloaded.getImgurClientId()).toBe('FixtureClientId');
      expect(reloaded.getMediaConnection().token).toBe('easyimage-secret-token');
      await reloaded.saveImgurClientId('');
      expect(reloaded.getMediaConnection().token).toBe('easyimage-secret-token');

      // 留空更新时保留既有密钥；勾选清除时清空密钥
      await store.saveSmtp({ ...smtpPub, password: '' });
      expect(store.getSmtpPublic().hasPassword).toBe(true);
      await store.saveSmtp({ ...smtpPub, clearPassword: true });
      expect(store.getSmtpPublic().hasPassword).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

it('旧文章 HTML 图片通过 Markdown 图片渲染，其他 HTML 和属性继续隔离', () => {
  const { html } = renderMarkdownWithToc([
    '<img src="https://example.com/old.webp?x=1&amp;y=2" style="zoom:50%; position:fixed" alt="以前的封面" onerror="bad()">',
    '<img src="javascript:bad()">',
    '<svg onload="bad()"></svg>',
    '',
    '    <img src="https://example.com/code.webp">',
  ].join('\n'));
  expect(html).toMatch(/<img src="https:\/\/example\.com\/old\.webp\?x=1&amp;y=2" alt="以前的封面" style="zoom:50%"/u);
  expect(html).not.toMatch(/<img[^>]*(?:onerror|position|javascript:|code\.webp)|<svg/u);
});

it('支持中文字符与标点紧邻的 **加粗** 与 *斜体* 渲染，且不影响代码块与下划线', () => {
  const { html } = renderMarkdownWithToc([
    '整理了一套**「先测代理速度 → 严格校验完整性 → 慢时直接切换离线包」**的实战方案。',
    '',
    '这是**（重要）**提示，也是**“核心”**说明和*「斜体」*示例。',
    '',
    '行内代码 `**「不解析」**` 与 `foo_bar_baz` 保持原样。',
  ].join('\n'));
  expect(html).toContain('<strong>「先测代理速度 → 严格校验完整性 → 慢时直接切换离线包」</strong>');
  expect(html).toContain('<strong>（重要）</strong>');
  expect(html).toContain('<strong>“核心”</strong>');
  expect(html).toContain('<em>「斜体」</em>');
  expect(html).toContain('<code>**「不解析」**</code>');
  expect(html).toContain('<code>foo_bar_baz</code>');
});
