import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OnlinePresence, shouldTrackPresence } from '../src/services/presence';
import { relatedPosts } from '../src/services/related';
import { deleteTagAcrossContent, listTagsWithCounts, renameTagAcrossContent } from '../src/services/tags';
import { Operations } from '../src/store/operations';
import { ContentRepo, isPubliclyVisible, isScheduled } from '../src/store/repo';
import { renderMarkdown, renderMarkdownWithToc, renderMomentMarkdown, wordCount } from '../src/utils/markdown';

describe('博客增强功能（定时发布、标签管理、相关文章、字数/锚点/代码语言、本地点赞）', () => {
  it('旧配置采用文章显示默认值，新封面覆盖和版权设置可跨重启保存', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-article-display-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      expect(repo.site().post).toMatchObject({ showBanner: false, showCopyrightNotice: true, showCopyright: true });
      const post = await repo.create('post', { title: '文章', slug: 'article', body: '正文', draft: false });
      expect(post.meta.banner).toBe('auto');
      await repo.update('post', post.id, { banner: 'show' });
      await repo.updateSite({
        post: { ...repo.site().post, showBanner: true, showCopyrightNotice: false, copyrightNoticeText: '请注明出处' },
      });
      const reloaded = new ContentRepo(dir);
      await reloaded.load();
      expect(reloaded.get('post', post.id)?.meta.banner).toBe('show');
      expect(reloaded.site().post).toMatchObject({
        showBanner: true, showCopyrightNotice: false, copyrightNoticeText: '请注明出处',
      });
      await expect(reloaded.update('post', post.id, { banner: 'hide' })).resolves.toMatchObject({ meta: { banner: 'hide' } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('定时发布在到达设定时间前对 published() 严格隐藏，到点自动公开', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-sched-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n');
      let clock = Date.parse('2026-12-08T10:00:00Z');
      const repo = new ContentRepo(dir, () => clock);
      await repo.load();

      const future = await repo.create('post', {
        title: '未来文章',
        slug: 'future-post',
        body: 'scheduled body',
        draft: false,
        publishedAt: '2026-12-09T10:00:00Z',
      });

      expect(isScheduled(future, clock)).toBe(true);
      expect(isPubliclyVisible(future, clock)).toBe(false);
      expect(repo.published('post')).toHaveLength(0);
      expect(repo.all('post')).toHaveLength(1);

      // 时间推进到发布时间之后自动对外可见
      clock = Date.parse('2026-12-09T10:00:01Z');
      expect(isScheduled(future, clock)).toBe(false);
      expect(isPubliclyVisible(future, clock)).toBe(true);
      expect(repo.published('post').map((p) => p.id)).toEqual([future.id]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('标签管理支持统计、重命名合并去重与批量移除', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-tags-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      await repo.create('post', { title: 'A', slug: 'a', body: 'a', draft: false, tags: ['git', 'Git', 'Docker'] });
      await repo.create('moment', { body: 'm', draft: false, tags: ['git'] });

      const summary = listTagsWithCounts(repo.all('post'), repo.all('moment'));
      expect(summary[0]).toEqual({ name: 'git', posts: 1, moments: 1, total: 2 });

      // 将 git 合并到 Git 并去重
      const merged = await renameTagAcrossContent(repo, 'git', 'Git');
      expect(merged).toBe(2);
      expect(repo.all('post')[0]!.meta.tags).toEqual(['Git', 'Docker']);
      expect(repo.all('moment')[0]!.meta.tags).toEqual(['Git']);

      // 批量移除 Docker
      const deleted = await deleteTagAcrossContent(repo, 'Docker');
      expect(deleted).toBe(1);
      expect(repo.all('post')[0]!.meta.tags).toEqual(['Git']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('相关文章按共同标签与分类排序并排除自身', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-related-'));
    try {
      await writeFile(join(dir, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n');
      const repo = new ContentRepo(dir);
      await repo.load();
      const target = await repo.create('post', { title: 'Target', slug: 't', body: 'x', draft: false, categories: ['笔记'], tags: ['Astro', 'TS'] });
      const best = await repo.create('post', { title: 'Best', slug: 'b', body: 'x', draft: false, categories: ['笔记'], tags: ['Astro', 'TS'] });
      const mid = await repo.create('post', { title: 'Mid', slug: 'm', body: 'x', draft: false, categories: ['分享'], tags: ['Astro'] });
      const low = await repo.create('post', { title: 'Low', slug: 'l', body: 'x', draft: false, categories: ['笔记'], tags: ['Go'] });
      await repo.create('post', { title: 'Unrelated', slug: 'u', body: 'x', draft: false, categories: ['随笔'], tags: ['摄影'] });

      const rel = relatedPosts(target, repo.published('post'), 4);
      expect(rel.map((p) => p.id)).toEqual([best.id, mid.id, low.id]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('统计字数、注入章节锚点与代码块语言角标，并保持 XSS 防护', () => {
    expect(wordCount('你好世界 Hello world 2026')).toBe(7);
    const { html, toc } = renderMarkdownWithToc('## 第一节\n\n```python\nprint("hi")\n```\n\n<script>alert(1)</script>');
    expect(toc).toHaveLength(1);
    expect(html).toContain('data-copy-anchor="#heading-1"');
    expect(html).toContain('data-lang="python"');
    expect(html).not.toContain('<script>alert(1)</script>');

    const fallbackFence = renderMarkdown('```dockerfile\nFROM alpine\n```');
    expect(fallbackFence).toContain('data-lang="dockerfile"');
  });

  it('动态按正文顺序集中展示全部图片，正文保留文字和链接', () => {
    const source = [
      '正文 [![图 1](https://example.com/1.png)](https://example.com/photo) [文字链接](https://example.com/text)',
      ...Array.from({ length: 9 }, (_, index) => `![图 ${index + 2}](https://example.com/${index + 2}.png)`),
    ].join('\n\n');
    const { html, images } = renderMomentMarkdown(source);
    expect(images.map(({ alt }) => alt)).toEqual(Array.from({ length: 10 }, (_, index) => `图 ${index + 1}`));
    expect(images[0]?.src).toBe('https://example.com/1.png');
    expect(html).toContain('正文');
    expect(html).toContain('href="https://example.com/text"');
    expect(html).not.toMatch(/<img|<p><\/p>|https:\/\/example\.com\/photo/u);
    expect(renderMomentMarkdown('![独立图片](https://example.com/only.png)').html).toBe('');
  });

  it('文章与动态点赞独立去重，计数可从本地文件重新加载', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-likes-'));
    try {
      const ops = new Operations(dir);
      const id = 'post_01M9A43SXZWY0K2ZANBK1KXV01';
      expect(await ops.likeOnce(id, '1.1.1.1')).toEqual({ count: 1, added: true });
      // 同访客 IP 重复点赞不重复计次
      expect(await ops.likeOnce(id, '1.1.1.1')).toEqual({ count: 1, added: false });
      // 不同访客正常 +1
      expect(await ops.likeOnce(id, '2.2.2.2')).toEqual({ count: 2, added: true });
      const moment = 'moment_01M9A43SXZWY0K2ZANBK1KXV01';
      expect(await ops.likeOnce(moment, '1.1.1.1')).toEqual({ count: 1, added: true });
      expect(await ops.likeOnce(moment, '1.1.1.1')).toEqual({ count: 1, added: false });
      expect(await new Operations(dir).likes()).toEqual({ [id]: 2, [moment]: 1 });
      await expect(ops.likeOnce(id.replace('post_', 'page_'), '1.1.1.1')).rejects.toThrow();
      await expect(ops.like('invalid-id')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('动态只能取消本浏览器的点赞，并保留历史计数', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-moment-votes-'));
    try {
      const moment = 'moment_01M9A43SXZWY0K2ZANBK1KXV01';
      const before = new Operations(dir);
      await before.likeOnce(moment, '1.1.1.1');
      expect(await before.setMomentLike(moment, 'browser-a', true)).toEqual({ count: 2, liked: true, added: true });
      const after = new Operations(dir);
      expect((await after.momentLikeStates([moment], 'browser-a')).get(moment)).toEqual({ count: 2, liked: true });
      expect(await after.setMomentLike(moment, 'browser-a', true)).toEqual({ count: 2, liked: true, added: false });
      expect(await after.setMomentLike(moment, 'browser-b', false)).toEqual({ count: 2, liked: false, added: false });
      expect(await after.setMomentLike(moment, 'browser-a', false)).toEqual({ count: 1, liked: false, added: false });
      expect((await new Operations(dir).likes())[moment]).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('在线人数 5 分钟滑动窗口自动过期且同 IP 换 UA 不重复计数', async () => {
    const presence = new OnlinePresence(300_000, 100);
    const t0 = 1_700_000_000_000;
    const desktop = { browser: 'Chrome', os: 'Windows', device: 'desktop', source: 'example.test' } as const;
    const mobile = { browser: 'Safari', os: 'iOS', device: 'mobile', source: '站内跳转' } as const;
    expect(presence.touch('192.0.2.1', desktop, t0)).toBe(1);
    expect(presence.touch('::ffff:192.0.2.1', mobile, t0 + 1000)).toBe(1);
    expect(presence.touch('2001:db8::1', desktop, t0 + 2000)).toBe(2);
    expect(presence.touch('invalid', desktop, t0 + 2000)).toBe(2);
    expect(presence.snapshot(t0 + 2000)).toEqual([
      { ...desktop, ip: '2001:db8::1', seenAt: t0 + 2000 },
      { ...mobile, ip: '192.0.2.1', seenAt: t0 + 1000 },
    ]);
    expect(presence.count(t0 + 200_000)).toBe(2);
    expect(presence.count(t0 + 301_500)).toBe(1);
    expect(presence.snapshot(t0 + 301_500)).toEqual([{ ...desktop, ip: '2001:db8::1', seenAt: t0 + 2000 }]);
    expect(presence.snapshot(t0 + 305_000)).toEqual([]);

    const dir = await mkdtemp(join(tmpdir(), 'melos-lifetime-'));
    try {
      const ops = new Operations(dir);
      await ops.visit('/', 'Asia/Shanghai');
      await ops.visit('/posts/hello', 'Asia/Shanghai');
      expect(await ops.lifetimeVisits()).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('在线人数接口排除爬虫、无头浏览器、无 Origin 脚本及黑名单 IP，仅统计真实浏览器心跳', () => {
    const base = {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36',
      origin: 'https://liuyude.com',
      expectedOrigin: 'https://liuyude.com',
      dnt: null,
      ip: '198.51.100.10',
      blockIps: ['203.0.113.5', '198.51.100.128/25'],
    };
    expect(shouldTrackPresence(base)).toBe(true);
    expect(shouldTrackPresence({ ...base, origin: null })).toBe(false);
    expect(shouldTrackPresence({ ...base, userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' })).toBe(false);
    expect(shouldTrackPresence({ ...base, userAgent: 'Mozilla/5.0 HeadlessChrome/120.0.0.0 Safari/537.36' })).toBe(false);
    expect(shouldTrackPresence({ ...base, userAgent: 'curl/8.4.0' })).toBe(false);
    expect(shouldTrackPresence({ ...base, userAgent: '' })).toBe(false);
    expect(shouldTrackPresence({ ...base, dnt: '1' })).toBe(false);
    expect(shouldTrackPresence({ ...base, ip: '203.0.113.5' })).toBe(false);
    expect(shouldTrackPresence({ ...base, ip: '198.51.100.200' })).toBe(false);
  });
});
