import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCommentDisplayRegion, resolveCommentRegionFromIp } from '../src/utils/comment-env';
import { formatGeoLabel, lookupGeo } from '../src/utils/geoip';
import { trafficPolicySchema } from '../src/schema/traffic-policy';
import { TrafficGuard, isIpBlocked, matchesIpOrCidr } from '../src/services/traffic-policy';
import { compareSemver } from '../src/services/release-check';
import {
  clearThemeOverrideCache,
  effectiveThemeVersion,
  getThemeOverrideMeta,
  installThemeOverrideFromTarball,
  readThemeOverrideAsset,
  readThemeOverrideCss,
  resolveThemeAssetUrl,
  rollbackThemeOverride,
} from '../src/services/theme-overrides';

async function buildTarball(files: Record<string, string>): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'melos-tar-test-'));
  const root = join(dir, 'pkg');
  const out = join(dir, 'out.tar.gz');
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(root, rel);
      await mkdir(join(full, '..'), { recursive: true });
      await writeFile(full, content, 'utf8');
    }
    const res = spawnSync('tar', ['-czf', out, '-C', dir, 'pkg'], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(res.stderr || 'tar failed');
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('legacy comment region fallback', () => {
  it('resolves legacy "未知地区" comments from IP via offline geoip', () => {
    const beijing = formatCommentDisplayRegion('未知地区', '123.119.78.188');
    expect(beijing).not.toBe('未知地区');
    expect(beijing).toContain('中国');

    const emptyRegion = formatCommentDisplayRegion('', '222.242.114.233');
    expect(emptyRegion).not.toBe('未知地区');
    expect(emptyRegion).toContain('中国');
  });

  it('preserves already-resolved regions and maps local IP to 局域网', () => {
    expect(formatCommentDisplayRegion('中国 · 上海 · 本地', '116.228.12.34')).toBe('中国 · 上海');
    expect(formatCommentDisplayRegion('未知地区', '127.0.0.1')).toBe('局域网');
  });

  it('resolves both region and countryCode for public comment backfill and formats online visitor ISP', () => {
    const info = resolveCommentRegionFromIp('123.119.78.188');
    expect(info.countryCode).toBe('CN');
    expect(info.region).toContain('中国');
    expect(formatGeoLabel(lookupGeo('113.116.16.174'))).toContain('电信');
  });
});

describe('self-contained 503 upgrading page', () => {
  it('has zero external resources, zero scripts, auto-refresh, dark mode, and form notice', async () => {
    const html = await readFile(resolve(process.cwd(), 'deploy/503.html'), 'utf8');
    expect(html).toContain('<meta http-equiv="refresh" content="5">');
    expect(html).toContain('<link rel="icon" href="data:,">');
    expect(html).not.toMatch(/<script\b/iu);
    expect(html).not.toMatch(/https?:\/\//iu);
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).toContain('prefers-reduced-motion:reduce');
    expect(html).toContain('Melos 正在升级');
    expect(html).toContain('提交评论或表单');
  });
});

describe('Aria runtime hot-update overrides', () => {
  it('installs tarball override, serves CSS/assets, and rolls back cleanly', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-state-hot-'));
    try {
      clearThemeOverrideCache(stateDir, 'aria');
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.7');
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe('/aria-theme.js');

      const fixture = {
        'theme.json': JSON.stringify({
          id: 'aria',
          name: 'Aria · 咏叹',
          version: '0.1.8',
          themeApiVersion: 1,
          engine: 'melos',
          entry: 'src/Shell.astro',
          style: 'src/theme.css',
          assets: ['aria-theme.js'],
          swatches: ['#efefef', '#303133', '#fb6c28'],
          description: 'Test hot update',
        }),
        'src/theme.css': 'body.theme-aria { --hot-updated: 1; }',
        'public/aria-theme.js': 'console.log("aria-0.1.8");',
      };
      const tarball = await buildTarball(fixture);
      const sha256 = createHash('sha256').update(tarball).digest('hex');

      const meta = await installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
        expectedSha256: sha256,
      });
      expect(meta.version).toBe('0.1.8');
      expect(getThemeOverrideMeta(stateDir, 'aria')?.version).toBe('0.1.8');
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.8');
      expect(readThemeOverrideCss(stateDir, 'aria')).toContain('--hot-updated: 1');
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe(`/theme-overrides/aria/aria-theme.js?v=${meta.sha256}`);
      const asset = readThemeOverrideAsset(stateDir, 'aria', 'aria-theme.js');
      expect(asset?.contentType).toContain('javascript');
      expect(asset?.body.toString('utf8')).toContain('aria-0.1.8');
      expect(readThemeOverrideAsset(stateDir, 'aria', '../theme.css')).toBeNull();

      const replacement = await installThemeOverrideFromTarball({
        stateDir, themeId: 'aria',
        tarball: await buildTarball({ ...fixture, 'public/aria-theme.js': 'console.log("repacked");' }),
        melosVersion: '0.1.32', source: 'test',
      });
      expect(replacement.version).toBe(meta.version);
      expect(replacement.sha256).not.toBe(meta.sha256);
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe(`/theme-overrides/aria/aria-theme.js?v=${replacement.sha256}`);

      const removed = await rollbackThemeOverride(stateDir, 'aria');
      expect(removed).toBe(true);
      expect(effectiveThemeVersion(stateDir, 'aria', '0.1.7')).toBe('0.1.7');
      expect(readThemeOverrideCss(stateDir, 'aria')).toBeNull();
      expect(resolveThemeAssetUrl(stateDir, 'aria', 'aria-theme.js')).toBe('/aria-theme.js');
    } finally {
      clearThemeOverrideCache(stateDir, 'aria');
      await rm(stateDir, { recursive: true, force: true });
    }
  });

  it('rejects wrong checksum and mismatched theme id', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-state-hot-err-'));
    try {
      const tarball = await buildTarball({
        'theme.json': JSON.stringify({
          id: 'other-theme',
          name: 'Other',
          version: '1.0.0',
          themeApiVersion: 1,
          engine: 'melos',
          entry: 'src/Shell.astro',
          style: 'src/theme.css',
          assets: [],
          swatches: ['#ffffff', '#000000', '#2563eb'],
          description: 'Wrong id',
        }),
        'src/theme.css': 'body {}',
      });
      await expect(installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
        expectedSha256: '0'.repeat(64),
      })).rejects.toThrow('SHA-256');

      await expect(installThemeOverrideFromTarball({
        stateDir,
        themeId: 'aria',
        tarball,
        melosVersion: '0.1.32',
        source: 'test',
      })).rejects.toThrow('不一致');
    } finally {
      clearThemeOverrideCache(stateDir, 'aria');
      await rm(stateDir, { recursive: true, force: true });
    }
  });
});

