import { writeFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_COMMENT_LEVELS, siteSchema } from '../src/schema';
import {
  buildCravatarUrl,
  buildSiteFaviconUrl,
  DEFAULT_COMMENT_AVATAR,
  resolveCommentAvatar,
} from '../src/services/comment-avatar';
import { buildCommentAuthorStats, buildFriendCommentActivity, resolveCommentBadges } from '../src/services/comment-badges';
import { readCommentMetaMap, storeCommentMeta } from '../src/services/comment-meta';
import { publicThreads, resolveCommentAccess } from '../src/services/comments';
import type { Runtime } from '../src/services/runtime';
import { CommentStore, type CommentEntry } from '../src/store/comments';
import { ContentRepo } from '../src/store/repo';
import { formatRelativeTime, parseCommentClient, resolveCommentRegion } from '../src/utils/comment-env';
import { isRegionBlocked, resolveInitialCommentStatus } from '../src/utils/comment-regions';

const tempDirs: string[] = [];

async function makeStore() {
  const dir = await mkdtemp(join(tmpdir(), 'melos-cmt-enh-'));
  tempDirs.push(dir);
  return new CommentStore(dir);
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('comment client environment & region parsing', () => {
  it('parses macOS Chrome, Windows Edge, Android Chrome, iOS Safari, and Linux Firefox', () => {
    expect(
      parseCommentClient(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
      ),
    ).toEqual({ os: 'macOS 10.15', browser: 'Chrome 135', device: 'desktop' });

    expect(
      parseCommentClient(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0',
      ),
    ).toEqual({ os: 'Windows 10/11', browser: 'Edge 134', device: 'desktop' });

    expect(
      parseCommentClient(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36',
      ),
    ).toEqual({ os: 'Android 14', browser: 'Chrome 132', device: 'mobile' });

    expect(
      parseCommentClient(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ os: 'iOS 18', browser: 'Safari 18', device: 'mobile' });

    expect(
      parseCommentClient('Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toEqual({ os: 'Ubuntu', browser: 'Firefox 133', device: 'desktop' });
  });

  it('uses trusted geolocation headers and ignores browser language for region rules', () => {
    const cfReq = new Request('https://blog.example/comments/submit', {
      headers: { 'cf-ipcountry': 'CN', 'cf-region': 'Guangdong' },
    });
    expect(resolveCommentRegion(cfReq, '203.0.113.1', true)).toEqual({
      region: '中国 · Guangdong',
      countryCode: 'CN',
      province: 'Guangdong',
      city: '',
    });

    expect(resolveCommentRegion(cfReq, '203.0.113.1', false)).toEqual({
      region: '未知地区',
      countryCode: '',
      province: '',
      city: '',
    });

    const localCnReq = new Request('https://blog.example/comments/submit', {
      headers: { 'accept-language': 'zh-CN,zh;q=0.9' },
    });
    expect(resolveCommentRegion(localCnReq, '127.0.0.1', true)).toEqual({
      region: '局域网',
      countryCode: '',
      province: '',
      city: '',
    });

    const localUnknownReq = new Request('https://blog.example/comments/submit');
    expect(resolveCommentRegion(localUnknownReq, '192.168.1.10', false)).toEqual({
      region: '局域网',
      countryCode: '',
      province: '',
      city: '',
    });
  });

  it('stores raw commenter IP and region privately in stateDir for admin inspection', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'melos-cmt-meta-'));
    tempDirs.push(stateDir);
    const rt = { paths: { stateDir } } as unknown as Runtime;
    const id = 'comment_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    await storeCommentMeta(rt, id, { ip: '::ffff:172.18.0.1', region: '中国 · 广东', countryCode: 'CN' });
    const map = await readCommentMetaMap(rt, [id, 'comment_01ARZ3NDEKTSV4RRFFQ69G5FAW']);
    expect(map.get(id)).toMatchObject({
      ip: '172.18.0.1',
      region: '中国 · 广东',
      countryCode: 'CN',
    });
    expect(map.has('comment_01ARZ3NDEKTSV4RRFFQ69G5FAW')).toBe(false);
  });

  it('formats relative time concisely', () => {
    const now = Date.parse('2026-12-09T12:00:00.000Z');
    expect(formatRelativeTime('2026-12-09T11:59:40.000Z', 'Asia/Shanghai', now)).toBe('刚刚');
    expect(formatRelativeTime('2026-12-09T11:45:00.000Z', 'Asia/Shanghai', now)).toBe('15分钟前');
    expect(formatRelativeTime('2026-12-09T09:00:00.000Z', 'Asia/Shanghai', now)).toBe('3小时前');
    expect(formatRelativeTime('2026-12-06T12:00:00.000Z', 'Asia/Shanghai', now)).toBe('3天前');
  });
});

