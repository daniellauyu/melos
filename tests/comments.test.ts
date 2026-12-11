import { mkdtemp, rm, symlink, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { enabledModules, moduleFlags, moduleForPath } from '../src/modules/registry';
import { siteSchema } from '../src/schema';
import { publicCommentTarget, publicThreads, renderComment, sortCommentThreads } from '../src/services/comments';
import { navFor } from '../src/services/view';
import type { Runtime } from '../src/services/runtime';
import { CommentStore } from '../src/store/comments';
import { ContentRepo } from '../src/store/repo';
import { Operations } from '../src/store/operations';
import { commentRemovalCsrf, newCommentOwnerToken, ownsComment } from '../src/utils/comment-ownership';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'melos-comments-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const config = { title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {} };
const target = 'post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W';
const visitor = { target, role: 'visitor', author: '读者', status: 'pending', body: '你好 **Melos**' } as const;

it('每个浏览器可重复提交同一个喜欢状态，重启后保留计数并支持取消', async () => {
  const store = new CommentStore(dir);
  const entry = await store.create({ ...visitor, status: 'approved' });
  const voter = newCommentOwnerToken();
  const ops = new Operations(dir);
  const first = await Promise.all([
    ops.setCommentLike(target, entry.id, voter, true),
    ops.setCommentLike(target, entry.id, voter, true),
    ops.setCommentLike(target, entry.id, newCommentOwnerToken(), true),
  ]);
  expect(first.map((result) => result.count)).toEqual([1, 1, 2]);
  const reopened = new Operations(dir);
  expect((await reopened.commentLikes(target))[entry.id]).toHaveLength(2);
  await expect(reopened.setCommentLike(target, entry.id, voter, false)).resolves.toEqual({ liked: false, count: 1 });
  await expect(reopened.setCommentLike(target, entry.id, voter, false)).resolves.toEqual({ liked: false, count: 1 });
});

it('默认只提升高赞主评论，最多喜欢按赞数排序且同分按时间倒序', async () => {
  let now = Date.now();
  const store = new CommentStore(dir, () => ++now);
  const a = await store.create({ ...visitor, status: 'approved' });
  const b = await store.create({ ...visitor, status: 'approved' });
  const c = await store.create({ ...visitor, status: 'approved' });
  const d = await store.create({ ...visitor, status: 'approved' });
  const pending = await store.create(visitor);
  const threads = publicThreads(await store.list(target), () => true);
  const likes = { [a.id]: ['1', '2', '3'], [b.id]: ['1', '2'], [c.id]: ['1', '2', '3'], [pending.id]: ['1', '2', '3', '4'] };
  expect(sortCommentThreads(threads, likes, false).map(({ entry }) => entry.id)).toEqual([c.id, a.id, pending.id, d.id, b.id]);
  expect(sortCommentThreads(threads, likes, true).map(({ entry }) => entry.id)).toEqual([c.id, a.id, b.id, pending.id, d.id]);
});

it('默认禁用评论，兼容旧开关，关闭后移除公开路由和菜单', () => {
  const implicit = siteSchema.parse(config);
  expect(moduleForPath('/comments/submit')).toBe('comments');
  expect(moduleForPath('/comments/guestbook')).toBe('comments');
  expect(enabledModules(moduleFlags(implicit)).has('comments')).toBe(false);
  const legacy = siteSchema.parse({ ...config, comment: { enabled: true } });
  expect(navFor(legacy).map((entry) => entry.href)).toContain('/comments/guestbook');
  expect(navFor({ ...legacy, modules: { ...legacy.modules, comments: false } }).map((entry) => entry.href))
    .not.toContain('/comments/guestbook');
});

it('发布状态、内容模块和单篇评论偏好共同决定提交条件', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify({ ...config, modules: { comments: true } }));
  const repo = new ContentRepo(dir);
  await repo.load();
  const runtime = { repo } as Runtime;
  const item = await repo.create('page', { title: '关于', slug: 'about', body: '', draft: true, comments: 'show' });
  expect(publicCommentTarget(runtime, item.id)).toBeNull();
  await repo.update('page', item.id, { draft: false });
  expect(publicCommentTarget(runtime, item.id)?.href).toBe('/about.html');
  await repo.update('page', item.id, { comments: 'hide' });
  expect(publicCommentTarget(runtime, item.id)).toBeNull();
  await repo.update('page', item.id, { comments: 'show' });
  await repo.updateSite((site) => ({ modules: { ...site.modules, pages: false } }));
  expect(publicCommentTarget(runtime, item.id)).toBeNull();
  expect(publicCommentTarget(runtime, 'guestbook')?.href).toBe('/comments/guestbook');
  await repo.updateSite((site) => ({ modules: { ...site.modules, comments: false } }));
  expect(publicCommentTarget(runtime, 'guestbook')).toBeNull();
});