describe('semver comparison', () => {
  it('compares three-part versions accurately', () => {
    expect(compareSemver('0.1.32', '0.1.31')).toBe(1);
    expect(compareSemver('v0.2.0', '0.1.99')).toBe(1);
    expect(compareSemver('0.1.31', 'v0.1.31')).toBe(0);
    expect(compareSemver('0.1.30', '0.1.31')).toBe(-1);
  });
});

describe('IP / CIDR traffic blocklist', () => {
  it('blocks exact IPv4/IPv6 and CIDR ranges even when rule mode is off, while honoring allowIps', () => {
    const policy = trafficPolicySchema.parse({
      allowIps: ['203.0.113.10'],
      blockIps: ['198.51.100.7', '203.0.113.0/24', '2001:db8::1'],
    });
    const guard = new TrafficGuard();

    expect(matchesIpOrCidr('203.0.113.99', '203.0.113.0/24')).toBe(true);
    expect(matchesIpOrCidr('203.0.114.1', '203.0.113.0/24')).toBe(false);

    // Blocked even when public.mode === 'off' and visitor is not automated
    expect(guard.evaluate('public', policy, '198.51.100.7', false)).toEqual({ action: 'block', status: 403, rule: 'ip-blocklist' });
    expect(guard.evaluate('public', policy, '::ffff:203.0.113.42', false)).toEqual({ action: 'block', status: 403, rule: 'ip-blocklist' });
    expect(guard.evaluate('api', policy, '2001:db8::1', false)).toEqual({ action: 'block', status: 403, rule: 'ip-blocklist' });

    // Whitelisted IP always takes precedence over CIDR block
    expect(guard.evaluate('public', policy, '203.0.113.10', true)).toBeNull();
    expect(isIpBlocked(policy, '203.0.113.10')).toBe(false);
    expect(isIpBlocked(policy, '203.0.113.42')).toBe(true);
    expect(guard.evaluate('public', policy, '1.1.1.1', false)).toBeNull();
  });

  it('rejects malformed CIDR entries in schema', () => {
    expect(trafficPolicySchema.safeParse({ blockIps: ['203.0.113.0/33'] }).success).toBe(false);
    expect(trafficPolicySchema.safeParse({ blockIps: ['not-an-ip'] }).success).toBe(false);
  });

  it('supports CLI security block/unblock dry-run payloads', async () => {
    const { runExtra } = await import('../cli/extra');
    const blocked = await runExtra('security', 'block', ['198.51.100.7', '203.0.113.0/24'], { dryRun: true });
    expect(blocked.data).toEqual({
      method: 'PATCH',
      path: '/api/v1/traffic-policy',
      body: { addBlockIps: ['198.51.100.7', '203.0.113.0/24'] },
    });
    const unblocked = await runExtra('security', 'unblock', ['198.51.100.7'], { dryRun: true });
    expect(unblocked.data).toEqual({
      method: 'PATCH',
      path: '/api/v1/traffic-policy',
      body: { removeBlockIps: ['198.51.100.7'] },
    });
  });

  it('supports comment.hideOwnerInRecent in siteSettingsPatchSchema and owner /logo avatar fallback', async () => {
    const { siteSettingsPatchSchema } = await import('../src/schema/site-settings');
    const { resolveCommentAvatar } = await import('../src/services/comment-avatar');
    const { siteSchema } = await import('../src/schema');

    const site = siteSchema.parse({
      title: 'Test',
      url: 'https://example.com',
      timezone: 'Asia/Shanghai',
      modules: {},
      siteLogo: '/branding/site-logo-0123456789abcdef0123456789abcdef.png',
    });
    expect(site.comment.hideOwnerInRecent).toBe(false);
    expect(siteSettingsPatchSchema.parse({ comment: { hideOwnerInRecent: true } })).toEqual({
      comment: { hideOwnerInRecent: true },
    });
    const ownerAvatar = site.aside.authorAvatar || site.profile.avatar || (site.siteLogo ? '/logo' : '');
    const resolved = resolveCommentAvatar({
      entry: { role: 'owner', authorUrl: '', emailHash: '' },
      site,
      ownerAvatar,
    });
    expect(resolved.src).toBe('/logo');
  });

  it('detects visitor impersonation of owner name, site domain, or email', async () => {
    const { detectOwnerImpersonation } = await import('../src/utils/comment-env');
    const site = {
      title: '慧行说',
      url: 'https://liuyude.com',
      aside: { authorName: 'Daniel' },
      profile: { name: '慧行', website: 'https://liuyude.com', email: 'contact@liuyude.com' },
      social: { email: 'admin@liuyude.com' },
    };
    expect(detectOwnerImpersonation({ author: ' 慧行说 ' }, site)).toBe('author');
    expect(detectOwnerImpersonation({ author: 'daniel' }, site)).toBe('author');
    expect(detectOwnerImpersonation({ author: '访客', authorUrl: 'https://www.liuyude.com/about' }, site)).toBe('url');
    expect(detectOwnerImpersonation({ author: '访客', email: 'CONTACT@LIUYUDE.COM' }, site)).toBe('email');
    expect(detectOwnerImpersonation({ author: '张三', authorUrl: 'https://other.example.com', email: 'a@b.com' }, site)).toBeNull();
  });

  it('auto-fills SEO share description and thumbnail on publish and supports CLI share/SEO controls', async () => {
    const { resolvePublishShareSeo } = await import('../src/services/seo');
    const { siteSchema } = await import('../src/schema');
    const { siteSettingsPatchSchema } = await import('../src/schema/site-settings');
    const { runPost } = await import('../cli/posts');
    const { runExtra } = await import('../cli/extra');

    const site = siteSchema.parse({
      title: 'Test',
      url: 'https://example.com',
      timezone: 'Asia/Shanghai',
      modules: {},
      siteLogo: '',
    });
    expect(site.post.showShare).toBe(true);
    expect(siteSettingsPatchSchema.parse({ post: { showShare: false } })).toEqual({ post: { showShare: false } });

    // 默认用摘要与 banner；无 banner 且无站点 logo 时回退内置默认 logo
    expect(resolvePublishShareSeo(site, {
      description: '文章摘要',
      cover: 'https://img.example.com/banner.webp',
      body: '正文内容',
    })).toEqual({
      description: '文章摘要',
      ogImage: 'https://img.example.com/banner.webp',
    });

    expect(resolvePublishShareSeo(site, {
      description: '',
      cover: '',
      body: '这是一段正文用于生成摘要。',
    })).toEqual({
      description: '这是一段正文用于生成摘要。',
      ogImage: 'https://example.com/melos-brand/offbeat-day-mark.svg',
    });

    // 显式传入的分享摘要与缩略图不被覆盖
    expect(resolvePublishShareSeo({ ...site, siteLogo: 'https://example.com/logo.png' }, {
      description: '文章摘要',
      cover: 'https://img.example.com/banner.webp',
      body: '正文',
      seo: { description: '自定义分享摘要', ogImage: 'https://img.example.com/custom-og.png' },
    })).toEqual({
      description: '自定义分享摘要',
      ogImage: 'https://img.example.com/custom-og.png',
    });

    // CLI dry-run 校验 --show-share 与 post --seo-description / --seo-og-image / --cover / --description
    const siteRes = await runExtra('site', 'set', [], {
      showShare: 'false',
      dryRun: true,
      url: 'https://example.com',
    });
    expect((siteRes.data as { body: { post?: { showShare?: boolean } } }).body.post?.showShare).toBe(false);

    const postRes = await runPost('create', [], {
      markdown: '# 测试文章\n\n正文',
      description: 'CLI 摘要',
      cover: 'https://img.example.com/cli-banner.webp',
      seoDescription: 'CLI 分享摘要',
      seoOgImage: 'https://img.example.com/cli-og.webp',
      publish: true,
      dryRun: true,
      url: 'https://example.com',
    });
    const postBody = (postRes.data as { body: Record<string, unknown> }).body;
    expect(postBody.description).toBe('CLI 摘要');
    expect(postBody.cover).toBe('https://img.example.com/cli-banner.webp');
    expect(postBody.seo).toMatchObject({
      description: 'CLI 分享摘要',
      ogImage: 'https://img.example.com/cli-og.webp',
    });
  });

  it('supports Baidu active push, IndexNow push, history persistence, and CLI seo push', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { siteSchema } = await import('../src/schema');
    const { siteSettingsPatchSchema } = await import('../src/schema/site-settings');
    const { pushUrlsToSearchEngines, readSeoPushHistory, readSeoPushStatus, filterUnpushedUrls } = await import('../src/services/seo-push');
    const { runExtra } = await import('../cli/extra');

    expect(siteSettingsPatchSchema.parse({
      seo: {
        baiduPushEnabled: true,
        baiduPushToken: 'test-token-123',
        indexnowEnabled: true,
        indexnowKey: '1234567890abcdef1234567890abcdef',
        autoPushOnPublish: true,
      },
    })).toMatchObject({
      seo: {
        baiduPushEnabled: true,
        baiduPushToken: 'test-token-123',
        indexnowEnabled: true,
        indexnowKey: '1234567890abcdef1234567890abcdef',
        autoPushOnPublish: true,
      },
    });

    const dir = mkdtempSync(join(tmpdir(), 'melos-seo-push-'));
    try {
      const site = siteSchema.parse({
        title: 'Test',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: {},
        seo: {
          baiduPushEnabled: true,
          baiduPushToken: 'bd-token',
          indexnowEnabled: true,
          indexnowKey: 'abcdef1234567890abcdef1234567890',
        },
      });
      const calls: Array<{ url: string; body: string }> = [];
      const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        calls.push({ url, body: String(init?.body ?? '') });
        if (url.startsWith('http://data.zz.baidu.com/urls')) {
          return new Response(JSON.stringify({ remain: 99, success: 2 }), { status: 200 });
        }
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch;

      const rt = {
        repo: { site: () => site } as never,
        paths: { stateDir: dir } as never,
      };
      const { record } = await pushUrlsToSearchEngines(rt, {
        urls: ['https://example.com/archives/a.html', 'https://example.com/archives/b.html'],
        trigger: 'manual',
        fetchImpl: mockFetch,
      });

      expect(calls).toHaveLength(2);
      expect(calls[0]!.url).toBe('http://data.zz.baidu.com/urls?site=https://example.com&token=bd-token');
      expect(calls[0]!.body).toBe('https://example.com/archives/a.html\nhttps://example.com/archives/b.html');
      expect(calls[1]!.url).toBe('https://api.indexnow.org/indexnow');
      expect(JSON.parse(calls[1]!.body)).toMatchObject({
        host: 'example.com',
        key: 'abcdef1234567890abcdef1234567890',
        keyLocation: 'https://example.com/abcdef1234567890abcdef1234567890.txt',
      });
      expect(record.baidu).toEqual({ ok: true, success: 2, remain: 99 });
      expect(record.indexnow).toEqual({ ok: true, status: 200, count: 2 });

      const history = await readSeoPushHistory(rt);
      expect(history).toHaveLength(1);
      expect(history[0]?.urlCount).toBe(2);

      const statusMap = await readSeoPushStatus(rt);
      expect(statusMap['https://example.com/archives/a.html']?.baidu).toBeTruthy();
      expect(statusMap['https://example.com/archives/a.html']?.indexnow).toBeTruthy();
      expect(await filterUnpushedUrls(rt, [
        'https://example.com/archives/a.html',
        'https://example.com/archives/c.html',
        'https://example.com/archives/d.html',
      ], ['baidu'], 1)).toEqual(['https://example.com/archives/c.html']);

      const cliRes = await runExtra('seo', 'push', ['post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W'], {
        engine: ['baidu', 'indexnow'],
        unpushed: true,
        limit: '10',
        dryRun: true,
        url: 'https://example.com',
      });
      expect(cliRes.data).toMatchObject({
        method: 'POST',
        path: '/api/v1/seo/push',
        body: {
          ids: ['post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W'],
          all: false,
          unpushed: true,
          limit: 10,
          engines: ['baidu', 'indexnow'],
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('summarizes search engine landing pages and fetches Bing Webmaster query stats', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { siteSchema } = await import('../src/schema');
    const { TelemetryStore } = await import('../src/store/telemetry');
    const { contentPath } = await import('../src/services/permalinks');
    const { getSearchKeywordInsights } = await import('../src/services/search-insights');

    const dir = mkdtempSync(join(tmpdir(), 'melos-search-insights-'));
    try {
      const site = siteSchema.parse({
        title: 'Test',
        url: 'https://example.com',
        timezone: 'Asia/Shanghai',
        modules: {},
        seo: { bingWebmasterApiKey: 'bing-test-key' },
      });
      const postItem = {
        kind: 'post' as const,
        id: 'post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W',
        meta: {
          title: 'Melos 演示文章',
          slug: 'melos-demo',
          draft: false,
          tags: ['Melos', 'SEO'],
          seo: { keywords: ['Melos教程', 'Docker部署'] },
          publishedAt: new Date(Date.now() - 86_400_000).toISOString(),
          createdAt: new Date(Date.now() - 86_400_000).toISOString(),
        },
      };
      const postPath = contentPath(postItem, site);
      const store = new TelemetryStore(dir, { startTimers: false, salt: 'test-salt' });
      const now = Date.now();
      store.recordBeat({
        sid: 's_google_1', vid: '11111111111111111111111111111111', path: postPath,
        dwellMs: 10_000, end: true, ip: '8.8.8.8', userAgent: 'Mozilla/5.0 Chrome/130.0', referrer: 'https://www.google.com/', nowMs: now - 1000,
      });
      store.recordBeat({
        sid: 's_bing_1', vid: '22222222222222222222222222222222', path: postPath,
        dwellMs: 8_000, end: true, ip: '8.8.4.4', userAgent: 'Mozilla/5.0 Chrome/130.0', referrer: 'https://cn.bing.com/', nowMs: now - 500,
      });
      store.recordBeat({
        sid: 's_direct_1', vid: '33333333333333333333333333333333', path: '/',
        dwellMs: 5_000, end: true, ip: '1.1.1.1', userAgent: 'Mozilla/5.0 Chrome/130.0', nowMs: now - 200,
      });
      await store.flush();

      const rt = {
        repo: {
          site: () => site,
          published: () => [postItem],
          findBySlug: (kind: string, slug: string) => (kind === 'post' && slug === 'melos-demo' ? { item: postItem } : undefined),
        } as never,
        telemetry: store,
      };
      const mockFetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        expect(url).toContain('GetQueryStats');
        expect(url).toContain('apikey=bing-test-key');
        return new Response(JSON.stringify({
          d: [
            { Query: 'melos docker', Clicks: 5, Impressions: 40, AvgImpressionPosition: 3.2 },
            { Query: 'melos docker', Clicks: 3, Impressions: 20, AvgImpressionPosition: 4.1 },
            { Query: 'astro blog', Clicks: 2, Impressions: 30, AvgImpressionPosition: 8.0 },
          ],
        }), { status: 200 });
      }) as unknown as typeof fetch;

      const insights = await getSearchKeywordInsights(rt, 30, mockFetch);
      expect(insights.totalSearchSessions).toBe(2);
      expect(insights.engines).toEqual({ Google: 1, Bing: 1 });
      expect(insights.landings[0]).toMatchObject({
        path: postPath,
        title: 'Melos 演示文章',
        sessions: 2,
        keywords: ['Melos教程', 'Docker部署'],
      });
      expect(insights.bing.configured).toBe(true);
      expect(insights.bing.queries[0]).toMatchObject({ query: 'melos docker', clicks: 8, impressions: 60 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