describe('multi-level threaded replies (盖楼)', () => {
  it('flattens visitor & owner nested replies under the root comment while preserving replyTo metadata', async () => {
    const store = await makeStore();
    const target = 'guestbook';

    const root = await store.create({
      target,
      role: 'visitor',
      author: 'acevs',
      body: '看完长文的人都是人才。',
      status: 'approved',
      os: 'Windows 10/11',
      browser: 'Edge 134',
      region: '中国 · 广东',
      countryCode: 'CN',
    });

    const ownerReply = await store.create({
      target,
      parent: root.id,
      role: 'owner',
      author: 'Vind',
      body: '一百字太短，我的设定是2000-3000字。',
      status: 'approved',
    });

    // 访客回复楼中楼里的博主回复，应自动归并到 root.id 下，但 replyToId/replyToAuthor 指向 ownerReply
    const nestedVisitorReply = await store.create({
      target,
      parent: ownerReply.id,
      role: 'visitor',
      author: 'J.sky',
      authorUrl: 'https://jsky.example.com',
      body: '我可没说没人看啊，我是想看博主日常更新。',
      status: 'approved',
    });

    const nestedOwnerReply = await store.create({
      target,
      parent: nestedVisitorReply.id,
      role: 'owner',
      author: 'Vind',
      body: 'RSS 是一个入口，有空会持续写下去。',
      status: 'approved',
    });

    expect(ownerReply.parent).toBe(root.id);
    expect(ownerReply.replyToId).toBe(root.id);
    expect(ownerReply.replyToAuthor).toBe('acevs');

    expect(nestedVisitorReply.parent).toBe(root.id);
    expect(nestedVisitorReply.replyToId).toBe(ownerReply.id);
    expect(nestedVisitorReply.replyToAuthor).toBe('Vind');

    expect(nestedOwnerReply.parent).toBe(root.id);
    expect(nestedOwnerReply.replyToId).toBe(nestedVisitorReply.id);
    expect(nestedOwnerReply.replyToAuthor).toBe('J.sky');

    const threads = publicThreads(await store.list(target));
    expect(threads).toHaveLength(1);
    expect(threads[0]?.entry.id).toBe(root.id);
    expect(threads[0]?.replies.map((r) => [r.author, r.replyToAuthor])).toEqual([
      ['Vind', 'acevs'],
      ['J.sky', 'Vind'],
      ['Vind', 'J.sky'],
    ]);
  });
});

