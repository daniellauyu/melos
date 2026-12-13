import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exportContent, restoreContent } from '../src/store/backup';
import { CommentStore } from '../src/store/comments';
import { ContentRepo } from '../src/store/repo';
import { watchContent } from '../src/store/watch';
import { StateStore } from '../src/store/state';
import { Operations } from '../src/store/operations';
import { ThemePackages, packageCss } from '../src/store/theme-packages';
import { totpCode } from '../src/utils/totp';
import { discoverable, escapeXml } from '../src/services/discovery';
import { popularSearchTopics, randomSearchPosts, searchContent, searchHref, searchSummary } from '../src/services/search';
import { imageType, uploadEndpoint, uploadedUrl } from '../src/services/media-upload';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'melos-platform-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const setup = { title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {} };
const pkg = { id: 'paper-demo', format: 1 as const, name: '纸色', version: '1.0.0', layout: 'ink' as const, css: 'body { color: black; }' };

it('主题更新后可回滚，错误更新保留已有主题', async () => {
  const store = new ThemePackages(dir);
  await store.install(pkg);
  expect(() => store.install({ ...pkg, version: '1.1.0', css: '@import "https://example.com";' })).toThrow();
  expect((await store.get(pkg.id))?.version).toBe('1.0.0');
  await store.install({ ...pkg, version: '1.1.0' });
  const reopened = new ThemePackages(dir);
  await reopened.rollback(pkg.id);
  expect((await reopened.get(pkg.id))?.version).toBe('1.0.0');
  expect(await reopened.version(pkg.id, '1.1.0')).toBeDefined();
  expect(() => packageCss({ ...pkg, description: '', assets: {}, css: 'body { background:url(unknown.png) }' })).toThrow();
});

it('两步验证防止验证码重放，恢复码只能消费一次，密码更新轮换会话', async () => {
  expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1, 8)).toBe('94287082');
  const store = new StateStore(dir);
  await store.load();
  await store.install('admin', 'Temp-p4ssword!');
  const previous = store.sessionSignature('session');
  await store.beginTwoFactor('Temp-p4ssword!');
  const now = Date.now();
  const current = Math.floor(now / 30_000);
  const secret = store.pendingTwoFactor(now)!.secret;
  const backup = await store.enableTwoFactor('Temp-p4ssword!', totpCode(secret, current), now);
  expect(store.sessionSignature('session')).not.toBe(previous);
  expect(await store.authenticate('admin', 'Temp-p4ssword!', totpCode(secret, current), now)).toBe(false);
  const reopened = new StateStore(dir);
  await reopened.load();
  expect(await reopened.authenticate('admin', 'Temp-p4ssword!', backup[0]!, now)).toBe(true);
  expect(await reopened.authenticate('admin', 'Temp-p4ssword!', backup[0]!, now)).toBe(false);
  await reopened.changePassword('Temp-p4ssword!', 'Other-P4ssword!', backup[1]!);
  expect(reopened.verifyLogin('admin', 'Other-P4ssword!')).toBe(true);
  expect((await readFile(join(dir, 'state.json'), 'utf8'))).not.toContain(backup[1]);
});

it('恢复保留正文、评论和模块开关并拒绝覆盖，导出排除无关文件', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify({ ...setup, modules: { comments: true } }));
  await writeFile(join(dir, 'unrelated.txt'), 'secret');
  const source = new ContentRepo(dir);
  await source.load();
  const post = await source.create('post', { title: 'Hello', slug: 'hello', body: '正文', draft: false });
  await new CommentStore(dir).create({ target: post.id, role: 'visitor', status: 'approved', author: '作者', body: '评论' });
  const archive = await exportContent(dir);
  expect(gunzipSync(archive).toString()).not.toContain('unrelated.txt');
  const destination = join(dir, 'restore');
  expect(await restoreContent(archive, destination)).toBe(3);
  await expect(restoreContent(archive, destination)).rejects.toThrow('空目录');
  const reopened = new ContentRepo(destination);
  await reopened.load();
  expect(reopened.site().modules.comments).toBe(true);
  expect(reopened.get('post', post.id)?.body).toBe('正文');
  expect((await new CommentStore(destination).list(post.id))[0]?.body).toBe('评论');
});

it('站点发现排除草稿和部分隐私内容， XML 内容转义生效', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify(setup));
  const source = new ContentRepo(dir);
  await source.load();
  await source.create('post', { title: '草稿', slug: 'draft', body: '', draft: true });
  await source.create('post', { title: '不索引', slug: 'noindex', body: '', draft: false, seo: { title: '', description: '', noindex: true } });
  await source.create('post', { title: '公开', slug: 'public', body: '', draft: false });
  expect(discoverable(source, source.site(), true).map(({ meta }) => meta.slug)).toEqual(['public']);
  expect(escapeXml('<&>')).toBe('&lt;&amp;&gt;');
});

