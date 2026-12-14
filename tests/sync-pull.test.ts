import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { canSyncStateFile } from '../src/schema/sync';
import { ContentRepo } from '../src/store/repo';
import { exportSyncSnapshot } from '../src/store/sync-export';
import { applySyncSnapshot, parseSyncSnapshot, summarizeSnapshot } from '../cli/sync';

describe('remote sync snapshot export and local apply', () => {
  it('exports full content and non-sensitive state while strictly excluding secrets and credentials', async () => {
    const root = await mkdtemp(join(tmpdir(), 'melos-sync-test-'));
    const contentDir = join(root, 'src-content');
    const stateDir = join(root, 'src-state');
    const destRoot = join(root, 'local-backup');
    try {
      await mkdir(contentDir, { recursive: true });
      await mkdir(join(stateDir, 'analytics'), { recursive: true });
      await mkdir(join(stateDir, 'comment-likes'), { recursive: true });
      await mkdir(join(stateDir, 'access-logs'), { recursive: true });
      await mkdir(join(stateDir, 'comment-meta'), { recursive: true });

      await writeFile(
        join(contentDir, 'site.yml'),
        'title: 生产站点\nurl: https://prod.example.com\ntimezone: Asia/Shanghai\ntheme: ink\nmodules:\n  posts: true\n  comments: true\n  analytics: true\n',
        'utf8',
      );
      const repo = new ContentRepo(contentDir);
      await repo.load();
      const post = await repo.create('post', { title: '生产文章', slug: 'prod-post', body: '正文内容', draft: false });

      await writeFile(join(stateDir, 'analytics', 'totals.json'), JSON.stringify({ lifetimeVisits: 12345 }), 'utf8');
      await writeFile(join(stateDir, 'analytics', 'views.json'), JSON.stringify({ '2026-12-14': { total: 88, uv: 42, paths: { '/': 50 } } }), 'utf8');
      await writeFile(join(stateDir, 'analytics', 'post-views.json'), JSON.stringify({ [post.id]: 666 }), 'utf8');
      await writeFile(join(stateDir, 'analytics', 'likes.json'), JSON.stringify({ [post.id]: 9 }), 'utf8');
      await writeFile(join(stateDir, 'comment-likes', `${post.id}.json`), JSON.stringify({}), 'utf8');
      await writeFile(join(stateDir, 'friend-visits.json'), JSON.stringify({}), 'utf8');
      const visit = { at: '2026-12-14T00:00:00Z', path: '/', method: 'GET', status: 200, durationMs: 5, kind: 'visitor' };
      await writeFile(join(stateDir, 'access-logs', '2026-12-14.json'), JSON.stringify([{
        ...visit, ip: '192.0.2.1', countedIp: true, userAgent: 'Mozilla/5.0',
        referer: 'https://example.test/story?id=123', region: '中国 · 浙江', language: 'zh-CN',
        navigation: 'cross-site', campaign: { utm_source: 'newsletter' },
      }]), 'utf8');

      // 敏感文件与凭证必须被严格排除
      await writeFile(join(stateDir, 'state.json'), JSON.stringify({ username: 'admin', passwordHash: 'SECRET_HASH' }), 'utf8');
      await writeFile(join(stateDir, 'secrets.json'), JSON.stringify({ media: { token: 'SECRET_TOKEN' } }), 'utf8');
      await writeFile(join(stateDir, 'idempotency.json'), JSON.stringify({}), 'utf8');
      await writeFile(join(stateDir, 'journal.json'), JSON.stringify([]), 'utf8');
      await writeFile(join(stateDir, 'comment-meta', `${post.id}.json`), JSON.stringify({ secret: true }), 'utf8');

      const { buffer } = await exportSyncSnapshot(contentDir, stateDir, { title: '生产站点', url: 'https://prod.example.com' });
      const parsed = parseSyncSnapshot(buffer);
      const summary = summarizeSnapshot(parsed);
      expect(summary.posts).toBe(1);
      expect(summary.analytics).toBe(4);
      expect(summary.commentLikes).toBe(1);
      expect(summary.accessLogs).toBe(1);

      const statePaths = parsed.state.map((f) => f.path);
      expect(statePaths).toContain('analytics/totals.json');
      expect(statePaths).toContain('friend-visits.json');
      const log = parsed.state.find((file) => file.path === 'access-logs/2026-12-14.json');
      expect(JSON.parse(log!.text)).toEqual([visit]);
      expect(statePaths).not.toContain('state.json');
      expect(statePaths).not.toContain('secrets.json');
      expect(statePaths).not.toContain('idempotency.json');
      expect(statePaths).not.toContain('journal.json');
      expect(statePaths.some((p) => p.startsWith('comment-meta/'))).toBe(false);

      // 无日志选项
      const { snapshot: noLogs } = await exportSyncSnapshot(
        contentDir,
        stateDir,
        { title: '生产站点', url: 'https://prod.example.com' },
        { includeLogs: false },
      );
      expect(noLogs.state.some((f) => f.path.startsWith('access-logs/'))).toBe(false);

      // 首次同步到空目录
      const first = await applySyncSnapshot(parsed, destRoot);
      expect(first.contentFiles).toBe(parsed.content.length);
      expect(JSON.parse(await readFile(join(destRoot, 'state', 'analytics', 'totals.json'), 'utf8'))).toEqual({ lifetimeVisits: 12345 });

      // 本地已有凭据时，非空目录未传 --yes 拒绝；传 --yes 后覆盖内容/统计但完整保留本地凭据
      await writeFile(join(destRoot, 'state', 'state.json'), JSON.stringify({ username: 'local-admin' }), 'utf8');
      await writeFile(join(destRoot, 'state', 'secrets.json'), JSON.stringify({ local: true }), 'utf8');
      await expect(applySyncSnapshot(parsed, destRoot)).rejects.toThrow(/--yes/);

      await applySyncSnapshot(parsed, destRoot, { yes: true });
      expect(JSON.parse(await readFile(join(destRoot, 'state', 'state.json'), 'utf8'))).toEqual({ username: 'local-admin' });
      expect(JSON.parse(await readFile(join(destRoot, 'state', 'secrets.json'), 'utf8'))).toEqual({ local: true });
      expect(await readFile(join(destRoot, 'content', 'site.yml'), 'utf8')).toContain('title: 生产站点');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects sensitive state paths and tampered checksums in snapshot parser', () => {
    expect(canSyncStateFile('state.json')).toBe(false);
    expect(canSyncStateFile('secrets.json')).toBe(false);
    expect(canSyncStateFile('../site.yml')).toBe(false);
    expect(canSyncStateFile('analytics/totals.json')).toBe(true);

    const bad = gzipSync(
      Buffer.from(
        JSON.stringify({
          format: 1,
          createdAt: new Date().toISOString(),
          site: { title: 'x', url: 'https://example.com' },
          content: [{ path: 'site.yml', sha256: '0'.repeat(64), text: 'title: x' }],
          state: [],
        }),
      ),
    );
    expect(() => parseSyncSnapshot(bad)).toThrow(/校验失败|非法路径/);
  });
});