describe('comment badge & progressive level system', () => {
  const baseSite = siteSchema.parse({
    title: 'Melos',
    url: 'https://melos.example',
    timezone: 'Asia/Shanghai',
    theme: 'aria',
    modules: {},
    links: [{ title: '老友记', url: 'https://www.friend.dev/', avatar: 'https://friend.dev/a.png', description: '' }],
    comment: {
      ownerBadgeText: '站长',
      ownerBadgeColor: '#d4a15f',
      friendBadgeEnabled: true,
      friendBadgeText: '友链',
      friendBadgeColor: '#34d399',
      levelBadgeEnabled: true,
      levelRules: DEFAULT_COMMENT_LEVELS,
      customBadges: [{ match: 'J.sky', label: '特邀作者', style: 'gold' }],
    },
  });

  function makeEntry(overrides: Partial<CommentEntry>): CommentEntry {
    return {
      id: 'comment_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      target: 'guestbook',
      author: '访客',
      role: 'visitor',
      status: 'approved',
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
      body: 'hi',
      etag: '"1"',
      ...overrides,
    };
  }

  it('awards custom owner badge to owner comments', () => {
    const stats = buildCommentAuthorStats([], baseSite);
    const badges = resolveCommentBadges({ role: 'owner', author: '站长' }, baseSite, stats);
    expect(badges).toHaveLength(1);
    expect(badges[0]).toMatchObject({ kind: 'owner', label: '站长', color: '#d4a15f' });
  });

  it('保留已审核友链的首页或内页标识，网址优先于同名匹配', () => {
    const home = { ...baseSite.links[0]!, placement: 'home' as const };
    const page = { ...home, title: '内页访客', url: 'https://inner.example', placement: 'page' as const };
    const stats = buildCommentAuthorStats([], { links: [home, page] });
    const guest = makeEntry({ author: page.title, authorUrl: home.url });
    const find = (entry: CommentEntry) => resolveCommentBadges(entry, baseSite, stats).find(b => b.kind === 'friend');
    expect(find(guest)?.friendPlacement).toBe('home');
    expect(find(makeEntry({ author: page.title }))?.friendPlacement).toBe('page');
    expect(find(makeEntry({ author: '其他访客' }))).toBeUndefined();
    expect(find({ ...guest, role: 'owner' })).toBeUndefined();
    const disabled = { ...baseSite, comment: { ...baseSite.comment, friendBadgeEnabled: false } };
    expect(resolveCommentBadges(guest, disabled, stats).some(b => b.kind === 'friend')).toBe(false);
    const pending = buildCommentAuthorStats([], { links: [{ ...home, status: 'pending' }] });
    expect(resolveCommentBadges(guest, baseSite, pending).some(b => b.kind === 'friend')).toBe(false);
  });

  it('counts approved friend comments by domain or name and keeps the latest badge identity', () => {
    const friend = baseSite.links[0]!;
    const first = makeEntry({ author: friend.title });
    const latest = makeEntry({ author: '新昵称', authorUrl: 'https://www.friend.dev/about', createdAt: '2026-12-10T10:00:00.000Z' });
    const entries = [latest, first, { ...latest, status: 'pending' as const },
      { ...latest, role: 'owner' as const }, { ...latest, authorDeletion: 'public' as const }];
    const activity = buildFriendCommentActivity(entries, { links: [{ ...friend, status: 'expired' }] });
    expect(activity.get(friend.url)).toEqual({ count: 2, latest });
  });

  it('awards first-visit Lv.1 badge and levels up across all 6 tiers by comment count', () => {
    const counts = [1, 2, 5, 10, 20, 50];
    const expectedLabels = ['初遇', '心鸣', '凝音', '蕴韵', '清商', '知音'];
    const expectedStyles = ['sprout', 'amber', 'azure', 'violet', 'crimson', 'mythic'];

    for (let i = 0; i < counts.length; i++) {
      const n = counts[i]!;
      const allApproved = Array.from({ length: n }, () => makeEntry({ author: '读者甲', visitorKey: 'aaaaaaaaaaaaaaaa' }));
      const stats = buildCommentAuthorStats(allApproved, baseSite);
      const badges = resolveCommentBadges(
        { role: 'visitor', author: '读者甲', visitorKey: 'aaaaaaaaaaaaaaaa' },
        baseSite,
        stats,
      );
      const lvl = badges.find((b) => b.kind === 'level');
      expect(lvl).toMatchObject({
        label: expectedLabels[i],
        style: expectedStyles[i],
        tier: i + 1,
      });
    }
  });

  it('combines custom badge, friend-link domain match, and level badge cleanly', () => {
    const approved = Array.from({ length: 12 }, () =>
      makeEntry({ author: 'J.sky', authorUrl: 'https://friend.dev/about', visitorKey: 'bbbbbbbbbbbbbbbb' }),
    );
    const stats = buildCommentAuthorStats(approved, baseSite);
    const badges = resolveCommentBadges(
      { role: 'visitor', author: 'J.sky', authorUrl: 'https://friend.dev/about', visitorKey: 'bbbbbbbbbbbbbbbb' },
      baseSite,
      stats,
    );
    expect(badges.map((b) => [b.kind, b.label])).toEqual([
      ['custom', '特邀作者'],
      ['friend', '友链'],
      ['level', '蕴韵'],
    ]);
  });

  it('merges legacy comments without visitorKey for verified friend-link domains when computing level', () => {
    const legacy = Array.from({ length: 20 }, () =>
      makeEntry({ author: 'J.sky', authorUrl: 'https://friend.dev', visitorKey: undefined }),
    );
    const recent = Array.from({ length: 2 }, () =>
      makeEntry({ author: 'J.sky', authorUrl: 'https://friend.dev', visitorKey: 'cccccccccccccccc' }),
    );
    const stats = buildCommentAuthorStats([...legacy, ...recent], baseSite);
    const badges = resolveCommentBadges(
      { role: 'visitor', author: 'J.sky', authorUrl: 'https://friend.dev', visitorKey: 'cccccccccccccccc' },
      baseSite,
      stats,
    );
    const lvl = badges.find((b) => b.kind === 'level');
    expect(lvl).toMatchObject({ label: '清商', tier: 5 });
  });
});

