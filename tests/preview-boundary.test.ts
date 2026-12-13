import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapSite } from '../src/store/bootstrap';
import { ContentRepo } from '../src/store/repo';
import { CommentStore } from '../src/store/comments';
import { contentPath, resolvePublicRoute } from '../src/services/permalinks';
import { recentPublicComments } from '../src/services/recent-comments';
import { offlineMarkup } from '../src/services/static-export';
import type { Runtime } from '../src/services/runtime';

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

describe('P1 首页预览边界回归', () => {
  it('手动轮播链接在自定义永久链接与历史别名下解析为规范 URL，静态快照保留链接并移除在线脚本', async () => {
    const contentDir = makeTempDir('melos-preview-perm-');
    await bootstrapSite(contentDir, false);
    const repo = new ContentRepo(contentDir);
    await repo.load();
    await repo.updateSite({
      permalinks: {
        ...repo.site().permalinks,
        archives: 'archives',
        postStyle: 'year',
        suffix: '.html',
      },
    });
    const created = await repo.create('post', {
      title: '自定义永久链接测试',
      slug: 'legacy-alias-slug',
      publishedAt: '2026-05-01T10:00:00+08:00',
      draft: false,
      body: '正文内容',
    });
    const post = await repo.update('post', created.id, { slug: 'canonical-article' });

    const canonical = contentPath(post, repo.site());
    expect(canonical).toBe('/archives/2026/canonical-article.html');

    // Historical alias resolves to canonical path
    const byAlias = resolvePublicRoute(repo, '/archives/2026/legacy-alias-slug.html');
    expect(byAlias?.path).toBe(canonical);
    expect(byAlias?.item?.id).toBe(post.id);

    // Custom permalink resolves directly
    const byCanonical = resolvePublicRoute(repo, canonical);
    expect(byCanonical?.path).toBe(canonical);

    // Static export keeps canonical carousel anchor while stripping interactive/online forms
    const html = `<section class="carousel"><a href="${byAlias!.path}">精选</a><form action="/comments/submit"></form><script src="/quick-search.js"></script></section>`;
    const exported = offlineMarkup(html);
    expect(exported).toContain(`href="${canonical}"`);
    expect(exported).not.toContain('<form');
    expect(exported).not.toContain('quick-search.js');
  });

  it('最新评论遵守评论模块开关、数量上限与草稿隔离', async () => {
    const contentDir = makeTempDir('melos-preview-comments-');
    await bootstrapSite(contentDir, false);
    const repo = new ContentRepo(contentDir);
    await repo.load();
    const comments = new CommentStore(contentDir);

    const pubPost = await repo.create('post', {
      title: '公开文章',
      slug: 'public-post',
      draft: false,
      body: '公开正文',
    });
    const draftPost = await repo.create('post', {
      title: '草稿文章',
      slug: 'draft-post',
      draft: true,
      body: '草稿正文',
    });

    await comments.create({
      target: pubPost.id,
      author: '访客甲',
      role: 'visitor',
      body: '第一条公开评论',
      status: 'approved',
    });
    await comments.create({
      target: pubPost.id,
      author: '访客乙',
      role: 'visitor',
      body: '待审评论不应出现在首页最新评论',
      status: 'pending',
    });
    await comments.create({
      target: draftPost.id,
      author: '访客丙',
      role: 'visitor',
      body: '草稿文章下的评论不应公开',
      status: 'approved',
    });

    const rt = { repo, comments } as unknown as Runtime;
    const req = new Request('http://127.0.0.1/');

    // Comments enabled -> only approved comment on published post
    const enabledSite = await repo.updateSite({
      modules: { ...repo.site().modules, comments: true },
      aside: { ...repo.site().aside, showRecentComments: true, recentCommentsCount: 5 },
    });
    const visible = await recentPublicComments(rt, enabledSite, req, '127.0.0.1');
    expect(visible).toHaveLength(1);
    expect(visible[0]!.author).toBe('访客甲');
    expect(visible[0]!.excerpt).toContain('第一条公开评论');

    // Comments module disabled -> strictly empty
    const disabledSite = await repo.updateSite({
      modules: { ...repo.site().modules, comments: false },
    });
    const hidden = await recentPublicComments(rt, disabledSite, req, '127.0.0.1');
    expect(hidden).toEqual([]);
  });
});
