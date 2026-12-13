import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { friendApplicationCheckSchema, friendApplicationSchema, friendLinkSchema } from '../src/schema/friend-links';
import { findFriendPages, hasFriendBacklink, hasMixSpaceBacklink } from '../src/services/friend-link-check';
import { defaultFriendProfile, DuplicateFriendApplication, friendEditVersion, friendEtag, friendId, FriendLinks, resolveOwnFriendProfile } from '../src/services/friend-links';
import { ContentRepo } from '../src/store/repo';

const blog = {
  title: '朋友的小站', url: 'https://friend.example/', description: '记录生活',
  avatar: 'https://friend.example/logo.png', placement: 'home' as const, backlink: 'https://friend.example/',
};
const own = 'https://liuyude.com';
const remote = new URL(blog.url);

it('requires an on-site verification URL and a real homepage for homepage exchanges', () => {
  expect(friendApplicationSchema.safeParse(blog).success).toBe(true);
  for (const backlink of ['https://somewhere.example/', 'https://friend.example/links', 'https://friend.example/?q=links', 'https://friend.example:8080/']) {
    expect(friendApplicationSchema.safeParse({ ...blog, backlink }).success).toBe(false);
  }
  expect(friendApplicationSchema.safeParse({ ...blog, placement: 'page', backlink: 'https://friend.example/links' }).success).toBe(true);
});

it('uses the blog address as the fixed homepage backlink in both checking and applying', () => {
  const { url, placement, backlink } = blog;
  for (const { schema, fields } of [
    { schema: friendApplicationSchema, fields: blog },
    { schema: friendApplicationCheckSchema, fields: { url, placement, backlink } },
  ]) {
    const root = 'https://friend.example';
    expect(schema.parse({ ...fields, url: root }).backlink).toBe(root);
    for (const suffix of ['/blog', '/blog/..', '//', '?source=links', '#links']) {
      expect(schema.safeParse({ ...fields, url: root + suffix }).success).toBe(false);
    }
    for (const other of ['http://friend.example/', 'https://www.friend.example/', root + '/links']) {
      expect(schema.safeParse({ ...fields, backlink: other }).success).toBe(false);
    }
  }
});

it('verifies homepage anchors without counting matching text, comments, scripts or lookalike hosts', () => {
  expect(hasFriendBacklink('<a href="//www.liuyude.com/">友链</a>', remote, own)).toBe(true);
  expect(hasFriendBacklink('<base href="https://liuyude.com/"><a href="/">友链</a>', remote, own)).toBe(true);
  for (const html of [
    '<p>https://liuyude.com</p>',
    '<!-- <a href="https://liuyude.com">注释</a> -->',
    '<script>const code = \'<a href="https://liuyude.com">友链</a>\';</script>',
    '<section class="comment-list"><a href="https://liuyude.com">访客留言</a></section>',
    '<template><a href="https://liuyude.com">模板</a></template>',
    '<a href="https://liuyude.com.friend.example/">其他地址</a>',
    '<a href="https://liuyude.com/links.html">本站内页</a>',
  ]) expect(hasFriendBacklink(html, remote, own)).toBe(false);
});

it('recognizes only visible and approved links in the Mix Space friends feed', () => {
  const entry = { url: own, state: 0, hide: false };
  expect(hasMixSpaceBacklink({ data: [entry] }, own)).toBe(true);
  expect(hasMixSpaceBacklink({ data: [{ ...entry, hide: true }, { ...entry, state: 1 },
    { ...entry, url: 'https://liuyude.com.example/' }] }, own)).toBe(false);
  expect(() => hasMixSpaceBacklink({ data: {} }, own)).toThrow('无法识别的数据');
});

