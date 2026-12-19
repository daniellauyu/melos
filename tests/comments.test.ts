import { mkdtemp, rm, symlink, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { enabledModules, moduleFlags, moduleForPath } from '../src/modules/registry';
import { siteSchema } from '../src/schema';
import { describeCommentTarget, publicCommentTarget, publicThreads, renderComment, sortCommentThreads } from '../src/services/comments';
import { recentPublicComments } from '../src/services/recent-comments';
import { navFor } from '../src/services/view';
import type { Runtime } from '../src/services/runtime';
import { CommentStore } from '../src/store/comments';
import { ContentRepo } from '../src/store/repo';
import { Operations } from '../src/store/operations';
import { commentRemovalCsrf, newCommentOwnerToken, ownsComment } from '../src/utils/comment-ownership';
import { commentPage, commentPageLinks, locateComment } from '../src/utils/comment-pagination';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'melos-comments-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const config = { title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: {} };
const target = 'post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W';
const visitor = { target, role: 'visitor', author: '读者', status: 'pending', body: '你好 **Melos**' } as const;

it('评论分页限制无效页码，长页码只显示首尾和附近页', () => {
  expect(commentPage('999', 7)).toBe(7);
  expect(commentPage('-2', 7)).toBe(1);
  expect(commentPage('2.5', 7)).toBe(1);
  expect(commentPageLinks(1, 4)).toEqual([1, 2, 3, 4]);
  expect(commentPageLinks(5, 11)).toEqual([1, 'gap', 4, 5, 6, 'gap', 11]);
});

it('根据当前可见评论的排序定位主评论及跨页回复', () => {
  const threads = [
    { entry: { id: 'a' }, replies: [] },
    { entry: { id: 'b' }, replies: ['r1', 'r2', 'r3'].map((id) => ({ id })) },
  ];
  expect(locateComment(threads, 'r3', 1, 2)).toEqual({ page: 2, thread: 'b', replyPage: 2 });
  expect(locateComment(threads, 'b', 1, 2)).toEqual({ page: 2, thread: 'b', replyPage: 1 });
  expect(locateComment(threads, 'missing', 1, 2)).toBeUndefined();
});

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
  await expect(reopened.setCommentLike(target, entry.id, voter, false)).resolves.toEqual({ liked: false, count: 1, ownerLiked: false });
  await expect(reopened.setCommentLike(target, entry.id, voter, false)).resolves.toEqual({ liked: false, count: 1, ownerLiked: false });
});

it('博主点赞跨浏览器保持独立状态，游客不能取消博主的点赞', async () => {
  const entry = await new CommentStore(dir).create({ ...visitor, status: 'approved' });
  const ops = new Operations(dir);
  const ownerBrowser = newCommentOwnerToken();
  const otherBrowser = newCommentOwnerToken();

  await ops.setCommentLike(target, entry.id, ownerBrowser, true);
  await expect(ops.setCommentLike(target, entry.id, ownerBrowser, true, true))
    .resolves.toEqual({ liked: true, count: 1, ownerLiked: true });
  await expect(new Operations(dir).setCommentLike(target, entry.id, otherBrowser, true, true))
    .resolves.toEqual({ liked: true, count: 1, ownerLiked: true });
  await expect(ops.setCommentLike(target, entry.id, otherBrowser, true))
    .resolves.toEqual({ liked: true, count: 2, ownerLiked: true });
  await expect(ops.setCommentLike(target, entry.id, ownerBrowser, false))
    .resolves.toEqual({ liked: false, count: 2, ownerLiked: true });
  await expect(ops.setCommentLike(target, entry.id, otherBrowser, false, true))
    .resolves.toEqual({ liked: false, count: 1, ownerLiked: false });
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

it('自定义页面改名后按原页面 ID 保留评论，公开列表和后台目标仍各自指向该页面', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify({ ...config, modules: { comments: true } }));
  const repo = new ContentRepo(dir);
  await repo.load();
  const comments = new CommentStore(dir);
  const runtime = { repo, comments } as Runtime;
  const page = await repo.create('page', { title: '原页面', slug: 'old-page', body: '', draft: false });
  const approved = await comments.create({ ...visitor, target: page.id, status: 'approved' });
  const pending = await comments.create({ ...visitor, target: page.id });
  const guestbook = await comments.create({ ...visitor, target: 'guestbook', status: 'approved' });
  await repo.update('page', page.id, { title: '新页面', slug: 'new-page' });

  const pageComments = await comments.list(page.id);
  expect(publicThreads(pageComments).map(({ entry }) => entry.id)).toEqual([approved.id]);
  expect(pageComments.map(({ id }) => id)).toEqual(expect.arrayContaining([approved.id, pending.id]));
  expect((await comments.list('guestbook')).map(({ id }) => id)).toEqual([guestbook.id]);
  expect(describeCommentTarget(runtime, page.id)).toMatchObject({ title: '新页面', href: '/new-page.html' });
});

