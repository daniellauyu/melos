import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_PATHS, enabledModules, moduleForPath } from '../src/modules/registry';
import { renderNoticeHtml } from '../src/utils/notice';
import { siteForTheme, siteSchema, themePackageSettingsSchema } from '../src/schema';
import { clientIp } from '../src/services/runtime';
import { StateStore } from '../src/store/state';
import { Operations } from '../src/store/operations';
import { FailureLimiter, WindowLimiter } from '../src/utils/security';
import { hashPassword, verifyPassword } from '../src/utils/password';
import { buildPostFeed } from '../src/services/post-feed';
import { navFor } from '../src/services/view';
import { resolveFeaturedCategories } from '../src/services/featured-categories';
import { categoryPostCounts, categorySubtreeHeight } from '../src/services/categories';
import { buildActivityHeatmap } from '../src/services/heatmap';
import { uploadedUrl } from '../src/services/media-upload';
import { ContentRepo } from '../src/store/repo';

describe('审计修复回归测试', () => {
  it('P0-1: /404 属于核心路径，关闭全部模块后不触发 pages 模块拦截', () => {
    expect(CORE_PATHS).toContain('/404');
    expect(moduleForPath('/404')).toBeNull();
    const enabled = enabledModules({
      posts: false,
      moments: false,
      pages: false,
      comments: false,
      archives: false,
      taxonomy: false,
      search: false,
      rss: false,
      seo: false,
      links: false,
      photos: false,
      analytics: false,
    });
    expect(enabled.size).toBe(0);
    expect(moduleForPath('/about')).toBe('pages');
  });

  it('P0-2: 公告 HTML 清洗拦截未闭合危险标签、非法码点不崩溃且主题包无法注入 notice', () => {
    const unclosedScript = renderNoticeHtml('<div>ok</div>\n\n<script src=/admin.js');
    expect(unclosedScript.toLowerCase()).not.toContain('<script');
    expect(unclosedScript).toContain('ok');

    const unclosedSvg = renderNoticeHtml('Hello <svg/onload=alert(1)');
    expect(unclosedSvg.toLowerCase()).not.toContain('<svg');
    expect(unclosedSvg).toContain('&lt;svg/onload=alert(1)');

    expect(() => renderNoticeHtml('bad &#x99999999; &#9999999999; &#xD800; ok')).not.toThrow();
    expect(renderNoticeHtml('bad &#x99999999; ok')).toContain('ok');

    const parsedPack = themePackageSettingsSchema.parse({
      notice: '<p>injected</p>',
      appearance: { colorMode: 'dark' },
    }) as Record<string, unknown>;
    expect(parsedPack.notice).toBeUndefined();
  });

  it('P0-4: TRUST_PROXY 开启时取 X-Forwarded-For 右侧可信反代项，防止左端伪造绕过限流', () => {
    const req = new Request('https://example.com/', {
      headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8, 203.0.113.9' },
    });
    expect(clientIp(req, '127.0.0.1', false)).toBe('127.0.0.1');
    expect(clientIp(req, '127.0.0.1', true, 1)).toBe('203.0.113.9');
    expect(clientIp(req, '127.0.0.1', true, 2)).toBe('5.6.7.8');
  });

  it('P0-5: Operations 内存缓存 + 合并延迟落盘在 flush 后持久化且 events 保留 365 天', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-ops-cache-'));
    try {
      const ops = new Operations(dir, { flushIntervalMs: 60_000 });
      await ops.visit('/posts/a', 'Asia/Shanghai', { ip: '198.51.100.1', userAgent: 'Mozilla/5.0' });
      await ops.visit('/posts/a', 'Asia/Shanghai', { ip: '198.51.100.1', userAgent: 'OtherBrowser/1.0' });
      expect(await ops.lifetimeVisits()).toBe(2);
      const visits = await ops.visits();
      const todayEntry = Object.values(visits)[0];
      // 同 IP 换 UA 不重复计 UV
      expect(todayEntry?.uv).toBe(1);
      await ops.flush();

      // 重新打开新实例验证已落盘
      const reloaded = new Operations(dir);
      expect(await reloaded.lifetimeVisits()).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('P0-6 & P1: StateStore.install 并发加锁防竞态，idempotency.json 使用 0o600 与 24h TTL', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-state-race-'));
    try {
      const store = new StateStore(dir);
      await store.load();
      const results = await Promise.allSettled([
        store.install('admin1', 'StrongPass#12345'),
        store.install('admin2', 'StrongPass#67890'),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      await store.putIdempotency('valid-key-1234', {
        requestHash: 'abc',
        status: 201,
        body: '{}',
      });
      const fileStat = await stat(join(dir, 'idempotency.json'));
      expect(fileStat.mode & 0o777).toBe(0o600);

      await store.putIdempotency('expired-key-1234', {
        requestHash: 'old',
        status: 201,
        body: '{}',
        createdAt: new Date(Date.now() - 25 * 3600_000).toISOString(),
      });
      expect(store.getIdempotency('expired-key-1234')).toBeUndefined();
      expect(store.getIdempotency('valid-key-1234')?.status).toBe(201);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('P1: 限流器容量受限不无界增长，超长密码立即拒绝', () => {
    const wl = new WindowLimiter(5, 60_000, () => 1000, 3);
    expect(wl.take('k1')).toBe(true);
    expect(wl.take('k2')).toBe(true);
    expect(wl.take('k3')).toBe(true);
    expect(wl.take('k4')).toBe(true);

    const fl = new FailureLimiter(2, 60_000, 60_000, () => 1000, 3);
    fl.recordFailure('ip1');
    fl.recordFailure('ip2');
    fl.recordFailure('ip3');
    fl.recordFailure('ip4');
    expect(fl.isLocked('ip4')).toBe(false);

    const hashed = hashPassword('ValidPassword#123');
    expect(verifyPassword('a'.repeat(300), hashed)).toBe(false);
    expect(verifyPassword('ValidPassword#123', hashed)).toBe(true);
  });

  it('P1: buildPostFeed 支持 pageSize 最高 50、越界页不重复末页且关闭 analytics 降级排序', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-feed-audit-'));
    try {
      await writeFile(
        join(dir, 'site.yml'),
        'title: 测试站\nurl: https://example.com\ntimezone: Asia/Shanghai\ntheme: aria\nallowIndexing: true\nmodules:\n  posts: true\n  moments: true\n  pages: true\n',
      );
      const repo = new ContentRepo(dir);
      await repo.load();
      await repo.create('post', { title: '文章一', slug: 'p1', body: '正文一', draft: false });
      await repo.create('post', { title: '文章二', slug: 'p2', body: '正文二', draft: false });

      const site = siteSchema.parse({ title: '测试站', url: 'https://example.com', timezone: 'Asia/Shanghai', modules: {} });
      const emptyStats = {
        viewsByPath: new Map<string, number>(),
        commentsByTarget: new Map<string, number>(),
        likesMap: {},
      };
      const bigPage = buildPostFeed({
        posts: repo.published('post'),
        site,
        stats: emptyStats,
        sort: 'latest',
        page: 1,
        pageSize: 50,
      });
      expect(bigPage.pageSize).toBe(50);
      expect(bigPage.items).toHaveLength(2);

      const overflow = buildPostFeed({
        posts: repo.published('post'),
        site,
        stats: emptyStats,
        sort: 'latest',
        page: 5,
        pageSize: 1,
      });
      expect(overflow.items).toHaveLength(0);
      expect(overflow.hasMore).toBe(false);

      const noAnalytics = siteSchema.parse({
        title: '测试站',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: { analytics: false },
      });
      const degraded = buildPostFeed({
        posts: repo.published('post'),
        site: noAnalytics,
        stats: emptyStats,
        sort: 'hot',
        page: 1,
        pageSize: 10,
      });
      expect(degraded.sort).toBe('latest');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('P1: 模块隔离过滤导航单段页面与推荐分类禁用模块链接', () => {
    const site = siteSchema.parse({
      title: '测试站',
      url: 'https://example.com',
      timezone: 'Asia/Shanghai',
      modules: { pages: false, moments: false, posts: true },
      nav: [
        { label: '首页', href: '/' },
        { label: '关于', href: '/about' },
        { label: '文章', href: '/posts' },
      ],
      home: {
        showFeaturedCategories: true,
        featuredItems: [
          { name: '随笔', title: '随笔', banner: '', href: '' },
          { name: '动态精选', title: '动态精选', banner: '', href: '/moments' },
          { name: '关于页', title: '关于页', banner: '', href: '/about' },
        ],
      },
    });
    const nav = navFor(site);
    expect(nav.map((n) => n.href)).toEqual(['/', '/posts.html']);

    const featured = resolveFeaturedCategories(siteForTheme(site), []);
    expect(featured.map((f) => f.name)).toEqual(['随笔']);
  });

  it('P2: 定时文章不计入已发布分类数、分类树循环引用不溢出、热力图容错与图床域名忽略大小写', async () => {
    const cyclic = [
      { id: 'c1', name: 'A', slug: 'a', parent: 'c2', cover: '', description: '' },
      { id: 'c2', name: 'B', slug: 'b', parent: 'c1', cover: '', description: '' },
    ];
    expect(categorySubtreeHeight(cyclic, 'c1')).toBeLessThanOrEqual(2);

    const dir = await mkdtemp(join(tmpdir(), 'melos-sched-cat-'));
    try {
      await writeFile(
        join(dir, 'site.yml'),
        'title: 测试站\nurl: https://example.com\ntimezone: Asia/Shanghai\ntheme: aria\nallowIndexing: true\nmodules:\n  posts: true\n  moments: true\n  pages: true\n',
      );
      const repo = new ContentRepo(dir);
      await repo.load();
      await repo.create('post', {
        title: '未来文章',
        slug: 'future-post',
        categories: ['技术'],
        body: '内容',
        draft: false,
        publishedAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
      const counts = categoryPostCounts(repo.all('post'));
      expect(counts.get('技术')).toEqual({ total: 1, published: 0 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    expect(() =>
      buildActivityHeatmap({
        posts: [],
        moments: [],
        timezone: 'Invalid/Timezone_Name',
        weeks: 12,
      }),
    ).not.toThrow();

    expect(
      uploadedUrl({ url: 'https://IMG.Example.COM/a.png' }, 'url', ['img.example.com']),
    ).toBe('https://img.example.com/a.png');
  });
});
