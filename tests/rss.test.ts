import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../src/pages/rss.xml';
import { ContentRepo } from '../src/store/repo';

let dir: string;
let repo: ContentRepo;

vi.mock('../src/services/runtime', () => ({ getRuntime: async () => ({ repo }) }));

async function configure(fullText: boolean, rss = true, posts = true) {
  await writeFile(join(dir, 'site.yml'), JSON.stringify({
    title: 'Melos & RSS', slogan: '测试站点', url: 'https://blog.example.test', timezone: 'UTC', theme: 'ink',
    modules: { rss, posts, moments: true, pages: true },
    post: { rssFullText: fullText },
    permalinks: { archives: 'archives', postStyle: 'slug', suffix: '.html' },
  }));
  await repo.load();
}

const request = () => GET({} as Parameters<typeof GET>[0]);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'melos-rss-'));
  repo = new ContentRepo(dir);
  await configure(true);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('/rss.xml', () => {
  it('按发布时间输出公开文章，将全文和完整链接写入 description', async () => {
    await repo.create('post', {
      title: '较旧置顶', slug: 'pinned', body: '较旧文章', draft: false, pinned: true,
      publishedAt: '2024-01-01T00:00:00Z',
    });
    await repo.create('post', {
      title: '最新 ]]> 文章', slug: 'latest', draft: false, publishedAt: '2024-01-02T00:00:00Z',
      body: '# 全文\n\n[站内](/about) [同级](older.html) ![图](/images/test.png) [外站](https://example.net/path)',
    });
    await repo.create('post', { title: '草稿', slug: 'draft', body: '草稿', draft: true });
    await repo.create('moment', { body: '别把动态放进 RSS', draft: false });
    await repo.create('page', { title: '独立页面', slug: 'about', body: '页面', draft: false });

    const response = await request();
    const xml = await response.text();
    expect(response.headers.get('Content-Type')).toBe('application/rss+xml; charset=utf-8');
    expect(xml).toContain('<title>Melos &amp; RSS-测试站点</title>');
    expect(xml).toContain('<generator>Melos</generator>');
    expect(xml).toContain('<lastBuildDate>Tue, 02 Jan 2024 00:00:00 GMT</lastBuildDate>');
    expect(xml.match(/<item>/gu)).toHaveLength(2);
    expect(xml.indexOf('/archives/latest.html')).toBeLessThan(xml.indexOf('/archives/pinned.html'));
    expect(xml).toContain('<title><![CDATA[最新 ]]]]><![CDATA[> 文章]]></title>');
    expect(xml).toContain('<link>https://blog.example.test/archives/latest.html</link>');
    expect(xml).toContain('<description><![CDATA[<h1>全文</h1>');
    expect(xml).toContain('href="https://blog.example.test/about"');
    expect(xml).toContain('href="https://blog.example.test/archives/older.html"');
    expect(xml).toContain('src="https://blog.example.test/images/test.png"');
    expect(xml).toContain('href="https://example.net/path"');
    expect(xml).not.toMatch(/<guid|content:encoded|草稿|别把动态放进 RSS|独立页面/u);
  });

  it('支持摘要模式以及文章和 RSS 模块开关', async () => {
    await repo.create('post', {
      title: '文章', slug: 'example', body: '完整正文', description: '摘要 <测试>', draft: false,
    });
    await configure(false);
    const summary = await (await request()).text();
    expect(summary).toContain('<description><![CDATA[摘要 &lt;测试&gt;]]></description>');
    expect(summary).not.toContain('完整正文');

    await configure(true, true, false);
    expect(await (await request()).text()).not.toMatch(/<item>|<lastBuildDate>/u);

    await configure(true, false);
    expect((await request()).status).toBe(404);
  });
});
