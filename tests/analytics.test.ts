import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyBrowser,
  classifyDevice,
  classifyReferrer,
  trackEventSchema,
} from '../src/schema/analytics';
import { buildAnalyticsSummary } from '../src/services/analytics';
import { Operations } from '../src/store/operations';
import { ACCESS_LOG_DAILY_LIMIT, AccessLogs, trimDailyRows } from '../src/store/access-logs';
import { ContentRepo } from '../src/store/repo';
import { normalizeIp } from '../src/utils/ip';

describe('全站埋点与数据统计中心', () => {
  it('站点日志按 UTC 日期轮转，保留最新记录并独立执行过期清理', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-access-logs-'));
    try {
      let now = Date.parse('2026-12-12T23:59:59Z');
      let days = 2;
      const logs = new AccessLogs(dir, () => days, () => now);
      const row = { path: '/rss.xml', method: 'GET', status: 200, durationMs: 1, kind: 'visitor' } as const;
      logs.record(row);
      await logs.flush();
      now += 1000;
      const overLimit = ACCESS_LOG_DAILY_LIMIT + 1;
      for (let i = 1; i <= overLimit; i++) logs.record({ ...row, durationMs: i });
      await logs.flush();
      const reloaded = new AccessLogs(dir, () => days, () => now);
      const secondDay = await reloaded.query({ from: '2026-12-13', page: 1, limit: 1 });
      expect(secondDay.total).toBe(ACCESS_LOG_DAILY_LIMIT);
      expect(secondDay.items[0]?.durationMs).toBe(overLimit);
      expect(await reloaded.query({ to: '2026-12-12', page: 1, limit: 1 })).toMatchObject({ total: 1 });
      days = 1;
      await reloaded.prune();
      expect(await reloaded.query({ to: '2026-12-12', page: 1, limit: 1 })).toMatchObject({ total: 0 });
      expect(await readdir(join(dir, 'access-logs'))).toEqual(['2026-12-13.json']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('超出每日日志上限时优先裁剪 block/limit 拦截记录，保留正常访客日志', () => {
    const at = '2026-12-16T08:00:00.000Z';
    const trimmed = trimDailyRows([
      { at, path: '/posts/a.html', method: 'GET', status: 200, durationMs: 5, kind: 'visitor', countedIp: true },
      { at, path: '/traffic/public', method: 'GET', status: 403, durationMs: 0, kind: 'tool', policy: 'block', policyRule: 'training' },
      { at, path: '/traffic/public', method: 'GET', status: 429, durationMs: 0, kind: 'tool', policy: 'limit', policyRule: 'scope-policy' },
      { at, path: '/posts/b.html', method: 'GET', status: 200, durationMs: 6, kind: 'visitor', countedIp: true },
    ], 3);
    expect(trimmed).toHaveLength(3);
    expect(trimmed.map(r => r.path)).toEqual(['/posts/a.html', '/traffic/public', '/posts/b.html']);
    expect(trimmed[1]?.status).toBe(429);
  });
  it('站点时区内按 IP 跨日去重，保留旧日志并隔离 IP 明细', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-access-ip-'));
    try {
      let now = Date.parse('2026-12-14T15:59:59Z');
      const logs = new AccessLogs(dir, () => 14, () => now);
      const row = { path: '/', method: 'GET', status: 200, durationMs: 1, kind: 'visitor' } as const;
      logs.record(row);
      logs.record({ ...row, ip: normalizeIp('192.0.2.1') });
      logs.record({ ...row, ip: normalizeIp('2001:0db8:0000:0000:0:0:0:1') });
      now += 1000;
      logs.record({ ...row, ip: normalizeIp('::FFFF:c000:201') });
      await logs.flush();

      const reloaded = new AccessLogs(dir, () => 14, () => now);
      const days = { from: '2026-12-14', to: '2026-12-15' };
      const filters = { ...days, page: 1, limit: 25 };
      const admin = { ipView: { timeZone: 'Asia/Shanghai' } };
      expect(await reloaded.visitorIpCounts(days, 'Asia/Shanghai')).toEqual({ today: 1, range: 2 });
      expect((await reloaded.query(filters, admin)).items.map((item) => item.ip)).toEqual([
        '192.0.2.1', '2001:db8::1', '192.0.2.1',
      ]);
      expect(await reloaded.query({ ...filters, from: days.to }, admin)).toMatchObject({ total: 1 });
      expect(await reloaded.query(filters, { ipView: { timeZone: 'Asia/Shanghai', ip: '192.0.2.1' } }))
        .toMatchObject({ total: 2 });
      const redacted = await reloaded.query(filters);
      expect(redacted.total).toBe(4);
      expect(redacted.items.every((item) => !Object.hasOwn(item, 'ip'))).toBe(true);
      const exported = await new Response(reloaded.export(filters, admin)).text();
      expect(exported.trim().split('\n')).toHaveLength(3);
      expect(exported).not.toContain('192.0.2.1');
      expect(normalizeIp('not-an-address')).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('正确归类设备、浏览器与来源且校验埋点 Schema', () => {
    expect(classifyDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36')).toBe('desktop');
    expect(classifyDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1')).toBe('mobile');
    expect(classifyDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe('tablet');
    expect(classifyDevice('Googlebot/2.1 (+http://www.google.com/bot.html)')).toBe('bot');

    expect(classifyBrowser('Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0')).toBe('Edge');
    expect(classifyBrowser('Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36')).toBe('Chrome');
    expect(classifyBrowser('Mozilla/5.0 (iPhone) MicroMessenger/8.0')).toBe('微信内置');
    expect(classifyBrowser('Mozilla/5.0 (Macintosh) Version/17.0 Safari/605.1.15')).toBe('Safari');

    expect(classifyReferrer('', 'example.com')).toBe('直接访问');
    expect(classifyReferrer('https://www.example.com/posts/a?ref=1', 'example.com')).toBe('站内跳转');
    expect(classifyReferrer('https://www.google.com/search?q=melos', 'example.com')).toBe('google.com');
    expect(classifyReferrer('javascript:alert(1)', 'example.com')).toBe('直接访问');

    const ok = trackEventSchema.parse({ name: 'search', path: '/posts/hello', label: '  astro\u0000  ' });
    expect(ok).toEqual({ name: 'search', path: '/posts/hello', label: 'astro' });
    expect(trackEventSchema.parse({ name: 'moment_like', path: '/journals.html', label: 'moment_01' })).toEqual({
      name: 'moment_like',
      path: '/journals.html',
      label: 'moment_01',
    });

    expect(() => trackEventSchema.parse({ name: 'unknown_event', path: '/' })).toThrow();
    expect(() => trackEventSchema.parse({ name: 'search', path: 'http://evil.test' })).toThrow();
  });

  it('Operations.visit 聚合 PV/UV/来源/终端并兼容旧版 views.json', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-analytics-ops-'));
    try {
      // 模拟升级前的旧版 views.json（仅含 total 与 paths）
      await mkdir(join(dir, 'analytics'), { recursive: true });
      await writeFile(
        join(dir, 'analytics', 'views.json'),
        JSON.stringify({ '2026-01-01': { total: 5, paths: { '/': 5 } } }),
      );

      const ops = new Operations(dir);
      const legacy = await ops.visits();
      expect(legacy['2026-01-01']?.total).toBe(5);
      expect(legacy['2026-01-01']?.uv).toBe(0);

      const uaDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/126.0.0.0 Safari/537.36';
      const uaMobile = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1';

      // 同访客连续访问 2 次 → PV +2, UV +1
      await ops.visit('/posts/hello', 'UTC', {
        ip: '203.0.113.10',
        userAgent: uaDesktop,
        referer: 'https://github.com/melos',
        siteHost: 'blog.example.com',
      });
      await ops.visit('/posts/hello', 'UTC', {
        ip: '203.0.113.10',
        userAgent: uaDesktop,
        referer: 'https://blog.example.com/',
        siteHost: 'blog.example.com',
      });
      // 第二位访客 → PV +1, UV +1
      await ops.visit('/', 'UTC', {
        ip: '203.0.113.11',
        userAgent: uaMobile,
        referer: '',
        siteHost: 'blog.example.com',
      });

      const visits = await ops.visits();
      const todayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', dateStyle: 'short' }).format(Date.now());
      const today = visits[todayKey]!;
      expect(today.total).toBe(3);
      expect(today.uv).toBe(2);
      expect(today.paths['/posts/hello']).toBe(2);
      expect(today.paths['/']).toBe(1);
      expect(today.referrers['github.com']).toBe(1);
      expect(today.referrers['站内跳转']).toBe(1);
      expect(today.referrers['直接访问']).toBe(1);
      expect(today.devices.desktop).toBe(2);
      expect(today.devices.mobile).toBe(1);
      expect(today.browsers.Chrome).toBe(2);
      expect(today.browsers.Safari).toBe(1);

      // 历史永久访问量含旧基数 5 + 新增 3 = 8
      expect(await ops.lifetimeVisits()).toBe(8);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('Operations.trackEvent 聚合交互埋点并生成完整统计报表', async () => {
    const contentDir = await mkdtemp(join(tmpdir(), 'melos-analytics-content-'));
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-analytics-state-'));
    try {
      await writeFile(
        join(contentDir, 'site.yml'),
        'title: Analytics Test\nurl: https://example.test\ntimezone: UTC\ntheme: aria\nmodules: {}\n',
      );
      const repo = new ContentRepo(contentDir);
      await repo.load();
      const post = await repo.create('post', {
        title: '深入理解 Melos',
        slug: 'deep-melos',
        body: '正文内容',
        draft: false,
      });

      const ops = new Operations(stateDir);
      const ua = 'Mozilla/5.0 (Macintosh) Chrome/126.0.0.0 Safari/537.36';
      await ops.visit('/posts/deep-melos', 'UTC', { ip: '198.51.100.1', userAgent: ua, referer: 'https://google.com/search?q=1', siteHost: 'example.test' });
      await ops.visit('/posts/deep-melos', 'UTC', { ip: '198.51.100.2', userAgent: ua, referer: '', siteHost: 'example.test' });
      await ops.like(post.id);

      await ops.trackEvent({ name: 'read_complete', path: '/posts/deep-melos', label: '' }, 'UTC');
      await ops.trackEvent({ name: 'search', path: '/search', label: 'Astro' }, 'UTC');
      await ops.trackEvent({ name: 'search', path: '/', label: 'astro' }, 'UTC');
      await ops.trackEvent({ name: 'outbound_click', path: '/posts/deep-melos', label: 'github.com' }, 'UTC');
      await ops.trackEvent({ name: 'code_copy', path: '/posts/deep-melos', label: 'ts' }, 'UTC');

      const [visits, events, likes] = await Promise.all([ops.visits(), ops.events(), ops.likes()]);
      const summary = buildAnalyticsSummary({
        range: 7,
        timezone: 'UTC',
        online: 3,
        lifetimeVisits: await ops.lifetimeVisits(),
        visits,
        events,
        likes,
        repo,
      });

      expect(summary.online).toBe(3);
      expect(summary.lifetimeVisits).toBe(2);
      expect(summary.todayPv).toBe(2);
      expect(summary.todayUv).toBe(2);
      expect(summary.totalEvents).toBe(5);
      expect(summary.readCompletes).toBe(1);
      expect(summary.readCompletionRate).toBe(50);
      expect(summary.totalLikes).toBe(1);
      expect(summary.daily).toHaveLength(7);

      expect(summary.topPages[0]).toMatchObject({
        path: '/posts/deep-melos',
        title: '深入理解 Melos',
        editHref: `/admin/edit?type=post&id=${post.id}`,
        pv: 2,
        reads: 1,
        likes: 1,
        share: 100,
      });
      expect(summary.searchTerms).toEqual([{ term: 'astro', count: 2 }]);
      await ops.flush();
      const reopened = await new Operations(stateDir).events();
      expect(reopened.recentSearches?.map(({ label }) => label)).toEqual(['Astro', 'astro']);
      expect(summary.outboundHosts).toEqual([{ host: 'github.com', count: 1 }]);
      expect(summary.referrers[0]?.host).toBe('google.com');
      expect(summary.recentEvents).toHaveLength(5);
      expect(summary.recentEvents[0]?.name).toBe('code_copy');
    } finally {
      await rm(contentDir, { recursive: true, force: true });
      await rm(stateDir, { recursive: true, force: true });
    }
  });
});
