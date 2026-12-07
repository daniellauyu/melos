import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteSchema } from '../src/schema';
import { ContentRepo } from '../src/store/repo';
import { StateStore } from '../src/store/state';
import { getTheme, THEMES } from '../src/themes/registry';
import { readingMinutes, renderMarkdownWithToc } from '../src/utils/markdown';

describe('Joe 2.0 主题与注册表', () => {
  it('注册表包含 joe / ink / minimal 且样式表完整', async () => {
    const ids = THEMES.map((t) => t.id);
    expect(ids).toContain('joe');
    expect(ids).toContain('ink');
    expect(ids).toContain('minimal');
    const joe = getTheme('joe');
    expect(joe).toBeDefined();
    expect(joe?.name).toContain('Joe');

    const css = await readFile(path.resolve('src/themes/joe/theme.css'), 'utf8');
    expect(css).toContain('.theme-joe');
    expect(css).toContain('data-mode');
  });

  it('站点 Schema 接受 joe 主题并自动补全分组配置默认值', () => {
    const parsed = siteSchema.parse({
      title: 'melos',
      url: 'http://localhost:3000',
      timezone: 'Asia/Shanghai',
      theme: 'joe',
      modules: { posts: true, moments: true, pages: true },
    });
    expect(parsed.theme).toBe('joe');
    expect(parsed.appearance.accentLight).toBe('#fb6c28');
    expect(parsed.home.postsPerPage).toBe(8);
    expect(parsed.aside.enable).toBe(true);
    expect(parsed.post.enableToc).toBe(true);
    expect(parsed.footer.icp).toBe('');
  });

  it('拒绝非法十六进制主题色', () => {
    expect(() =>
      siteSchema.parse({
        title: 'melos',
        url: 'http://localhost:3000',
        timezone: 'Asia/Shanghai',
        theme: 'joe',
        modules: { posts: true, moments: true, pages: true },
        appearance: { accentLight: 'red' },
      }),
    ).toThrow(/十六进制/);
  });

  it('文章置顶优先排序且单篇配置与 SEO 正确落盘', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-joe-cfg-'));
    try {
      await writeFile(
        path.join(dir, 'site.yml'),
        'title: t\nurl: http://localhost:3000\ntimezone: Asia/Shanghai\ntheme: joe\nmodules:\n  posts: true\n  moments: true\n  pages: true\n',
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
    expect(html).toContain('<h2 id="heading-1">第一节 开始</h2>');
    expect(html).toContain('<h3 id="heading-2">子标题 <code>Code</code></h3>');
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