describe('comment region blocking and site/post closed states', () => {
  it('matches blocked country and bilingual city/province rules accurately', () => {
    const rules = [
      { country: 'CN', city: '北京' },
      { country: 'CN', city: '广东' },
      { country: 'JP', city: '' },
    ];

    const beijingEn = resolveCommentRegion(
      new Request('https://blog.example/posts/a', {
        headers: { 'cf-ipcountry': 'CN', 'cf-ipcity': 'Beijing' },
      }),
      '203.0.113.10',
      true,
    );
    expect(isRegionBlocked(beijingEn, rules)).toBe(true);

    const beijingZh = resolveCommentRegion(
      new Request('https://blog.example/posts/a', {
        headers: { 'x-geoip-country-code': 'CN', 'x-geoip-city': encodeURIComponent('北京市') },
      }),
      '203.0.113.11',
      true,
    );
    expect(isRegionBlocked(beijingZh, rules)).toBe(true);

    const shenzhenInGd = resolveCommentRegion(
      new Request('https://blog.example/posts/a', {
        headers: { 'cf-ipcountry': 'CN', 'cf-region': 'Guangdong', 'cf-ipcity': 'Shenzhen' },
      }),
      '203.0.113.12',
      true,
    );
    expect(isRegionBlocked(shenzhenInGd, rules)).toBe(true);

    const shanghai = resolveCommentRegion(
      new Request('https://blog.example/posts/a', {
        headers: { 'cf-ipcountry': 'CN', 'cf-region': 'Shanghai', 'cf-ipcity': 'Shanghai' },
      }),
      '203.0.113.13',
      true,
    );
    expect(isRegionBlocked(shanghai, rules)).toBe(false);

    const osaka = resolveCommentRegion(
      new Request('https://blog.example/posts/a', {
        headers: { 'cf-ipcountry': 'JP', 'cf-ipcity': 'Osaka' },
      }),
      '203.0.113.14',
      true,
    );
    expect(isRegionBlocked(osaka, rules)).toBe(true);
  });

  it('resolves closed-all, closed-post, blocked-region, and open access states properly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'melos-cmt-access-'));
    tempDirs.push(dir);
    await writeFile(
      join(dir, 'site.yml'),
      JSON.stringify({
        title: 'Melos',
        url: 'https://melos.example',
        timezone: 'Asia/Shanghai',
        theme: 'aria',
        modules: { posts: true, comments: true },
        comment: {
          enabled: true,
          closedAll: false,
          closedAllMessage: '站长暂时关闭全站评论',
          closedPostMessage: '本文暂不开放讨论',
          blockedRegions: [{ country: 'CN', city: '北京' }],
          blockedRegionMessage: '根据当地法律法规，暂不支持评论功能。',
        },
      }),
    );
    const repo = new ContentRepo(dir);
    await repo.load();
    const openPost = await repo.create('post', { title: '开放文章', slug: 'open', body: 'hi', draft: false });
    const closedPost = await repo.create('post', {
      title: '关闭文章',
      slug: 'closed',
      body: 'hi',
      draft: false,
      comments: 'hide',
    });
    const draftClosedPost = await repo.create('post', {
      title: '草稿文章',
      slug: 'draft-closed',
      body: 'hi',
      draft: true,
      comments: 'hide',
    });
    const rt = { repo, trustProxy: true } as unknown as Runtime;

    const shReq = new Request('https://melos.example/posts/open', {
      headers: { 'cf-ipcountry': 'CN', 'cf-ipcity': 'Shanghai' },
    });
    const bjReq = new Request('https://melos.example/posts/open', {
      headers: { 'cf-ipcountry': 'CN', 'cf-ipcity': 'Beijing' },
    });

    expect(resolveCommentAccess(rt, openPost.id, shReq, '203.0.113.1').status).toBe('open');
    expect(resolveCommentAccess(rt, openPost.id, bjReq, '203.0.113.2')).toMatchObject({
      status: 'blocked-region',
      message: '根据当地法律法规，暂不支持评论功能。',
    });
    expect(resolveCommentAccess(rt, closedPost.id, shReq, '203.0.113.1')).toEqual({
      status: 'closed-post',
      message: '本文暂不开放讨论',
    });
    await repo.update('post', openPost.id, { comments: 'read-only' });
    expect(resolveCommentAccess(rt, openPost.id, shReq, '203.0.113.1')).toMatchObject({
      status: 'closed-post',
      meta: { href: '/archives/open.html' },
    });
    expect(resolveCommentAccess(rt, openPost.id, bjReq, '203.0.113.2').status).toBe('blocked-region');
    // 草稿文章始终返回 off，绝不泄露
    expect(resolveCommentAccess(rt, draftClosedPost.id, shReq, '203.0.113.1')).toEqual({ status: 'off' });

    // 开启整站关闭评论
    await repo.updateSite((s) => ({ comment: { ...s.comment, closedAll: true } }));
    expect(resolveCommentAccess(rt, openPost.id, shReq, '203.0.113.1')).toEqual({
      status: 'closed-all',
      message: '站长暂时关闭全站评论',
    });
    await repo.updateSite((s) => ({ comment: { ...s.comment, showWhenClosed: true } }));
    expect(resolveCommentAccess(rt, openPost.id, shReq, '203.0.113.1')).toMatchObject({
      status: 'closed-all',
      meta: { href: '/archives/open.html' },
    });
    expect(resolveCommentAccess(rt, closedPost.id, shReq, '203.0.113.1')).not.toHaveProperty('meta');
    expect(resolveCommentAccess(rt, 'guestbook', shReq, '203.0.113.1')).toMatchObject({
      status: 'closed-all',
      meta: { href: '/comments/guestbook' },
    });

    // 关闭 comments 模块后完全不渲染任何卡片
    await repo.updateSite((s) => ({ modules: { ...s.modules, comments: false }, comment: { ...s.comment, enabled: false } }));
    expect(resolveCommentAccess(rt, openPost.id, shReq, '203.0.113.1')).toEqual({ status: 'off' });
  });

  it('routes comments from configured auditRegions into pending queue while letting other regions publish directly', () => {
    const auditRules = [
      { country: 'CN', city: '上海' },
      { country: 'US', city: '' },
    ];
    const shanghai = resolveCommentRegion(
      new Request('https://melos.example/comments/submit', {
        headers: { 'cf-ipcountry': 'CN', 'cf-ipcity': 'Shanghai' },
      }),
      '203.0.113.21',
      true,
    );
    const shenzhen = resolveCommentRegion(
      new Request('https://melos.example/comments/submit', {
        headers: { 'cf-ipcountry': 'CN', 'cf-ipcity': 'Shenzhen' },
      }),
      '203.0.113.22',
      true,
    );
    const newYork = resolveCommentRegion(
      new Request('https://melos.example/comments/submit', {
        headers: { 'cf-ipcountry': 'US', 'cf-ipcity': 'New York' },
      }),
      '203.0.113.23',
      true,
    );

    // 全局免审时：命中 auditRegions 的访客进入 pending，未命中的直接 approved
    expect(resolveInitialCommentStatus(false, false, shanghai, auditRules)).toBe('pending');
    expect(resolveInitialCommentStatus(false, false, newYork, auditRules)).toBe('pending');
    expect(resolveInitialCommentStatus(false, false, shenzhen, auditRules)).toBe('approved');

    // 博主本人即使在审核地区也直接公开；开启全局审核时所有访客均进入 pending
    expect(resolveInitialCommentStatus(true, false, shanghai, auditRules)).toBe('approved');
    expect(resolveInitialCommentStatus(false, true, shenzhen, auditRules)).toBe('pending');
  });
});

