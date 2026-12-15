import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { postPatchSchema } from '../src/schema';
import { pagePatchSchema } from '../src/schema/page-api';
import { trafficPolicySchema } from '../src/schema/traffic-policy';
import { normalizeIp, TrafficGuard } from '../src/services/traffic-policy';
import { AccessLogs } from '../src/store/access-logs';
import { ContentRepo } from '../src/store/repo';

describe('schema partial patch regression', () => {
  it('pagePatchSchema does not inject default body/description/draft on partial updates', () => {
    expect(pagePatchSchema.parse({ draft: false })).toEqual({ draft: false });
    expect(pagePatchSchema.parse({ title: 'Updated' })).toEqual({ title: 'Updated' });
    expect(pagePatchSchema.parse({ seo: { description: 'desc' } })).toEqual({ seo: { description: 'desc' } });
  });

  it('postPatchSchema does not inject default seo.title or reset seo.noindex', () => {
    expect(postPatchSchema.parse({ seo: { description: 'only-desc' } })).toEqual({ seo: { description: 'only-desc' } });
    expect(postPatchSchema.parse({ seo: { keywords: ['melos'] } })).toEqual({ seo: { keywords: ['melos'] } });
  });

  it('repo.update preserves page body/description and post seo.title/noindex on partial patch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-patch-regression-'));
    try {
      await writeFile(
        join(dir, 'site.yml'),
        'title: 测试站\nurl: http://localhost:3000\ntimezone: Asia/Shanghai\ntheme: ink\nmodules:\n  posts: true\n  pages: true\n',
        'utf8',
      );
      const repo = new ContentRepo(dir);
      await repo.load();
      const page = await repo.create('page', {
        title: '关于我',
        slug: 'about-me',
        description: '原始摘要',
        body: '这是一段很长的正文内容。',
        draft: true,
      });
      const published = await repo.update('page', page.meta.id, pagePatchSchema.parse({ draft: false }), {
        ifMatch: page.etag,
        mergeSeo: true,
      });
      expect(published.meta.draft).toBe(false);
      expect(published.meta.description).toBe('原始摘要');
      expect(published.body).toBe('这是一段很长的正文内容。');

      const post = await repo.create('post', {
        title: '私密文章',
        slug: 'private-seo',
        body: '正文',
        draft: false,
        seo: { title: '自定义标题', description: '旧描述', noindex: true },
      });
      const updatedPost = await repo.update(
        'post',
        post.meta.id,
        postPatchSchema.parse({ seo: { description: '新描述' } }),
        { ifMatch: post.etag, mergeSeo: true },
      );
      expect(updatedPost.meta.seo?.title).toBe('自定义标题');
      expect(updatedPost.meta.seo?.description).toBe('新描述');
      expect(updatedPost.meta.seo?.noindex).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('traffic policy IP normalization and access log resilience', () => {
  it('normalizes IPv4-mapped IPv6 and IPv6 case/compression in allowIps', () => {
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('2001:DB8::1')).toBe(normalizeIp('2001:0db8:0000:0000:0000:0000:0000:0001'));

    const policy = trafficPolicySchema.parse({
      public: { mode: 'block', match: 'all', perMinute: 60 },
      login: { mode: 'off', match: 'all', perMinute: 20 },
      api: { mode: 'off', match: 'all', perMinute: 60 },
      allowIps: ['127.0.0.1', '2001:db8::1'],
    });
    const guard = new TrafficGuard();
    expect(guard.evaluate('public', policy, '::ffff:127.0.0.1', true)).toBeNull();
    expect(guard.evaluate('public', policy, '2001:DB8:0:0::1', true)).toBeNull();
    expect(guard.evaluate('public', policy, '203.0.113.10', true)).toEqual({ action: 'block', status: 403, rule: 'scope-policy' });
  });

  it('ignores corrupted daily access log files instead of failing queries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-corrupt-log-'));
    try {
      await mkdir(join(dir, 'access-logs'), { recursive: true });
      await writeFile(join(dir, 'access-logs', '2026-12-13.json'), '{broken json', 'utf8');
      const logs = new AccessLogs(dir, () => 30, () => Date.parse('2026-12-14T00:00:00Z'));
      logs.record({ path: '/', method: 'GET', status: 200, durationMs: 12, kind: 'visitor' });
      await logs.flush();
      const result = await logs.query({ page: 1, limit: 20 });
      expect(result.total).toBe(1);
      expect(result.items[0]?.path).toBe('/');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
