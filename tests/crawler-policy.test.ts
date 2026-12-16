import { Resolver } from 'node:dns/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { trafficPolicyPatchSchema, trafficPolicySchema } from '../src/schema/traffic-policy';
import { crawlerCandidate, verifiedCrawler } from '../src/services/crawler-policy';
import { matchesIpOrCidr, TrafficGuard } from '../src/services/traffic-policy';
import { ACCESS_LOG_DAILY_LIMIT, AccessLogs } from '../src/store/access-logs';

const request = (agent: string, headers?: Record<string, string>) =>
  new Request('https://example.com/', { headers: { 'User-Agent': agent, ...headers } });

it('keeps search and previews available while distinguishing crawler purposes', () => {
  const { crawlers } = trafficPolicySchema.parse({
    crawlers: {
      enabled: true,
      categories: { training: 'block', aiSearch: 'observe', scripts: 'limit', unknown: 'block', signals: 'observe' },
      allowUa: ['MyMonitor'],
    },
  });
  expect(crawlerCandidate(crawlers, request('GPTBot/1.0'), undefined)).toEqual({ mode: 'block', rule: 'training' });
  expect(crawlerCandidate(crawlers, request('OAI-SearchBot/1.0'), undefined)).toEqual({ mode: 'observe', rule: 'aiSearch' });
  expect(crawlerCandidate(crawlers, request('Mozilla/5.0 (compatible; Googlebot/2.1; +https://example.com)'), 'Googlebot')).toBeUndefined();
  expect(crawlerCandidate(crawlers, request('GPTBot/1.0 Googlebot/2.1'), 'Googlebot')).toEqual({ mode: 'block', rule: 'training' });
  expect(crawlerCandidate(crawlers, request('Feedly/1.0'), undefined)).toBeUndefined();
  expect(crawlerCandidate(crawlers, request('MyMonitor curl/8.0'), undefined)).toBeUndefined();
  expect(crawlerCandidate(crawlers, request('Mozilla/5.0', { Checkmode: 'fast' }), undefined)).toEqual({ mode: 'observe', rule: 'signals' });
  expect(crawlerCandidate(crawlers, request('Mozilla/5.0 Chrome/140'), undefined)).toBeUndefined();
});

it('requires an official reverse hostname and a forward address match for an exemption', async () => {
  const reverse = vi.spyOn(Resolver.prototype, 'reverse')
    .mockResolvedValueOnce(['crawl.fixture.googlebot.com'])
    .mockResolvedValueOnce(['crawl.fixture.search.msn.com'])
    .mockResolvedValueOnce(['crawl.googlebot.com.example.test']);
  const resolve = vi.spyOn(Resolver.prototype, 'resolve4')
    .mockResolvedValueOnce(['192.0.2.51'])
    .mockResolvedValueOnce(['192.0.2.52']);
  try {
    await expect(verifiedCrawler('Googlebot', '192.0.2.51')).resolves.toBe(true);
    await expect(verifiedCrawler('Bingbot', '192.0.2.53')).resolves.toBe(false);
    await expect(verifiedCrawler('Googlebot', '192.0.2.54')).resolves.toBe(false);
    expect(resolve).toHaveBeenCalledTimes(2);
  } finally {
    reverse.mockRestore();
    resolve.mockRestore();
  }
});

it('applies CIDR exemptions and counts each source per crawler rule', () => {
  const policy = trafficPolicySchema.parse({ crawlers: { perMinute: 1 } });
  expect(matchesIpOrCidr('2001:db8:1::12', '2001:db8:1::/48')).toBe(true);
  expect(matchesIpOrCidr('2001:db8:2::12', '2001:db8:1::/48')).toBe(false);
  const guard = new TrafficGuard();
  const rule = { mode: 'limit', rule: 'scripts' } as const;
  expect(guard.evaluateCrawler(policy, '192.0.2.1', rule)).toBeNull();
  expect(guard.evaluateCrawler(policy, '192.0.2.1', rule)).toMatchObject({ status: 429 });
  expect(guard.evaluateCrawler(policy, '192.0.2.2', rule)).toBeNull();
  expect(guard.evaluateCrawler(policy, '192.0.2.1', { ...rule, rule: 'scraping' })).toBeNull();
  expect(trafficPolicyPatchSchema.parse({ public: { mode: 'observe' }, crawlers: { enabled: true } }))
    .toEqual({ public: { mode: 'observe' }, crawlers: { enabled: true } });
});

it('keeps actual policy totals past the daily detail cap and redacts request details', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'melos-policy-counts-'));
  const filter = { path: '/traffic/', page: 1, limit: 1 };
  const now = () => Date.parse('2026-12-15T01:20:00Z');
  try {
    const logs = new AccessLogs(dir, () => 14, now);
    const entry = {
      path: '/traffic/public', method: 'GET', status: 403, durationMs: 0, kind: 'tool', policy: 'block',
      policyRule: 'training', policyPath: '/posts/example', ip: '192.0.2.1', userAgent: 'GPTBot/1.0',
    } as const;
    const totalEntries = ACCESS_LOG_DAILY_LIMIT + 2;
    for (let index = 0; index < totalEntries; index++) logs.record(entry);
    const { items, total } = await logs.query(filter);
    expect(total).toBe(ACCESS_LOG_DAILY_LIMIT);
    expect(items[0]).not.toHaveProperty('ip');
    expect(items[0]).not.toHaveProperty('userAgent');
    expect(items[0]).not.toHaveProperty('policyPath');
    expect(items[0]).not.toHaveProperty('policyRule');
    const detailed = await logs.query(filter, {});
    expect(detailed.items[0]).toMatchObject({
      ip: '192.0.2.1', userAgent: 'GPTBot/1.0', policyPath: '/posts/example', policyRule: 'training',
    });
    expect((await logs.query({ ...filter, ip: '192.0.2.1' }, {})).total).toBe(ACCESS_LOG_DAILY_LIMIT);
    expect((await logs.query({ ...filter, ip: '198.51.100.2' }, {})).total).toBe(0);
    expect((await logs.query(filter, { timeZone: 'Asia/Shanghai' })).items[0]).toMatchObject({ policyPath: '/posts/example' });
    const reopened = new AccessLogs(dir, () => 14, now);
    const summary = await reopened.policyCounts(filter, 'Asia/Shanghai');
    expect(summary.counts.block).toBe(totalEntries);
    expect(summary.byRule.training).toEqual({ observe: 0, limit: 0, block: totalEntries, total: totalEntries });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