describe('comment avatar resolution (site favicon, cravatar, and default fallback)', () => {
  const site = siteSchema.parse({
    title: 'Melos',
    url: 'https://melos.example',
    timezone: 'Asia/Shanghai',
    theme: 'aria',
    modules: { comments: true },
  });

  it('builds safe favicon URLs for public domains and rejects private/local hosts', () => {
    expect(buildSiteFaviconUrl('https://blog.example.com/about')).toBe(
      'https://favicon.im/blog.example.com?larger=true',
    );
    expect(
      buildSiteFaviconUrl('https://blog.example.com', 'https://www.google.com/s2/favicons?domain={domain}&sz=128'),
    ).toBe('https://www.google.com/s2/favicons?domain=blog.example.com&sz=128');
    expect(buildSiteFaviconUrl('http://127.0.0.1:3000')).toBe('');
    expect(buildSiteFaviconUrl('http://localhost/test')).toBe('');
  });

  it('resolves owner -> friend -> website favicon -> default avatar fallback cleanly', () => {
    expect(
      resolveCommentAvatar({
        entry: { role: 'owner', authorUrl: 'https://other.example' },
        site,
        ownerAvatar: 'https://cdn.example/owner.png',
      }),
    ).toEqual({ src: 'https://cdn.example/owner.png', fallback: DEFAULT_COMMENT_AVATAR });

    expect(
      resolveCommentAvatar({
        entry: { role: 'visitor', authorUrl: 'https://friend.dev' },
        site,
        friendAvatar: 'https://friend.dev/avatar.png',
      }),
    ).toEqual({ src: 'https://friend.dev/avatar.png', fallback: DEFAULT_COMMENT_AVATAR });

    expect(
      resolveCommentAvatar({
        entry: { role: 'visitor', authorUrl: 'https://visitor.example.org/post' },
        site,
      }),
    ).toEqual({
      src: 'https://favicon.im/visitor.example.org?larger=true',
      fallback: DEFAULT_COMMENT_AVATAR,
    });

    // 没有网址时给出默认头像
    expect(
      resolveCommentAvatar({
        entry: { role: 'visitor' },
        site,
      }),
    ).toEqual({
      src: DEFAULT_COMMENT_AVATAR,
      fallback: DEFAULT_COMMENT_AVATAR,
    });

    // Cravatar 模式使用脱敏邮箱 MD5 哈希
    const cravatarSite = siteSchema.parse({
      ...site,
      comment: { ...site.comment, avatarSource: 'cravatar', defaultAvatar: 'https://cdn.example/default.png' },
    });
    const hash = '0123456789abcdef0123456789abcdef';
    expect(buildCravatarUrl(hash)).toBe(`https://cravatar.cn/avatar/${hash}?s=96&d=mp`);
    expect(
      resolveCommentAvatar({
        entry: { role: 'visitor', emailHash: hash },
        site: cravatarSite,
      }),
    ).toEqual({
      src: `https://cravatar.cn/avatar/${hash}?s=96&d=mp`,
      fallback: 'https://cdn.example/default.png',
    });
  });
});
