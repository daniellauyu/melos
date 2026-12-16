import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentRepo } from '../src/store/repo';
import { renderLlmsTxt } from '../src/services/discovery';

describe('/llms.txt 索引生成', () => {
  it('按最新排序输出页面与最近文章，严格排除草稿、定时未来文章与 noindex 内容', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-llms-txt-'));
    try {
      mkdirSync(join(dir, 'posts'));
      mkdirSync(join(dir, 'pages'));
      writeFileSync(join(dir, 'site.yml'), [
        'title: 墨落博客',
        'url: https://example.com',
        'timezone: Asia/Shanghai',
        'slogan: 生活如诗',
        'allowIndexing: true',
        'modules:',
        '  posts: true',
        '  pages: true',
        '  rss: true',
        '  seo: true',
        'seo:',
        '  defaultDescription: 极简 Markdown 博客',
        '  llmsTxtEnabled: true',
      ].join('\n'), 'utf8');

      const repo = new ContentRepo(dir, () => Date.parse('2026-12-16T00:00:00Z'));
      await repo.load();
      await repo.create('page', { title: '关于', slug: 'about', body: '关于本站', draft: false });
      await repo.create('page', { title: '隐私草稿页', slug: 'secret-page', body: 'hidden', draft: true });
      await repo.create('page', {
        title: '隐藏页面', slug: 'noindex-page', body: 'noindex', draft: false,
        seo: { title: '', description: '', noindex: true },
      });
      await repo.create('post', {
        title: '第一篇公开文章', slug: 'first-post', description: '文章简介',
        body: '正文', draft: false, publishedAt: '2026-12-15T10:00:00+08:00',
      });
      await repo.create('post', {
        title: '草稿文章', slug: 'draft-post', body: '未发布', draft: true,
      });
      await repo.create('post', {
        title: '定时未来文章', slug: 'future-post', body: '未来', draft: false,
        publishedAt: '2099-01-01T00:00:00+08:00',
      });
      await repo.create('post', {
        title: '禁止收录文章', slug: 'noindex-post', body: '忽略', draft: false,
        publishedAt: '2026-12-15T12:00:00+08:00',
        seo: { title: '', description: '', noindex: true },
      });

      const site = repo.site();
      const out = renderLlmsTxt(repo, site, 30);
      expect(out).toContain('# 墨落博客');
      expect(out).toContain('> 极简 Markdown 博客');
      expect(out).toContain('- Site: https://example.com/');
      expect(out).toContain('- RSS: https://example.com/rss.xml');
      expect(out).toContain('- Sitemap: https://example.com/sitemap.xml');
      expect(out).toContain('## Pages');
      expect(out).toContain('[关于](https://example.com/about.html)');
      expect(out).toContain('## Recent Posts');
      expect(out).toContain('[第一篇公开文章](https://example.com/archives/first-post.html) (2026-12-15): 文章简介');
      expect(out).not.toContain('隐私草稿页');
      expect(out).not.toContain('隐藏页面');
      expect(out).not.toContain('草稿文章');
      expect(out).not.toContain('定时未来文章');
      expect(out).not.toContain('禁止收录文章');

      const blocked = renderLlmsTxt(repo, { ...site, allowIndexing: false });
      expect(blocked).toContain('# 墨落博客');
      expect(blocked).toContain('Indexing is disabled.');
      expect(blocked).not.toContain('first-post');
      expect(blocked).not.toContain('about.html');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
