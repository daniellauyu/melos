import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapSite } from '../src/store/bootstrap';
import { ContentRepo } from '../src/store/repo';
import { watchContent } from '../src/store/watch';

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

describe('服务端查询缓存与事件化文件监听性能', () => {
  it('published() 在同一修订版内复用结果，且定时文章到点自动失效刷新', async () => {
    const dir = makeTempDir('melos-perf-cache-');
    await bootstrapSite(dir, false);
    let fakeNow = Date.parse('2026-06-01T12:00:00Z');
    const repo = new ContentRepo(dir, () => fakeNow);
    await repo.load();

    for (let i = 0; i < 60; i += 1) {
      await repo.create('post', {
        title: `性能测试文章 ${i}`,
        slug: `perf-post-${i}`,
        publishedAt: new Date(fakeNow - (i + 1) * 60_000).toISOString(),
        draft: false,
        body: `第 ${i} 篇测试正文`,
      });
    }
    const future = await repo.create('post', {
      title: '定时文章',
      slug: 'scheduled-perf-post',
      publishedAt: new Date(fakeNow + 10_000).toISOString(),
      draft: false,
      body: '十秒后公开',
    });

    const first = repo.published('post');
    expect(first).toHaveLength(60);
    expect(first.some((p) => p.id === future.id)).toBe(false);

    // 连续 200 次重复读取应命中缓存且极快完成
    const t0 = performance.now();
    for (let i = 0; i < 200; i += 1) {
      expect(repo.published('post')).toHaveLength(60);
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(200);

    // 推进时钟越过定时发布点，缓存自动失效并立即可见
    fakeNow += 15_000;
    const afterScheduled = repo.published('post');
    expect(afterScheduled).toHaveLength(61);
    expect(afterScheduled.some((p) => p.id === future.id)).toBe(true);
  });

  it('watchContent 结合文件事件与防抖：批量外部写入可快速合并刷新，无需等待低频兜底间隔', async () => {
    const dir = makeTempDir('melos-perf-watch-');
    await bootstrapSite(dir, false);
    const repo = new ContentRepo(dir);
    await repo.load();
    const post = await repo.create('post', {
      title: '初始标题',
      slug: 'watch-burst',
      draft: false,
      body: '初始内容',
    });

    let errors = 0;
    // 使用较长的 5s interval，验证靠 fs.watch + 防抖即可在数百毫秒内感知变更
    const stop = await watchContent(repo, dir, () => { errors += 1; }, 5000);
    try {
      const updatedBody = (n: number) => `---\nid: ${post.id}\ntitle: 连续更新 ${n}\nslug: watch-burst\ncreatedAt: '${post.meta.createdAt}'\nupdatedAt: '${post.meta.updatedAt}'\npublishedAt: '${post.meta.publishedAt}'\ndraft: false\n---\n正文 ${n}\n`;
      writeFileSync(post.file, updatedBody(1));
      writeFileSync(post.file, updatedBody(2));
      writeFileSync(post.file, updatedBody(3));

      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && repo.get('post', post.id)?.meta.title !== '连续更新 3') {
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(repo.get('post', post.id)?.meta.title).toBe('连续更新 3');
      expect(errors).toBe(0);
    } finally {
      stop();
    }
  });
});