it('shares the moderation rules and persists referral sorting across restarts', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-test-friends-'));
  try {
    await writeFile(path.join(dir, 'site.yml'), 'title: 测试博客\nurl: https://local.example/\ntimezone: Asia/Shanghai\nmodules: {}\n');
    const repo = new ContentRepo(dir);
    await repo.load();
    const seed = friendLinkSchema.parse({ url: 'https://another.example/', title: '另一个小站' });
    await repo.updateSite((site) => ({ links: [seed], modules: { ...site.modules, links: true } }));
    let found = false;
    const links = new FriendLinks(repo, dir, async () => found ? { ok: true } : { ok: false, note: '未找到本站链接' });
    const check = { url: blog.url, placement: blog.placement, backlink: blog.backlink };
    expect(await links.checkApplication(check)).toMatchObject({ ok: false });
    expect(repo.site().links).toHaveLength(1);
    const [first, duplicate] = await Promise.allSettled([links.apply(blog), links.apply(blog)]);
    expect(first.status).toBe('fulfilled');
    if (first.status !== 'fulfilled') throw first.reason;
    expect(duplicate).toMatchObject({ status: 'rejected', reason: expect.any(DuplicateFriendApplication) });
    const application = first.value;
    expect(application.status).toBe('pending');
    await expect(links.apply({ ...blog, title: '不同资料' })).rejects.toMatchObject({ code: 'conflict' });
    const id = friendId(application);
    const pending = () => repo.site().links.find((link) => friendId(link) === id)!;
    const etag = friendEtag(pending());
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/u);
    await expect(links.moderate(id, etag, 'approve')).rejects.toMatchObject({ code: 'validation_error' });
    expect(pending().status).toBe('pending');
    await expect(links.moderate(id, etag, 'approve')).rejects.toMatchObject({ code: 'precondition_failed' });
    found = true;
    expect(await links.checkApplication(check)).toMatchObject({ ok: true });
    await expect(links.apply(blog)).rejects.toBeInstanceOf(DuplicateFriendApplication);
    const published = await links.moderate(id, friendEtag(pending()), 'approve');
    expect(published).toMatchObject({ id, status: 'approved', placement: 'home' });
    await expect(links.apply(blog)).rejects.toMatchObject({ code: 'conflict' });
    const fresh = { ...blog, url: 'https://fresh.example/', backlink: 'https://fresh.example/' };
    expect(await links.apply(fresh)).toMatchObject({ status: 'approved' });
    found = false;
    const manual = await links.apply({ ...blog, url: 'https://manual.example/', backlink: 'https://manual.example/' });
    expect(await links.moderate(friendId(manual), friendEtag(manual), 'approve-manual')).toMatchObject({ status: 'approved' });
    links.recordVisit(seed.url, 100);
    links.recordVisit(blog.url, 200);
    links.recordVisit('https://invalid.example/', 300);
    expect(links.sorted(repo.site().links)[0]?.url).toBe(blog.url);
    links.recordVisit(seed.url, 400);
    links.recordVisit(fresh.url, 250);
    const page = friendLinkSchema.parse({ url: 'https://page.example/', title: '内页' });
    const mixed = [page, ...repo.site().links];
    const order = [fresh.url, blog.url, manual.url, seed.url, page.url];
    expect(links.sorted(mixed).map(link => link.url)).toEqual(order);
    expect(links.homePreview(mixed, 4).map(link => link.url)).toEqual(order.slice(0, 4));
    expect(links.homePreview(mixed, 0).map(link => link.url)).toEqual(order.slice(0, 3));
    await links.flush();
    const restored = new FriendLinks(repo, dir);
    await restored.loadVisits();
    expect(restored.sorted(mixed).map(link => link.url)).toEqual(order);
    expect(restored.visitCount(friendId(seed))).toBe(2);
    expect(restored.visitCount(id)).toBe(1);
    await writeFile(path.join(dir, 'friend-visits.json'), JSON.stringify([[id, 500]]));
    await restored.loadVisits();
    expect(restored.sorted(repo.site().links)[0]?.url).toBe(blog.url);
    expect(restored.visitCount(id)).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


it('discovers only links to on-site friend pages and ignores query URLs', () => {
  expect(findFriendPages([
    '<a href="/friends/">朋友</a>',
    '<a href="/directory" aria-label="友链"></a>',
    '<a href="/links?next=evil">友链</a>',
    '<a href="https://other.example/links">友链</a>',
    '<a href="/posts/">文章</a>',
  ].join(''), remote)).toEqual(['https://friend.example/friends/', 'https://friend.example/directory']);
});

it('records scan results separately from publication and allows overrides without a remote check', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-test-friend-scan-'));
  try {
    await writeFile(path.join(dir, 'site.yml'), 'title: 测试博客\nurl: https://local.example/\ntimezone: UTC\nmodules: { links: true }\n');
    const repo = new ContentRepo(dir);
    await repo.load();
    const entry = friendLinkSchema.parse(blog);
    const nextEntry = friendLinkSchema.parse({ ...blog, title: '另一个站点', url: 'https://next.example/', backlink: 'https://next.example/' });
    const id = friendId(entry);
    await repo.updateSite({ links: [entry, nextEntry] });

    let finish!: () => void;
    let finishNext!: () => void;
    const blocked = new Promise<void>((resolve) => { finish = resolve; });
    const secondBlocked = new Promise<void>((resolve) => { finishNext = resolve; });
    let found = false;
    let checks = 0;
    const links = new FriendLinks(repo, dir, async (link, _own, mode) => {
      checks += 1;
      if (mode === 'availability') return { ok: true };
      await blocked;
      if (link.url === nextEntry.url) await secondBlocked;
      return found ? { ok: true } : { ok: false, fault: 'backlink', unavailable: true, note: '对方返回 HTTP 403' };
    });
    const current = () => repo.site().links[0]!;
    const version = friendEditVersion(current());
    const full = links.scan();
    expect(links.scan()).toBe(full);
    await vi.waitFor(() => expect(links.checkProgress()).toMatchObject({ running: true, total: 2, completed: 0, current: { title: entry.title } }));
    finish();
    await vi.waitFor(() => expect(links.checkProgress()).toMatchObject({ running: true, completed: 1, current: { title: nextEntry.title } }));
    finishNext();
    await full;
    expect(links.checkProgress()).toMatchObject({ running: false, completed: 2, issues: 2 });
    expect(current()).toMatchObject({ status: 'approved', note: '对方返回 HTTP 403' });
    expect(friendEditVersion(current())).toBe(version);

    const abnormal = await links.moderate(id, version, 'set-status', 'abnormal');
    expect(abnormal).toMatchObject({ status: 'abnormal', note: '对方返回 HTTP 403' });
    found = true;
    await links.scan();
    expect(current()).toMatchObject({ status: 'abnormal', note: '已找到本站反链' });
    const expired = await links.moderate(id, friendEditVersion(abnormal), 'set-status', 'expired');
    expect(expired.status).toBe('expired');
    const report = await links.moderate(id, friendEditVersion(expired), 'check');
    expect(report).toMatchObject({ status: 'expired', note: '已找到本站反链' });
    const available = await links.moderate(id, friendEditVersion(expired), 'check-access');
    expect(available).toMatchObject({ status: 'expired', note: '已找到本站反链', availability: { state: 'reachable', note: '网站可访问' } });
    const published = await links.moderate(id, friendEditVersion(expired), 'set-status', 'approved');
    expect(published.status).toBe('approved');
    expect(checks).toBe(6);
    await expect(links.moderate(id, friendEditVersion(abnormal), 'expire')).rejects.toMatchObject({ code: 'precondition_failed' });
    await links.moderate(id, friendEditVersion(published), 'remove');
    expect(repo.site().links.map(friendId)).toEqual([friendId(nextEntry)]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('manually creates collections and keeps identity and concurrency protection when editing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-test-friend-edit-'));
  try {
    await writeFile(path.join(dir, 'site.yml'), 'title: 测试博客\nurl: https://local.example/\ntimezone: UTC\nmodules: { links: true }\n');
    const repo = new ContentRepo(dir);
    await repo.load();
    const links = new FriendLinks(repo, dir);
    const collection = { title: '站点收藏', url: 'https://collection.example/', group: '网站收藏' };
    const added = (await links.save(collection)).links[0]!;
    expect(added).toMatchObject({ status: 'approved', group: '网站收藏', avatar: '', placement: 'page' });
    const edit = { id: friendId(added), etag: friendEtag(added) };
    const revised = { ...collection, title: '修改收藏', url: 'https://updated.example/', avatar: 'https://updated.example/logo.png' };
    const updated = (await links.save(revised, edit)).links[0]!;
    expect(updated).toMatchObject(revised);
    expect(friendId(updated)).toBe(edit.id);
    await expect(links.save(collection, edit)).rejects.toMatchObject({ code: 'precondition_failed' });
    await expect(links.save(revised)).rejects.toMatchObject({ code: 'conflict' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('本站友链信息默认获取站点名称与 /logo，且博客地址始终锁定复用 Melos 站点地址', () => {
  const baseSite = {
    title: '慧行说-保持热爱，无限进步',
    url: 'https://liuyude.com/',
    description: '保持热爱，无限进步',
    friendLinks: {},
  };
  expect(defaultFriendProfile(baseSite)).toEqual({
    title: '慧行说-保持热爱，无限进步',
    url: 'https://liuyude.com',
    avatar: 'https://liuyude.com/logo',
    description: '保持热爱，无限进步',
  });
  expect(resolveOwnFriendProfile(baseSite)).toBeUndefined();

  const resolved = resolveOwnFriendProfile({
    ...baseSite,
    friendLinks: {
      profile: {
        title: '自定义站名',
        url: 'https://old-domain.example',
        avatar: 'https://liuyude.com/custom-logo.png',
        description: '自定义简介',
      },
    },
  });
  expect(resolved).toEqual({
    title: '自定义站名',
    url: 'https://liuyude.com',
    avatar: 'https://liuyude.com/custom-logo.png',
    description: '自定义简介',
  });
});