it('回复并公开审核整条待审分支，重复提交不会新增回复', async () => {
  const store = new CommentStore(dir);
  const root = await store.create({ ...visitor, status: 'approved' });
  const pending = await store.create({ ...visitor, parent: root.id });
  const draftReply = await store.create({ ...visitor, role: 'owner', status: 'approved',
    parent: pending.id, parentVersion: pending.etag, body: '先保存' });
  expect(publicThreads(await store.list(target))[0]?.replies).toEqual([]);

  const input = { ...visitor, role: 'owner', status: 'approved', parent: pending.id,
    parentVersion: pending.etag, body: '回复并公开', approveParent: true } as const;
  const reply = await store.create(input);
  await expect(store.create(input)).rejects.toMatchObject({ status: 412 });
  const threads = publicThreads(await new CommentStore(dir).list(target));
  expect(threads[0]?.replies.map(({ id }) => id)).toEqual([pending.id, draftReply.id, reply.id]);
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

it('首页最近评论按时间取公开内容，隐藏审核中、已关闭和草稿内容', async () => {
  await writeFile(join(dir, 'site.yml'), JSON.stringify({ ...config, modules: { comments: true } }));
  const repo = new ContentRepo(dir);
  await repo.load();
  let now = Date.now();
  const comments = new CommentStore(dir, () => now++);
  const rt = { repo, comments, trustProxy: false } as Runtime;
  const createPost = (slug: string, draft = false) => repo.create('post', { title: slug, slug, body: '', draft });
  const published = await createPost('public');
  const closed = await createPost('closed');
  await repo.update('post', closed.id, { comments: 'hide' });
  const draft = await createPost('draft', true);
  const first = await comments.create({ ...visitor, target: published.id, status: 'approved' });
  const reply = await comments.create({ ...visitor, target: published.id, status: 'approved', role: 'owner', parent: first.id, body: '[链接](https://example.test/)' });
  const pending = await comments.create({ ...visitor, target: published.id });
  await comments.create({ ...visitor, target: published.id, status: 'approved', parent: pending.id, role: 'owner' });
  await comments.create({ ...visitor, target: draft.id, status: 'approved' });
  await comments.create({ ...visitor, target: closed.id, status: 'approved' });
  const site = repo.site();
  const request = new Request('http://localhost:3000/');
  const list = await recentPublicComments(rt, { ...site, aside: { ...site.aside, recentCommentsCount: 1 } }, request, '127.0.0.1');
  expect(list).toMatchObject([{
    href: `/archives/public.html?ci=${reply.id}#${reply.id}`, excerpt: '链接', targetTitle: 'public', createdAt: reply.createdAt,
    badges: [{ kind: 'owner', label: '博主' }],
  }]);
  expect(await recentPublicComments(rt, site, request, '127.0.0.1')).toHaveLength(2);
  expect(await recentPublicComments(rt, { ...site, modules: { ...site.modules, comments: false } }, request, '127.0.0.1')).toEqual([]);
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

it('评论 Markdown 支持列表、引用和链接，并只显示允许域名的 HTTPS 图片', () => {
  const markdown = [
    '> 引用', '', '- 条目', '', '[链接](https://example.com/)', '',
    '![截图](<https://images.example.org/shot.png>)', '![外站](https://other.example.org/shot.png)',
    '![明文](http://images.example.org/plain.png)', '![内联](data:image/png;base64,abc)',
    '[脚本](javascript:alert%281%29)', '<img src="https://images.example.org/raw.png">',
  ].join('\n');
  const html = renderComment(markdown, ['images.example.org']);
  expect(html).toContain('<blockquote>');
  expect(html).toContain('<li>条目</li>');
  expect(html).toContain('rel="ugc nofollow noopener noreferrer"');
  expect(html.match(/<img\b/g)).toHaveLength(1);
  expect(html).toContain('src="https://images.example.org/shot.png"');
  expect(html).toContain('referrerpolicy="no-referrer"');
  expect(html).not.toContain('href="javascript:');
});

it('历史评论只允许恢复该条评论原有的外链图片', () => {
  const original = 'https://img.t.sinajs.cn/t4/appstyle/expression/ext/normal/e6/2018new_zan_org.png';
  const other = 'https://img.t.sinajs.cn/other.png';
  const body = `![赞](<${original}>) ![其他](<${other}>)`;
  expect(renderComment(body)).not.toContain('<img');
  const html = renderComment(body, [], [original]);
  expect(html.match(/<img\b/g)).toHaveLength(1);
  expect(html).toContain(`src="${original}"`);
  expect(html).toContain('class="cmt-legacy-emoji"');
  expect(html).not.toContain(other);
});

it('支持更新与清空已有评论的 authorUrl，并校验 ETag 与已删除保护', async () => {
  const store = new CommentStore(dir, () => Date.parse('2026-12-19T10:00:00Z'));
  const entry = await store.create({
    ...visitor,
    author: 'obaby',
    authorUrl: 'https://h4ck.org.cn',
    body: '历史评论测试',
    visitorKey: '0123456789abcdef',
    status: 'approved',
  });

  await expect(store.update(target, entry.id, '"wrong-etag"', { authorUrl: 'https://zhongxiaojie.cn/' }))
    .rejects.toMatchObject({ status: 412 });

  const updated = await store.update(target, entry.id, entry.etag, { authorUrl: 'https://zhongxiaojie.cn/' });
  expect(updated.authorUrl).toBe('https://zhongxiaojie.cn/');
  expect(updated.status).toBe('approved');
  expect(updated.etag).not.toBe(entry.etag);

  const cleared = await store.update(target, entry.id, updated.etag, { authorUrl: '' });
  expect(cleared.authorUrl).toBeUndefined();
});