it('原评论通过审核后才公开其博主回复，重新加载保留审核状态', async () => {
  const store = new CommentStore(dir);
  const pending = await store.create(visitor);
  const reply = await store.create({ ...visitor, role: 'owner', status: 'approved', author: '博主',
    parent: pending.id, parentVersion: pending.etag, body: '欢迎' });
  expect(publicThreads(await store.list(target))).toEqual([]);
  const approved = await store.moderate(target, pending.id, pending.etag, 'approved');
  await expect(store.moderate(target, pending.id, pending.etag, 'spam')).rejects.toMatchObject({ status: 412 });
  const reopened = new CommentStore(dir);
  expect(publicThreads(await reopened.list(target))).toEqual([{ entry: approved, replies: [reply] }]);
  await reopened.moderate(target, pending.id, approved.etag, 'removed');
  expect(publicThreads(await reopened.list(target))).toEqual([]);
  expect((await reopened.collect()).entries).toHaveLength(2);
});

it('忽略损坏评论，符号链接目标不影响其他内容评论', async () => {
  const store = new CommentStore(dir);
  const good = await store.create(visitor);
  const root = join(dir, 'comments');
  const brokenTarget = 'moment_01JZ8Y4A1B2C3D4E5F6G7H8J9K';
  const external = join(dir, 'other');
  await mkdir(external);
  await symlink(external, join(root, brokenTarget));
  await writeFile(join(root, target, 'wrong-id.md'), 'bad');
  const reopened = new CommentStore(dir);
  expect((await reopened.collect()).skipped).toBe(2);
  await expect(reopened.create({ ...visitor, target: brokenTarget })).rejects.toThrow();
  expect(await reopened.list(target)).toEqual([good]);
});

it('待审评论仅发评论的浏览器可见和撤回，旧评论与相同昵称无法认领', async () => {
  const store = new CommentStore(dir);
  const token = newCommentOwnerToken();
  const other = newCommentOwnerToken();
  const pending = await store.create({ ...visitor, ownerToken: token });
  const legacy = await store.create(visitor);
  const entries = await new CommentStore(dir).list(target);
  const view = (browser: string) => publicThreads(entries, (entry) => ownsComment(entry, browser, false));

  expect(view(token).map(({ entry }) => entry.id)).toEqual([pending.id]);
  expect(view(other)).toEqual([]);
  expect(publicThreads(entries)).toEqual([]);
  expect(commentRemovalCsrf(token, target, pending.id)).not.toBe(commentRemovalCsrf(token, target, legacy.id));
  await expect(store.removeByAuthor(target, pending.id, other, false)).rejects.toMatchObject({ status: 404 });
  await expect(store.removeByAuthor(target, legacy.id, token, false)).rejects.toMatchObject({ status: 404 });
  await store.removeByAuthor(target, pending.id, token, false);
  await store.removeByAuthor(target, pending.id, token, false);

  const withdrawn = (await store.list(target)).find((entry) => entry.id === pending.id)!;
  expect(withdrawn).toMatchObject({ status: 'removed', authorDeletion: 'private', body: '该评论已删除' });
  await expect(store.moderate(target, pending.id, pending.etag, 'approved')).rejects.toMatchObject({ status: 412 });
  await expect(store.moderate(target, pending.id, withdrawn.etag, 'approved')).rejects.toMatchObject({ status: 404 });
});

it('删除公开主评论保留其公开回复，撤回待审主评论不会公开它的回复', async () => {
  const store = new CommentStore(dir);
  const token = newCommentOwnerToken();
  const published = await store.create({ ...visitor, status: 'approved', ownerToken: token });
  const pending = await store.create({ ...visitor, ownerToken: token });
  const publicReply = await store.create({ ...visitor, parent: published.id, role: 'owner', status: 'approved' });
  await store.create({ ...visitor, parent: pending.id, role: 'owner', status: 'approved' });
  await store.removeByAuthor(target, published.id, token, false);
  await store.removeByAuthor(target, pending.id, token, false);

  const visible = publicThreads(await new CommentStore(dir).list(target));
  expect(visible).toHaveLength(1);
  expect(visible[0]?.entry).toMatchObject({ id: published.id, body: '该评论已删除' });
  expect(visible[0]?.replies).toEqual([publicReply]);
  await expect(store.create({ ...visitor, parent: publicReply.id })).resolves.toMatchObject({ parent: published.id });
});

it('评论 Markdown 保留强调和代码，拒绝 HTML 与外部资源标签', () => {
  const html = renderComment('**粗体**\n`正文`\n<script>alert(1)</script>\n![像素](https://example.com/image.png)');
  expect(html).toContain('<strong>粗体</strong>');
  expect(html).toContain('<code>正文</code>');
  expect(html).not.toMatch(/<(img|script)\b/iu);
});