it('站内搜索按相关性排序，并只推荐可搜索内容的主题', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify(setup));
  const repo = new ContentRepo(dir);
  await repo.load();
  const body = `${'前文 '.repeat(60)}搜索词出现在正文附近`;
  const bodyMatch = await repo.create('post', { title: '其他内容', slug: 'body', body, draft: false, tags: ['杂谈'] });
  const titleMatch = await repo.create('post', { title: '搜索词', slug: 'title', body: '正文', draft: false, tags: ['杂谈'] });
  await repo.create('post', { title: '搜索词草稿', slug: 'draft', body, draft: true, tags: ['草稿标签'] });
  await repo.create('post', {
    title: '搜索词隐藏', slug: 'hidden', body, draft: false, tags: ['私有标签'],
    seo: { title: '', description: '', noindex: true },
  });
  const all = discoverable(repo, repo.site(), true);
  expect(searchContent(all, '搜索词', 1).items.map(({ id }) => id)).toEqual([titleMatch.id, bodyMatch.id]);
  expect(searchContent(all, '杂谈 搜索词', 1).total).toBe(2);
  expect(searchContent(all, '', 1).total).toBe(0);
  expect(popularSearchTopics(all)).toEqual(['杂谈']);
  expect(randomSearchPosts(all, [titleMatch.id], 1)).toEqual([bodyMatch]);
  expect(randomSearchPosts(all, [titleMatch.id])).toEqual([bodyMatch, titleMatch]);
  expect(searchSummary(bodyMatch, '搜索词', '')).toMatch(/^….*搜索词出现在正文附近/u);
  expect(searchHref('C++ & Astro', 2)).toBe('/search?q=C%2B%2B+%26+Astro&p=2');
  const many = Array.from({ length: 21 }, () => bodyMatch);
  expect(searchContent(many, '搜索词', 99)).toMatchObject({ page: 2, totalPages: 2, items: [bodyMatch] });
});

it('日志无请求正文，访问量只保存路径和日期聚合', async () => {
  const ops = new Operations(dir);
  await ops.log('startup');
  await ops.log('login', 'warn', 403);
  await ops.visit('/posts/content', 'Asia/Shanghai');
  await ops.visit('/posts/content', 'Asia/Shanghai');
  expect((await ops.logs()).map(({ event }) => event)).toEqual(['startup', 'login']);
  expect(Object.values(await ops.visits())[0]).toEqual({
    total: 2,
    uv: 0,
    paths: { '/posts/content': 2 },
    referrers: {},
    devices: {},
    browsers: {},
  });
});

it('图床合同只读取显式配置，响应仅接受允许域名上的图片链接', () => {
  expect(() => uploadEndpoint('http://example.org/upload')).toThrow();
  expect(() => uploadEndpoint('https://user:pass@example.org/upload')).toThrow();
  expect(uploadEndpoint('https://example.org/upload').hostname).toBe('example.org');
  expect(uploadedUrl({ data: { src: 'https://media.example.org/test.png' } }, 'data.src', ['media.example.org']))
    .toBe('https://media.example.org/test.png');
  expect(uploadedUrl({ data: { src: 'https://media.example.org/test.png' } }, 'data.src', ['other.example.org'])).toBeUndefined();
  expect(imageType(Buffer.from([255, 216, 255, 32]))).toEqual(['image/jpeg', 'jpg']);
});


it('重新索引磁盘上的原地修改，并保留上一次有效配置', async () => {
  const configFile = join(dir, 'site.yml');
  await writeFile(configFile, JSON.stringify(setup));
  const repo = new ContentRepo(dir);
  await repo.load();
  const article = await repo.create('post', { title: 'Test', slug: 'test', body: 'before', draft: false });
  const articleFile = join(dir, 'posts', `${article.id}.md`);
  let errorCount = 0;
  const stop = await watchContent(repo, dir, () => { errorCount++; }, 30);
  try {
    await writeFile(articleFile, (await readFile(articleFile, 'utf8')).replace('before', 'after'));
    await expect.poll(() => repo.findBySlug('post', 'test')?.item.body).toBe('after');
    const source = await readFile(articleFile, 'utf8');
    for (const text of ['first', 'final']) {
      await writeFile(articleFile + '.tmp', source.replace('after', text));
      await rename(articleFile + '.tmp', articleFile);
    }
    await expect.poll(() => repo.findBySlug('post', 'test')?.item.body).toBe('final');
    await rm(articleFile);
    await expect.poll(() => repo.findBySlug('post', 'test')).toBeUndefined();
    await writeFile(configFile, '{}');
    await expect.poll(() => errorCount).toBe(1);
    expect(repo.site().title).toBe(setup.title);
    await writeFile(configFile, JSON.stringify({ ...setup, title: 'Changed' }));
    await expect.poll(() => repo.site().title).toBe('Changed');
  } finally {
    stop();
  }
});

it('加载发生临时异常时，不需要再写一次文件即可恢复', async () => {
  const file = join(dir, 'site.yml');
  await writeFile(file, JSON.stringify(setup));
  const repo = new ContentRepo(dir);
  await repo.load();
  const failed = vi.fn();
  const reload = vi.spyOn(repo, 'load').mockRejectedValueOnce(new Error('临时失败'));
  const stop = await watchContent(repo, dir, failed, 25);
  try {
    await writeFile(file, JSON.stringify({ ...setup, title: '恢复后' }));
    await expect.poll(() => repo.site().title).toBe('恢复后');
    expect(failed).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    reload.mockRestore();
  }
});
