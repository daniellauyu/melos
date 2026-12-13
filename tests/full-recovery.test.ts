import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapSite } from '../src/store/bootstrap';
import { exportContent, restoreContent } from '../src/store/backup';
import { CommentStore } from '../src/store/comments';
import { ContentRepo } from '../src/store/repo';
import { StateStore } from '../src/store/state';
import { contentPath, resolvePublicRoute } from '../src/services/permalinks';

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

describe('完整备份与灾难恢复演练', () => {
  it('从正式内容导出包与状态备份在新环境完整恢复：验证登录、内容、评论、永久链接、历史别名与发布，并验证损坏配置拒绝覆盖', async () => {
    const origContent = makeTempDir('melos-rec-orig-content-');
    const origState = makeTempDir('melos-rec-orig-state-');

    // 1. 初始化源站：内容、自定义永久链接、别名、评论、管理员状态
    await bootstrapSite(origContent, false);
    const state = new StateStore(origState);
    await state.load();
    const apiToken = await state.install('admin', 'Recover-S3cure!Pass9');

    const repo = new ContentRepo(origContent);
    await repo.load();
    await repo.updateSite({
      title: '恢复演练源站',
      theme: 'aria',
      permalinks: { ...repo.site().permalinks, archives: 'archives', postStyle: 'year', suffix: '.html' },
    });

    const createdPost = await repo.create('post', {
      title: '迁移测试文章',
      slug: 'old-slug',
      publishedAt: '2026-06-15T12:00:00+08:00',
      draft: false,
      body: '原文正文内容',
    });
    const post = await repo.update('post', createdPost.id, { slug: 'new-slug' });
    const moment = await repo.create('moment', { body: '一条动态记录', draft: false });
    const page = await repo.create('page', { title: '关于', slug: 'about', draft: false, body: '关于页' });

    const comments = new CommentStore(origContent);
    await comments.create({
      target: post.id,
      author: '读者A',
      role: 'visitor',
      body: '恢复后评论应保持完整',
      status: 'approved',
    });

    const expectedCanonical = contentPath(post, repo.site());
    expect(expectedCanonical).toBe('/archives/2026/new-slug.html');

    // 2. 导出正式内容包 + 状态备份
    const archive = await exportContent(origContent);
    const stateBackup = makeTempDir('melos-rec-state-bak-');
    cpSync(origState, stateBackup, { recursive: true });

    // 3. 损坏/缺失配置场景：已安装站点缺失 site.yml 时不自动生成默认配置，损坏 site.yml 时不覆盖且加载报错并保留现场文件
    const missingSiteDir = makeTempDir('melos-rec-missing-site-');
    await bootstrapSite(missingSiteDir, true);
    await expect(new ContentRepo(missingSiteDir).load()).rejects.toThrow();

    const damagedDir = makeTempDir('melos-rec-damaged-');
    const damagedSite = join(damagedDir, 'site.yml');
    writeFileSync(damagedSite, 'title: [broken\n  yaml: :::\n');
    await bootstrapSite(damagedDir, true);
    const damagedRepo = new ContentRepo(damagedDir);
    await expect(damagedRepo.load()).rejects.toThrow();
    expect(readFileSync(damagedSite, 'utf8')).toBe('title: [broken\n  yaml: :::\n');

    // 4. 全新空目录恢复内容包与状态备份
    const restoredContent = makeTempDir('melos-rec-new-content-');
    const restoredState = makeTempDir('melos-rec-new-state-');
    await restoreContent(archive, restoredContent);
    cpSync(stateBackup, restoredState, { recursive: true });

    // 5. 核对管理员登录与 API Token
    const newState = new StateStore(restoredState);
    await newState.load();
    expect(newState.isInstalled()).toBe(true);
    expect(newState.verifyLogin('admin', 'Recover-S3cure!Pass9')).toBe(true);
    expect(newState.verifyLogin('admin', 'Wrong-Pass!123')).toBe(false);
    expect(newState.verifyApiToken(apiToken)).toBe(true);

    // 6. 核对内容、永久链接、历史别名与评论
    const newRepo = new ContentRepo(restoredContent);
    await newRepo.load();
    expect(newRepo.site().title).toBe('恢复演练源站');
    expect(newRepo.site().theme).toBe('aria');
    const restoredPost = newRepo.get('post', post.id);
    expect(restoredPost?.body).toBe('原文正文内容');
    expect(contentPath(restoredPost!, newRepo.site())).toBe(expectedCanonical);
    expect(resolvePublicRoute(newRepo, '/archives/2026/old-slug.html')?.path).toBe(expectedCanonical);
    expect(newRepo.get('moment', moment.id)?.body).toBe('一条动态记录');
    expect(newRepo.get('page', page.id)?.meta.slug).toBe('about');

    const newComments = new CommentStore(restoredContent);
    const restoredComments = await newComments.list(post.id);
    expect(restoredComments).toHaveLength(1);
    expect(restoredComments[0]!.body).toBe('恢复后评论应保持完整');

    // 7. 恢复后新发布文章正常落盘且不影响历史文章
    const fresh = await newRepo.create('post', {
      title: '恢复后新发布',
      slug: 'post-after-recovery',
      draft: false,
      body: '恢复成功后的第一篇新文章',
    });
    expect(newRepo.get('post', fresh.id)?.meta.title).toBe('恢复后新发布');
    expect(newRepo.get('post', post.id)?.meta.slug).toBe('new-slug');
  });
});
