// Test only a freshly built server, with a disposable data root and a random local port.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { generateStrongPassword } from '../src/utils/password.ts';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { cpSync, mkdirSync, renameSync, readdirSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import YAML from 'yaml';
import sharp from 'sharp';
import { ELEMENT_NODE, parse, walkSync } from 'ultrahtml';

const host = '127.0.0.1';
// Disable keep-alive reuse in the integration harness: long synchronous spawnSync
// calls (CLI/MCP/static export) can exceed Node's 5s server keepAliveTimeout,
// causing undici to reuse a server-closed socket (UND_ERR_SOCKET).
const rawFetch = globalThis.fetch;
const fetch = (input, init = {}) => {
  const headers = new Headers(init.headers);
  if (!headers.has('connection')) headers.set('connection', 'close');
  return rawFetch(input, { ...init, headers });
};
const socket = createServer().listen(0, host);
await once(socket, 'listening');
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const origin = `http://${host}:${port}`;
const root = mkdtempSync(join(tmpdir(), 'melos-integration-'));
const content = join(root, 'content');
const config = join(content, 'site.yml');
const withAria = existsSync('src/themes/aria/theme.json');
const fixtureTheme = process.env.MELOS_TEST_SOURCE_THEME;
const withSourceFixture = fixtureTheme && existsSync(`src/themes/installed-${fixtureTheme}/theme.json`);
const env = { ...process.env, HOST: host, PORT: String(port), CONTENT_DIR: content, STATE_DIR: join(root, 'state'),
  TRUST_PROXY: 'true', TRUST_PROXY_HOPS: '1' };
let server, cookie = '';
let adminEntry = '';
const adminPath = (path) => adminEntry && /^\/admin(?:[/?]|$)/u.test(path) && path !== '/admin/setup' ? adminEntry + path.slice(6) : path;
const get = (path, data, fixed = false) => fetch(origin + (fixed ? path : adminPath(path)), {
  redirect: 'manual', headers: { cookie, origin },
  ...(data && { method: 'POST', body: data instanceof FormData ? data : new URLSearchParams(data) }),
});
async function check(path, status = 200, data) {
  const res = await get(path, data);
  assert.equal(res.status, status, path + ' returned ' + res.status);
  return res.text();
}
async function waitFor(probe, description, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    if (await probe()) return;
    await delay(100);
  } while (Date.now() < deadline);
  assert.fail(description);
}
async function start() {
  server = spawn(process.execPath, ['dist/server/entry.mjs'], { env, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('启动失败');
    try {
      if ((await get('/healthz')).ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error('启动超时');
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const closed = once(server, 'exit');
  server.kill('SIGTERM');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  const [,signal] = await closed;
  clearTimeout(timer);
  assert.notEqual(signal, 'SIGKILL');
}
async function verifySnapshot(out) {
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
  const hostServer = createHttpServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://static.test').pathname);
    const file = resolve(out, '.' + (path.endsWith('/') ? path + 'index.html' : path));
    try {
      if (!file.startsWith(out + sep)) throw new Error('outside snapshot');
      const body = readFileSync(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(0, host);
  await once(hostServer, 'listening');
  const staticOrigin = `http://${host}:${hostServer.address().port}`;
  const checked = new Set();
  const missing = new Set();
  async function resource(url, from) {
    url.hash = '';
    if (checked.has(url.href)) return;
    checked.add(url.href);
    const res = await fetch(url);
    if (!res.ok) missing.add(`${from} → ${url.pathname} (${res.status})`);
    const data = await res.text();
    if (res.headers.get('content-type') === 'text/css') {
      for (const match of data.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gu)) {
        const asset = new URL(match[1], url);
        if (asset.origin === staticOrigin) await resource(asset, url.pathname);
      }
    }
    return data;
  }
  try {
    await assert.rejects(fetch(origin + '/healthz'));
    const pages = readdirSync(out, { recursive: true }).filter(file => file.endsWith('.html'));
    const localReferences = [];
    for (const file of pages) {
      const url = new URL(file.split('/').map(encodeURIComponent).join('/'), staticOrigin + '/');
      const res = await fetch(url);
      assert.equal(res.status, 200, file);
      assert.match(res.headers.get('content-type'), /text\/html/u);
      const data = await res.text();
      assert.doesNotMatch(data, /UNPUBLISHED_FIXTURE|data-analytics="1"|data-search-open|<form\b|data-comment-submit-url/u, file);
      walkSync(parse(data), node => {
        if (node.type !== ELEMENT_NODE) return;
        for (const [name, value] of Object.entries(node.attributes)) {
          if (!['href', 'src', 'data-favicon-light', 'data-favicon-dark', 'data-cover-default', 'data-cover-fallback', 'data-fallback-src'].includes(name) || !value || value.startsWith('#')) continue;
          const ref = new URL(value.replaceAll('&amp;', '&'), url);
          if (ref.origin === staticOrigin) localReferences.push([ref, file]);
        }
      });
    }
    for (const [ref, file] of localReferences) await resource(ref, file);
    assert.deepEqual([...missing], [], '离线快照包含失效的本地页面或资源引用');
    console.log(`通过独立静态服务器验证 ${pages.length} 个 HTML 页面和 ${checked.size} 个本地链接目标`);
  } finally {
    await new Promise(resolve => hostServer.close(resolve));
  }
}
try {
  cpSync('examples/content', content, { recursive: true });
  const site = YAML.parse(readFileSync(config, 'utf8'));
  site.theme = 'aria';
  site.menus = { defaultId: 'primary', groups: [{ id: 'primary', name: '主导航', items: [
    { id: 'parent', parent: null, label: '导航', target: { type: 'link', value: '/' } },
    { id: 'child', parent: 'parent', label: '文章', target: { type: 'link', value: '/posts' } },
    { id: 'grandchild', parent: 'child', label: '归档', target: { type: 'link', value: '/archives.html' } },
    { id: 'long', parent: null, label: 'LongNavigationLabel'.repeat(3), target: { type: 'link', value: '/about.html' } },
  ] }] };
  site.modules = { ...site.modules, analytics: true, comments: true, archives: true, taxonomy: true, links: true, photos: true, search: true, rss: true, seo: true };
  site.links = Array.from({ length: 12 }, (_, i) => ({
    title: '示例小站 ' + (i + 1), url: `https://friend-${i + 1}.example.org/`, placement: 'home',
    avatar: 'https://example.org/friend.svg',
  }));
  site.comment = { ...site.comment, requireAudit: true, pageSize: 5, replyPageSize: 5 };
  site.profile = { ...site.profile, name: '演示作者' };
  const brandName = 'site-logo-' + '1'.repeat(32) + '.svg';
  site.siteLogo = '/branding/' + brandName;
  site.logo = 'https://example.org/logo.svg';
  mkdirSync(join(content, 'branding'), { recursive: true });
  writeFileSync(join(content, 'branding', brandName), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#fc0"/></svg>');
  site.home = { postsPagination: 'numbered' };
  site.footer = { directory: { enabled: true, showHomeFriends: true } };
  for (const [kind, count] of [['post', 21], ['moment', 16]]) {
    for (let i = 1; i < count + 2; i++) {
      const id = kind + '_' + String(i).padStart(26, '0');
      const draft = i === count;
      const scheduled = i > count;
      const stamp = '2020-01-01T00:00:00+08:00';
      const meta = { id, createdAt: stamp, updatedAt: stamp, draft, publishedAt: scheduled ? '2099-01-01T00:00:00+08:00' : stamp };
      if (kind === 'post') Object.assign(meta, { title: i === 20 ? '长标题 ' + 'VeryLongTitle'.repeat(13) : 'Demo ' + i, pinned: i === 1, slug: 'demo-' + i, tags: ['Melos', 'topic-' + i], categories: ['随笔'] });
      const stress = kind === 'post' && i === 1
        ? '\n\n[https://example.org/' + 'long'.repeat(45) + '](https://example.org/)\n\n'
          + '| 标题 | 参数 | 版本 | 模式 | 结果 | 状态 | 时间 |\n|---|---|---|---|---|---|---|\n'
          + '| Example | Parameter | Version | Mode | Result | Status | Timestamp |\n'
          + '\n~~~txt\n' + '1234567890'.repeat(16) + '\n' + 'example code line\n'.repeat(38) + '~~~\n\n'
          + '![一](https://example.org/first.svg)\n\n![二](https://example.org/second.svg)\n\n'
          + '![备用图](https://example.org/retry.svg)\n\n'
          + Array.from({ length: 26 }, (_, n) => '\n## Section ' + (n + 1) + '\n\n' + '长文阅读测试。'.repeat(140) + '\n').join('')
        : '';
      const imageCount = kind === 'moment' ? [1, 2, 3, 4, 11, 9, 5, 6, 7, 8][i - 1] ?? 0 : 0;
      const images = Array.from({ length: imageCount }, (_, n) => `![样图 ${n + 1}](https://example.org/moment-${n + 1}.svg)`).join('\n\n');
      const body = imageCount === 1 ? images : 'Example ' + i + stress + '\n\n' + images;
      writeFileSync(join(content, kind + 's', id + '.md'), '---\n' + YAML.stringify(meta) + '---\n' + (draft || scheduled ? 'UNPUBLISHED_FIXTURE' : body));
    }
  }
  const target = 'post_' + '1'.padStart(26, '0');
  const id = 'comment_' + '1'.padStart(26, '0');
  const stamp = '2020-01-02T00:00:00+08:00';
  mkdirSync(join(content, 'comments', target), { recursive: true });
  writeFileSync(join(content, 'comments', target, id + '.md'), '---\n' + YAML.stringify({
    id, target, author: '读者', role: 'visitor', status: 'approved', createdAt: stamp, updatedAt: stamp,
  }) + '---\n这是测试留言。');
  for (let i = 2; i <= 12; i++) {
    const replyId = 'comment_' + String(i).padStart(26, '0');
    const old = '2019-12-31T00:00:00+08:00';
    const reply = i <= 7 ? { parent: id, replyToId: id, replyToAuthor: '读者' } : {};
    writeFileSync(join(content, 'comments', target, replyId + '.md'), '---\n' + YAML.stringify({
      id: replyId, target, author: '测试访客 ' + i, role: 'visitor', status: 'approved', createdAt: old, updatedAt: old, ...reply,
    }) + '---\n' + (i === 2 ? 'LongComment'.repeat(30) : '测试分页'));
  }
  const pendingTarget = 'post_' + '2'.padStart(26, '0');
  const pendingId = 'comment_' + '13'.padStart(26, '0');
  const pendingText = '---\n' + YAML.stringify({
    id: pendingId, target: pendingTarget, author: '待审核访客', role: 'visitor', status: 'pending', createdAt: stamp, updatedAt: stamp,
  }) + '---\n等待审核的集成样例';
  mkdirSync(join(content, 'comments', pendingTarget), { recursive: true });
  writeFileSync(join(content, 'comments', pendingTarget, pendingId + '.md'), pendingText);
  mkdirSync(join(env.STATE_DIR, 'analytics'), { recursive: true });
  writeFileSync(join(env.STATE_DIR, 'analytics/post-views.json'), JSON.stringify({
    ['post_' + '2'.padStart(26, '0')]: 43,
    ['post_' + '21'.padStart(26, '0')]: 900,
  }));
  site.themeOptions = { aria: { fields: { fontSize: 17 }, codeBlock: { collapseLong: true, maxHeight: 240 }, aside: { enable: true }, aria: { archiveTitle: '旧站归档', articleAside: true, momentsAside: false, carousel: true } } };
  writeFileSync(config, YAML.stringify(site));
  await start();
  const home = await check('/');
  const journalPages = (await check('/journals.html')) + (await check('/journals.html?p=2'));
  assert.match(journalPages, /aria-label="动态图片，共 11 张"/);
  assert.match(journalPages, /https:\/\/example\.org\/moment-11\.svg/);
  assert.ok(home.includes(withAria ? 'theme-aria' : 'theme-ink'));
  assert.equal(home.includes('/aria-theme.js'), withAria);
  assert.equal(home.includes('id="aside-popular-title"'), withAria);
  assert.doesNotMatch(home, /class="feed-random"/u);
  assert.equal(home.includes('aria-label="随机文章"'), withAria);
  assert.match((await get('/api/random-post?from=/archives/first-post.html')).headers.get('location'), /^\/archives\/(?!demo-2[12]\.html)demo-\d+\.html$/u);
  assert.ok(home.includes('/quick-search.js'));
  assert.ok(home.includes('aria-label="导航子菜单"') && home.includes('data-menu-toggle'));
  assert.equal(YAML.parse(readFileSync(config, 'utf8')).theme, 'aria');
  await check('/404', 404);
  await check('/admin/setup');
  const password = generateStrongPassword('editor');
  assert.match(await check('/admin/setup', 200, { title: 'Demo', username: 'admin', password, confirm: password }), /请设置其他管理员用户名/u);
  const setup = await get('/admin/setup', { title: 'Demo', username: 'editor', password, confirm: password, allowIndexing: 'on' });
  assert.equal(setup.status, 200);
  cookie = setup.headers.getSetCookie().find(line => line.startsWith('melos_session='))?.split(';')[0];
  assert.ok(cookie, '未创建测试会话');
  const completion = await setup.text();
  adminEntry = new URL(completion.match(/id="setup-admin-entry"[^>]*>([^<]+)</)?.[1]).pathname;
  assert.match(adminEntry, /^\/admin-[a-f0-9]{36}$/u);
  assert.equal(setup.headers.get('referrer-policy'), 'same-origin');
  assert.equal(setup.headers.get('cache-control'), 'private, no-store');
  assert.equal((await get('/admin', undefined, true)).status, 404);
  assert.equal((await get('/admin/login', undefined, true)).status, 404);
  assert.equal((await get('/%61dmin/login', undefined, true)).status, 404);
  const guest = await fetch(origin + adminEntry, { redirect: 'manual' });
  assert.equal(guest.status, 302);
  assert.equal(guest.headers.get('location'), adminEntry + '/login');
  assert.equal((await (await fetch(origin + '/robots.txt')).text()).includes(adminEntry), false);
  assert.equal((await (await fetch(origin + '/')).text()).includes(adminEntry), false);
  const token = completion.match(/id="setup-api-token"[^>]*>([^<]+)</)?.[1];
  assert.ok(token);
  const api = (path, method = 'GET') => fetch(origin + '/api/v1/' + path, {
    method, headers: { Authorization: 'Bearer ' + token },
  });
  for (const [module, total] of [['posts', 22], ['moments', 16]]) {
    for (const [status, count] of [['published', total], ['draft', 1], ['scheduled', 1]]) {
      const res = await api(module + '?status=' + status);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).total, count, module + ' ' + status);
    }
  }
  // Exercise writes while the saved layout may still be missing from this build.
  const created = await fetch(origin + '/api/v1/moments', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'UNPUBLISHED_FIXTURE_NEW', draft: true }),
  });
  assert.equal(created.status, 201);
  const draft = await created.json();
  assert.equal(draft.draft, true);
  assert.equal((await (await api('moments/' + draft.id)).json()).content.trim(), 'UNPUBLISHED_FIXTURE_NEW');
  assert.equal(YAML.parse(readFileSync(config, 'utf8')).theme, 'aria');
  await check('/admin/setup', 404);
  await check('/admin/setup', 404, {});
  await check('/admin');
  const loginUrl = origin + adminEntry + '/login';
  assert.equal((await fetch(loginUrl)).headers.get('referrer-policy'), 'same-origin');
  const submitLogin = (formOrigin) => fetch(loginUrl, { redirect: 'manual', method: 'POST',
    headers: { origin: formOrigin }, body: new URLSearchParams({ username: 'editor', password }) });
  assert.equal((await submitLogin('https://other.example')).status, 403);
  assert.equal((await submitLogin('null')).status, 403);
  const login = await submitLogin(origin);
  assert.equal(login.status, 303);
  assert.equal(login.headers.get('location'), adminEntry);
  const browserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1';
  const heartbeat = (headers = {}, body) => fetch(origin + '/api/presence', {
    method: 'POST',
    headers: { origin, 'user-agent': browserAgent, 'x-forwarded-for': '192.0.2.10', ...headers },
    body,
  });
  assert.match(await check('/admin/analytics'), /最近 5 分钟暂无在线访客/u);
  const ping = await heartbeat({ 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.99, 192.0.2.10' },
    JSON.stringify({ referrer: 'https://entry.example/secret-source-path?private=presence' }));
  assert.equal(ping.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ping.json(), { online: 1 });
  assert.deepEqual(await (await heartbeat({ dnt: '1', 'x-forwarded-for': '192.0.2.11' })).json(), { online: 1 });
  assert.deepEqual(await (await heartbeat({ 'user-agent': 'Googlebot', 'x-forwarded-for': '192.0.2.12' })).json(), { online: 1 });
  assert.equal((await heartbeat({ origin: 'https://other.example', 'content-type': 'application/json' }, '{}')).status, 403);
  const visitorsResponse = await get('/admin/analytics');
  assert.equal(visitorsResponse.headers.get('cache-control'), 'private, no-store');
  const visitorSection = (await visitorsResponse.text()).match(/id="online-visitors"[\s\S]*?<\/section>/u)?.[0] ?? '';
  assert.match(visitorSection, /192\.0\.2\.10[\s\S]*Safari 17[\s\S]*手机[\s\S]*iOS 17[\s\S]*entry\.example[\s\S]*<time datetime=/u);
  assert.doesNotMatch(visitorSection, /secret-source-path|private=presence|192\.0\.2\.(?:11|12|99)/u);
  const guestAnalytics = await fetch(origin + adminEntry + '/analytics', { redirect: 'manual' });
  assert.equal(guestAnalytics.status, 302);
  const sameVisitor = await heartbeat({ 'user-agent': 'Mozilla/5.0 Chrome/131.0' });
  assert.deepEqual(await sameVisitor.json(), { online: 1 });
  assert.match(await check('/admin/analytics'), /192\.0\.2\.10[\s\S]*Chrome 131/u);
  async function visitFrom(address, headers = {}, path = '/') {
    const res = await fetch(origin + path, { headers: { 'user-agent': browserAgent, 'x-forwarded-for': address, ...headers } });
    await res.text();
    return res.status;
  }
  assert.equal(await visitFrom('198.51.100.8', {
    Referer: 'https://news.example.test/story/12?ref=sidebar&access_token=private-token',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Sec-Fetch-Site': 'cross-site',
    'CF-IPCountry': 'CN',
    'CF-Region': encodeURIComponent('浙江'),
    'CF-IPCity': encodeURIComponent('杭州'),
  }, '/?utm_source=newsletter&utm_campaign=winter&code=private-target'), 200);
  assert.equal(await visitFrom('::ffff:198.51.100.8', { 'user-agent': 'Mozilla/5.0 Chrome/131.0' }, '/archives/first-post.html'), 200);
  assert.equal(await visitFrom('2001:0db8:0:0:0:0:0:2'), 200);
  assert.equal(await visitFrom('198.51.100.9', { DNT: '1' }), 200);
  assert.equal(await visitFrom('198.51.100.10', { 'user-agent': 'Mozilla/5.0 (Googlebot)' }), 200);
  assert.equal(await visitFrom('198.51.100.11', { cookie }), 200);
  assert.equal(await visitFrom('198.51.100.12', { 'Sec-GPC': '1' }), 200);
  assert.equal(await visitFrom('198.51.100.13', {
    Referer: `${origin}${adminEntry}/logs?ref=private-admin`,
  }, '/nonexistent-private-path'), 404);
  const ipAnalytics = await check('/admin/analytics?range=7');
  const ipKpi = ipAnalytics.match(/今日 PV \/ UV \/ 独立 IP<\/div>\s*<div[^>]*>(.*?)<\/div>/u)?.[1] ?? '';
  assert.match(ipKpi, /<span[^>]*>\/ [0-9,]+ \/ 2<\/span>/u);
  const ipHref = ipAnalytics.match(/href="([^"]+withIp=1)"[^>]*>今日 IP 日志/u)?.[1]?.replaceAll('&amp;', '&');
  assert.ok(ipHref);
  const linkedLogs = await fetch(origin + ipHref, { headers: { cookie } });
  assert.equal(linkedLogs.headers.get('cache-control'), 'private, no-store');
  const ipLog = await linkedLogs.text();
  assert.match(ipLog, /3 条匹配记录/u);
  assert.equal((ipLog.match(/<code[^>]*>198\.51\.100\.8<\/code>/gu) ?? []).length, 2);
  assert.match(ipLog, /<code[^>]*>2001:db8::2<\/code>/u);
  assert.doesNotMatch(ipLog, /198\.51\.100\.(?:9|10|11)/u);
  const referredLog = await check('/admin/access-logs?source=example.test');
  assert.match(referredLog, /1 条匹配记录/u);
  for (const value of ['https://news.example.test/story/12?ref=sidebar', browserAgent, '中国 · 浙江 · 杭州',
    'zh-CN', '跨站', 'utm_source=newsletter', 'utm_campaign=winter']) assert.ok(referredLog.includes(value), value);
  assert.doesNotMatch(referredLog, /private-token|private-target/u);
  const errorLog = await check('/admin/access-logs?ip=198.51.100.13');
  assert.match(errorLog, /1 条匹配记录/u);
  assert.match(errorLog, /<code[^>]*>\/404<\/code>/u);
  assert.doesNotMatch(errorLog, /private-admin|nonexistent-private-path/u);
  assert.match(await check('/admin/access-logs?ip=198.51.100.12'), /0 条匹配记录/u);
  assert.match(await check('/admin/access-logs?ip=198.51.100.10&kind=crawler'), /1 条匹配记录/u);
  const exactIP = await check('/admin/access-logs?ip=%3A%3Affff%3A198.51.100.8');
  assert.match(exactIP, /2 条匹配记录/u);
  assert.doesNotMatch(exactIP, /2001:db8::2/u);
  const guestLogs = await fetch(origin + adminEntry + '/access-logs?withIp=1', { redirect: 'manual' });
  assert.equal(guestLogs.status, 302);
  const settings = await check('/admin/theme');
  const csrf = settings.match(/name="csrf" value="([^"]+)"/)?.[1];
  assert.ok(csrf);
  const moderation = '/admin/comments?status=pending&target=' + pendingTarget;
  assert.match(await check(moderation), /name="action" value="reply-and-approve"/u);
  const readModeratedArticle = async () => (await fetch(origin + '/archives/demo-2.html')).text();
  assert.doesNotMatch(await readModeratedArticle(), /等待审核的集成样例/u);
  const replyForm = {
    csrf, action: 'reply-and-approve', target: pendingTarget, id: pendingId,
    etag: '"' + createHash('sha256').update(pendingText).digest('hex').slice(0, 32) + '"',
    reply: '审核公开的博主回复',
  };
  await check(moderation, 403, { ...replyForm, csrf: 'invalid' });
  await check(moderation, 303, replyForm);
  const publishedThread = await readModeratedArticle();
  assert.match(publishedThread, /等待审核的集成样例/u);
  assert.match(publishedThread, /审核公开的博主回复/u);
  await check(moderation, 412, replyForm);
  assert.ok(csrf);
  // Article publication must come through the settings confirmation.
  const editorPath = '/admin/edit?type=post';
  const editorHtml = await check(editorPath);
  assert.match(editorHtml, /<dialog[^>]+id="post-settings"/u);
  assert.match(editorHtml, /data-post-settings="publish"/u);
  assert.equal((editorHtml.match(/data-post-meta-key=/gu) ?? []).length, 18);
  const list = await check('/admin/content?type=post');
  assert.match(list, /<button[^>]+data-content-settings=/u);
  assert.match(list, /<dialog[^>]+id="content-settings-dialog"/u);
  const editorForm = { csrf, kind: 'post', title: '发布流程测试', slug: 'publish-settings-check', body: '测试摘要正文。',
    categories: '分享, 笔记', tags: Array.from({ length: 24 }, (_, i) => '标签' + i).join(','),
    metadataKey: 'source', metadataValue: 'editorial', metadataDescription: '来源', template: 'minimal',
    seoDescription: '自定义测试描述', seoKeywords: 'Melos, SEO', seoOgImage: 'https://example.org/article-share.png' };
  await check(editorPath, 422, { ...editorForm, intent: 'publish' });
  const publicationForm = new URLSearchParams({ ...editorForm, intent: 'confirm-publish' });
  publicationForm.append('metadataKey', 'enable_like');
  publicationForm.append('metadataValue', '');
  publicationForm.append('metadataDescription', '显示点赞按钮');
  publicationForm.append('metadataKey', 'enable_toc');
  publicationForm.append('metadataValue', 'false');
  publicationForm.append('metadataDescription', '显示文章目录');
  const publication = await get(editorPath, publicationForm);
  assert.equal(publication.status, 303);
  assert.ok(publication.headers.get('location').startsWith(adminEntry + '/edit?'));
  const articleId = new URL(publication.headers.get('location'), origin).searchParams.get('id');
  const article = await (await api('posts/' + articleId)).json();
  assert.equal(article.tags.length, 24);
  assert.deepEqual(article.metadata, [
    { key: 'source', value: 'editorial', description: '来源' },
    { key: 'enable_toc', value: 'false', description: '显示文章目录' },
  ]);
  const directSettings = await check('/admin/edit?type=post&id=' + articleId + '&settings=1');
  assert.match(directSettings, /data-reopen="edit"/u);
  assert.match(directSettings, /data-post-meta-key="enable_toc">[\s\S]*?<option value="false" selected/u);
  assert.equal(article.template, 'minimal');
  const sharePage = await check(article.url);
  assert.match(sharePage, /name="description" content="自定义测试描述"/u);
  assert.match(sharePage, /property="og:description" content="自定义测试描述"/u);
  assert.match(sharePage, /property="og:image" content="https:\/\/example\.org\/article-share\.png"/u);
  assert.match(sharePage, /name="twitter:image" content="https:\/\/example\.org\/article-share\.png"/u);
  assert.match(sharePage, /data-share-article="[^"]*publish-settings-check[^"]*"/u);
  const behaviorSettings = '/admin/settings?tab=post';
  assert.match(await check(behaviorSettings), /name="post_showShare" checked/u);
  const postBehavior = { csrf, action: 'settings', tab: 'post', postsPerPage: '8', postsPagination: 'numbered',
    post_enableToc: 'on', post_showReadingTime: 'on', post_showCopyright: 'on', post_showCopyrightNotice: 'on',
    post_enableCodeCopy: 'on', post_showPager: 'on' };
  await check(behaviorSettings, 303, postBehavior);
  const hiddenShare = await check(article.url);
  assert.doesNotMatch(hiddenShare, /data-share-article=/u);
  assert.match(hiddenShare, /property="og:image" content="https:\/\/example\.org\/article-share\.png"/u);
  await check(behaviorSettings, 303, { ...postBehavior, post_showShare: 'on' });
  assert.match(await check(article.url), /data-share-article=/u);
  const settingsFile = join(root, 'post-settings.yml');
  writeFileSync(settingsFile, YAML.stringify({ seo: { description: '更新 SEO' } }));
  const cliUpdate = spawnSync(process.execPath, ['dist/cli/melos.mjs', 'post', 'update', articleId, '--settings-file', settingsFile, '--json'], {
    env: { ...env, MELOS_SERVER: origin, MELOS_TOKEN: token, MELOS_CONFIG_DIR: join(root, 'cli') }, timeout: 10_000, encoding: 'utf8',
  });
  assert.equal(cliUpdate.status, 0, cliUpdate.stderr);
  const updated = await (await api('posts/' + articleId)).json();
  assert.equal(updated.body, article.body);
  assert.equal(updated.seo.description, '更新 SEO');
  assert.deepEqual(updated.seo.keywords, ['Melos', 'SEO']);
  const runConfig = (args, patch) => spawnSync(process.execPath, ['dist/cli/melos.mjs', 'config', ...args, '--json'], {
    env: { ...env, MELOS_SERVER: origin, MELOS_TOKEN: token, MELOS_CONFIG_DIR: join(root, 'cli') },
    input: JSON.stringify(patch), timeout: 10000, encoding: 'utf8',
  });
  const initialConfig = runConfig(['get']);
  assert.equal(initialConfig.status, 0, initialConfig.stderr);
  const initialDays = JSON.parse(initialConfig.stdout).data.accessLogRetentionDays;
  const patchConfig = { accessLogRetentionDays: initialDays === 30 ? 31 : 30,
    ...(withAria && { themeOptions: { aria: { aside: { recentCommentFriendStyle: 'corner' } } } }) };
  const configArgs = ['set', '--settings-file', '-'];
  const previewConfig = runConfig([...configArgs, '--dry-run'], patchConfig);
  assert.equal(previewConfig.status, 0, previewConfig.stderr);
  assert.equal(JSON.parse(previewConfig.stdout).data.accessLogRetentionDays, patchConfig.accessLogRetentionDays);
  assert.equal((await (await api('config')).json()).accessLogRetentionDays, initialDays);
  const saveConfig = runConfig(configArgs, patchConfig);
  assert.equal(saveConfig.status, 0, saveConfig.stderr);
  const savedConfig = await (await api('config')).json();
  assert.equal(savedConfig.accessLogRetentionDays, patchConfig.accessLogRetentionDays);
  if (withAria) assert.equal(savedConfig.themeOptions.aria.aside.recentCommentFriendStyle, 'corner');
  assert.notEqual(runConfig([...configArgs, '--if-match', JSON.parse(initialConfig.stdout).meta.etag], patchConfig).status, 0);
  const restoreConfig = runConfig(configArgs, { accessLogRetentionDays: initialDays,
    ...(withAria && { themeOptions: { aria: { aside: { recentCommentFriendStyle: 'badge' } } } }) });
  assert.equal(restoreConfig.status, 0, restoreConfig.stderr);
  const siteBefore = await api('site');
  const priorSite = await siteBefore.json();
  const siteEtag = siteBefore.headers.get('etag');
  assert.equal(typeof priorSite.allowIndexing, 'boolean');
  const siteSettings = join(root, 'site-settings.json');
  writeFileSync(siteSettings, JSON.stringify({ seo: { keywords: ['站点关键词'], defaultDescription: '站点默认 SEO 描述' } }));
  const runSiteCli = (args) => spawnSync(process.execPath, ['cli/melos.mjs', 'site', ...args, '--url', origin, '--json'], {
    env: { ...env, MELOS_SERVER: origin, MELOS_TOKEN: token, MELOS_CONFIG_DIR: join(root, 'cli') },
    timeout: 10_000, encoding: 'utf8',
  });
  const previewSite = runSiteCli(['set', '--settings-file', siteSettings, '--allow-indexing', 'false', '--dry-run']);
  assert.equal(previewSite.status, 0, previewSite.stderr);
  assert.equal(JSON.parse(previewSite.stdout).data.body.allowIndexing, false);
  assert.equal((await api('site')).headers.get('etag'), siteEtag);
  const updateSite = runSiteCli(['set', '--settings-file', siteSettings, '--allow-indexing', 'false', '--if-match', siteEtag]);
  assert.equal(updateSite.status, 0, updateSite.stderr);
  const patchedSite = JSON.parse(updateSite.stdout).data;
  assert.equal(patchedSite.allowIndexing, false);
  assert.equal(patchedSite.title, priorSite.title);
  assert.equal(patchedSite.description, priorSite.description);
  assert.match(await check('/'), /name="description" content="站点默认 SEO 描述"/u);
  assert.match(await check('/robots.txt'), /^Disallow: \/\r?$/mu);
  assert.match(await check('/'), /name="robots" content="noindex, nofollow"/u);
  const editSite = (etag, body) => fetch(origin + '/api/v1/site', {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'If-Match': etag },
    body: JSON.stringify(body),
  });
  assert.equal((await editSite(siteEtag, { allowIndexing: true })).status, 412);
  const restoredSite = runSiteCli(['set', '--allow-indexing', 'true', '--seo-description', priorSite.seo.defaultDescription]);
  assert.equal(restoredSite.status, 0, restoredSite.stderr);
  assert.deepEqual(JSON.parse(restoredSite.stdout).data.seo.keywords, ['站点关键词']);
  assert.doesNotMatch(await check('/robots.txt'), /^Disallow: \/\r?$/mu);
  assert.equal((await editSite((await api('site')).headers.get('etag'), {
    allowIndexing: priorSite.allowIndexing,
    seo: { keywords: priorSite.seo.keywords, defaultDescription: priorSite.seo.defaultDescription },
  })).status, 200);
  assert.deepEqual((await (await api('posts/' + articleId)).json()).seo, updated.seo);
  assert.equal((await fetch(origin + '/api/v1/posts/' + articleId, { method: 'DELETE', headers: {
    Authorization: 'Bearer ' + token, 'If-Match': updated.etag,
  } })).status, 204);
  const headSettings = '/admin/settings?tab=other';
  assert.match(await check(headSettings), /自定义全局 Head[\s\S]*自定义内容页 Head[\s\S]*统计代码/u);
  const tracker = {
    csrf, tab: 'other', action: 'custom-head',
    head_global: '<meta name="integration-global" content="enabled">',
    head_content: '<meta name="integration-content" content="enabled">',
    head_analytics: '<script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script>'
      + '<script>window.integrationTracker = true;</script>'
      + '<script defer src="https://stats.example.test/script.js" data-website-id="fixture" data-host-url="https://collector.example.test"></script>',
  };
  await check(headSettings, 403, { ...tracker, csrf: 'invalid' });
  await check(headSettings, 422, { ...tracker, head_global: '<meta http-equiv="refresh" content="0">' });
  await check(headSettings, 422, { ...tracker, head_analytics: '<script src="javascript:alert(1)"></script>' });
  await check(headSettings, 422, { ...tracker, head_analytics: '<script src="https://stats.example.test%3bscript-src/evil.js"></script>' });
  await check(headSettings, 303, tracker);
  const anonymousHome = await fetch(origin);
  const homeCsp = anonymousHome.headers.get('content-security-policy');
  const homeHead = await anonymousHome.text();
  assert.match(homeCsp, /script-src 'self' https:\/\/www.googletagmanager.com 'sha256-[^']+' https:\/\/stats.example.test/u);
  assert.match(homeCsp, /connect-src 'self'.*https:\/\/collector.example.test/u);
  assert.match(homeCsp, /https:\/\/\*.google-analytics.com/u);
  assert.match(homeHead, /<meta name="integration-global"/u);
  assert.match(homeHead, /<script[^>]*data-website-id="fixture"/u);
  assert.doesNotMatch(homeHead, /integration-content/u);
  const anonymousArticle = await fetch(origin + '/archives/demo-1.html');
  const articleHead = await anonymousArticle.text();
  assert.equal(anonymousArticle.status, 200);
  assert.match(articleHead, /<meta name="integration-content"/u);
  const signedIn = await get('/');
  assert.doesNotMatch(signedIn.headers.get('content-security-policy'), /stats.example.test/u);
  assert.doesNotMatch(await signedIn.text(), /data-melos-custom-head/u);
  await check(headSettings, 303, { csrf, tab: 'other', action: 'custom-head' });
  assert.doesNotMatch(await (await fetch(origin)).text(), /data-melos-custom-head/u);
  const cli = (args, ok = true, credential = token) => {
    const result = spawnSync(process.execPath, ['cli/melos.mjs', ...args, '--url', origin, '--json'], {
      env: { ...env, MELOS_CONFIG_DIR: join(root, 'cli'), MELOS_TOKEN: credential }, encoding: 'utf8', timeout: 10_000,
    });
    const json = JSON.parse(result.stdout);
    assert.equal(result.status === 0, ok, `${args.join(' ')}: ${json.error?.code ?? 'ok'}`);
    assert.equal(json.ok, ok);
    return ok ? json.data : json.error;
  };
  const hiddenPost = '/archives/demo-22.html';
  await check(hiddenPost, 404);
  await check('/archives/demo-21.html', 404);
  for (const path of ['/', '/posts.html', '/journals.html', '/archives.html', '/tags/Melos.html', '/search?q=UNPUBLISHED_FIXTURE&view=results', '/rss.xml', '/sitemap.xml']) {
    assert.doesNotMatch(await check(path), /UNPUBLISHED_FIXTURE(?=_NEW|<)|demo-2[12]\.html/u, path);
  }
  const scheduledId = 'post_' + '22'.padStart(26, '0');
  const adminList = '/admin/content?type=post&q=demo-22&status=';
  const scheduled = await (await api('posts/' + scheduledId)).json();
  assert.match(await check(adminList + 'scheduled'), new RegExp(scheduledId));
  assert.doesNotMatch(await check(adminList + 'published'), new RegExp(scheduledId));
  assert.equal(cli(['post', 'list', '--status', 'scheduled']).items[0].id, scheduledId);
  assert.equal(cli(['post', 'unpublish', scheduledId]).draft, true);
  assert.equal((await (await api('posts/' + scheduledId)).json()).publishedAt, scheduled.publishedAt);
  assert.equal(cli(['post', 'publish', scheduledId]).draft, false);
  await check(hiddenPost, 404); // Re-publishing preserves a scheduled date.
  const scheduledFile = join(content, 'posts', scheduledId + '.md');
  const originalScheduled = readFileSync(scheduledFile, 'utf8');
  const due = Date.now() + 5000;
  const zoned = new Date(due + 8 * 3600_000).toISOString().replace('Z', '+08:00');
  writeFileSync(scheduledFile, originalScheduled.replace(/^publishedAt:.*$/m, 'publishedAt: ' + zoned));
  await waitFor(async () => Date.parse((await (await api('posts/' + scheduledId)).json()).publishedAt) === due, '未载入定时发布时间');
  await check(hiddenPost, 404);
  await waitFor(async () => (await get(hiddenPost)).status === 200, '定时内容未到点公开', 8000);
  assert.match(await check('/rss.xml'), /demo-22\.html/u);
  assert.match(await check('/sitemap.xml'), /demo-22\.html/u);
  assert.match(await check(adminList + 'published'), new RegExp(scheduledId));
  assert.equal(cli(['post', 'unpublish', scheduledId]).draft, true);
  await check(hiddenPost, 404);
  assert.doesNotMatch(await check('/rss.xml'), /demo-22\.html/u);
  assert.doesNotMatch(await check('/sitemap.xml'), /demo-22\.html/u);
  writeFileSync(scheduledFile, originalScheduled);
  await waitFor(async () => (await (await api('posts/' + scheduledId)).json()).publishedAt === scheduled.publishedAt, '未还原定时内容');

  const aboutFile = join(content, 'pages', readdirSync(join(content, 'pages'))[0]);
  const originalAbout = readFileSync(aboutFile, 'utf8');
  writeFileSync(aboutFile, originalAbout.replace(/^---\r?\n/u, '---\nseo:\n  noindex: true\n'));
  await waitFor(async () => !(await check('/sitemap.xml')).includes('about.html'), '单篇 noindex 未应用');
  assert.match(await check('/about.html'), /<meta name="robots" content="noindex, nofollow"/u);
  assert.doesNotMatch(await check('/sitemap.xml'), /about\.html/u);
  assert.doesNotMatch(await check('/llms.txt'), /about\.html/u);
  writeFileSync(aboutFile, originalAbout);
  await waitFor(async () => (await check('/sitemap.xml')).includes('about.html'), '单篇 noindex 未恢复');
  assert.match(await check('/sitemap.xml'), /about\.html/u);
  assert.match(await check('/llms.txt'), /about\.html/u);
  const enabledConfig = readFileSync(config, 'utf8');
  const setSite = patch => writeFileSync(config, YAML.stringify({ ...YAML.parse(enabledConfig), ...patch }));
  setSite({ allowIndexing: false });
  await waitFor(async () => /^Disallow: \/\r?$/mu.test(await check('/robots.txt')), '全站索引开关未应用');
  assert.match(await check('/archives/demo-1.html'), /<meta name="robots" content="noindex, nofollow"/u);
  assert.doesNotMatch(await check('/sitemap.xml'), /<loc>/u);
  assert.doesNotMatch(await check('/llms.txt'), /demo-1\.html/u);
  assert.match(await check('/robots.txt'), /^Disallow: \/\r?$/mu);
  const discoveryBefore = await (await api('analytics?range=7')).json();
  await check('/rss.xml');
  assert.equal((await fetch(origin + '/sitemap.xml?private=not-in-analytics', {
    headers: { 'User-Agent': 'Googlebot/2.1' },
  })).status, 200);
  assert.equal((await fetch(origin + '/', { headers: { 'User-Agent': 'bingbot/2.0' } })).status, 200);
  await waitFor(async () => {
    const discovery = await (await api('analytics?range=7')).json();
    return discovery.rssRequests === discoveryBefore.rssRequests + 1 &&
      discovery.sitemapRequests === discoveryBefore.sitemapRequests + 1;
  }, 'RSS 与网站地图请求计数没有更新');
  const googleRequests = await check('/admin/analytics?range=7&crawler=Googlebot');
  const discoverySection = (html) => html.match(/<section[^>]*aria-labelledby="discovery-log-title"[^>]*>[\s\S]*?<\/section>/u)?.[0] ?? '';
  assert.match(discoverySection(googleRequests), /<code\b[^>]*>\/sitemap\.xml<\/code>/u);
  assert.doesNotMatch(discoverySection(googleRequests), /private=not-in-analytics/u);
  const bingRequests = await check('/admin/analytics?range=7&crawler=Bingbot');
  assert.match(discoverySection(bingRequests), /<code\b[^>]*>\/<\/code><\/td><td\b[^>]*>200<\/td><td\b[^>]*>Bingbot/u);
  assert.doesNotMatch(discoverySection(bingRequests), /<code\b[^>]*>\/sitemap\.xml<\/code>/u);

  const logsApi = 'analytics/logs';
  const opsTokenHtml = await check('/admin/tokens', 200, { csrf, action: 'create-token', name: '测试运营工具', scope: 'manage', days: '7' });
  const opsToken = opsTokenHtml.match(/id="new-personal-token"[^>]*>([^<]+)</u)?.[1];
  assert.ok(opsToken);
  const queryLogs = (suffix) => fetch(origin + '/api/v1/' + logsApi + suffix, { headers: { Authorization: 'Bearer ' + opsToken } });
  const detailedVisitors = await (await queryLogs('?kind=visitor&limit=100')).json();
  assert.ok(detailedVisitors.items.some(row => typeof row.ip === 'string' && typeof row.userAgent === 'string'));
  const redactedVisitors = await (await queryLogs('?kind=visitor&limit=100&redact=1')).json();
  assert.ok(redactedVisitors.items.every(row => !Object.hasOwn(row, 'ip') && !Object.hasOwn(row, 'userAgent')));
  const redactedCliLogs = cli(['analytics', 'logs', '--kind', 'visitor', '--redact', '--limit', '5'], true, opsToken);
  assert.ok(redactedCliLogs.items.every(row => !Object.hasOwn(row, 'ip') && !Object.hasOwn(row, 'userAgent')));
  const ipFilteredLogs = await (await queryLogs('?ip=127.0.0.1&limit=5')).json();
  assert.ok(ipFilteredLogs.items.length > 0 && ipFilteredLogs.items.every(row => row.ip === '127.0.0.1'));
  const beforeMissing = (await (await queryLogs('?path=/404&status=404')).json()).total;
  const missing = await fetch(origin + '/random-secret-path-without-an-article?secret=log-private-value');
  assert.equal(missing.status, 404);
  const afterMissing = await (await queryLogs('?path=/404&status=404')).json();
  assert.equal(afterMissing.total, beforeMissing + 1);
  assert.equal(afterMissing.items[0].path, '/404');
  const beforeDnt = (await (await queryLogs('?path=/sitemap.xml')).json()).total;
  await fetch(origin + '/sitemap.xml', { headers: { DNT: '1' } });
  assert.equal((await (await queryLogs('?path=/sitemap.xml')).json()).total, beforeDnt);
  const logQuery = await (await queryLogs('?kind=crawler&status=200&path=/sitemap.xml&limit=1')).json();
  assert.equal(logQuery.items.length, 1);
  assert.equal(logQuery.items[0].crawler, 'Googlebot');
  assert.equal(typeof logQuery.items[0].durationMs, 'number');
  const toolLog = cli(['analytics', 'logs', '--kind', 'crawler', '--path', '/sitemap.xml', '--limit', '1'], true, opsToken);
  assert.deepEqual(toolLog.items, logQuery.items);
  assert.equal((await fetch(origin + '/api/v1/' + logsApi)).status, 401);
  const retained = await check('/admin/access-logs?kind=crawler');
  assert.match(retained, /Googlebot/u);
  assert.doesNotMatch(retained, /log-private-value|random-secret-path-without-an-article/u);
  await check('/admin/access-logs', 403, { csrf: 'invalid', retentionDays: '7' });
  await check('/admin/access-logs', 303, { csrf, retentionDays: '7' });
  const logExport = await get('/admin/access-logs?export=1');
  assert.equal(logExport.status, 200);
  assert.match(logExport.headers.get('content-type'), /application\/x-ndjson/u);
  const exportedLogs = await logExport.text();
  assert.doesNotMatch(exportedLogs, /log-private-value|random-secret-path-without-an-article|private=not-in-analytics/u);
  assert.doesNotMatch(exportedLogs, /news\.example\.test|private-token|newsletter|杭州|"userAgent"|"referer"|"campaign"|"region"|"language"|"navigation"|"countedIp"/u);
  assert.doesNotMatch(await check('/admin/access-logs?withIp=1&export=1'), /198\.51\.100\.8|2001:db8::2|"ip":/u);
  assert.ok(exportedLogs.trim().split('\n').map(line => JSON.parse(line)).some(row => row.path === '/sitemap.xml' && row.crawler === 'Googlebot'));
  const readTokenHtml = await check('/admin/tokens', 200, { csrf, action: 'create-token', name: '测试只读日志', scope: 'read', days: '7' });
  const readToken = readTokenHtml.match(/id="new-personal-token"[^>]*>([^<]+)</u)?.[1];
  assert.ok(readToken);
  for (const method of ['GET', 'PATCH']) {
    assert.equal((await fetch(origin + '/api/v1/config', { method, headers: { Authorization: 'Bearer ' + readToken } })).status, 401);
  }
  assert.equal((await fetch(origin + '/api/v1/' + logsApi, { headers: { Authorization: 'Bearer ' + readToken } })).status, 401);

  const mcpTool = (name, args, ok = true) => {
    const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n';
    const call = spawnSync(process.execPath, ['cli/melos.mjs', 'mcp', '--url', origin], {
      env: { ...env, MELOS_CONFIG_DIR: join(root, 'cli'), MELOS_TOKEN: opsToken }, input, encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(call.status, 0, call.stderr);
    const reply = JSON.parse(call.stdout);
    if (ok) assert.equal(reply.result?.isError, undefined, `${name}: ${call.stdout}`);
    else assert.equal(reply.result?.isError, true, `${name}: ${call.stdout}`);
    return ok ? reply.result.structuredContent : JSON.parse(reply.result.content[0].text);
  };
  assert.deepEqual(mcpTool('analytics_logs', { kind: 'crawler', path: '/sitemap.xml', limit: 1 }).data.items, logQuery.items);
  assert.equal(mcpTool('analytics_summary', { range: '7' }).data.range, 7);
  const mcpSite = mcpTool('site_get', {});
  const mcpSitePreview = mcpTool('site_set', { etag: mcpSite.meta.etag, patch: { allowIndexing: true }, dryRun: true });
  assert.equal(mcpSitePreview.data.body.allowIndexing, true);
  assert.equal(mcpTool('site_get', {}).data.allowIndexing, mcpSite.data.allowIndexing);
  const updatedMcpSite = mcpTool('site_set', { etag: mcpSite.meta.etag, patch: { allowIndexing: true } });
  assert.equal(updatedMcpSite.data.allowIndexing, true);
  mcpTool('site_set', { etag: updatedMcpSite.meta.etag, patch: { allowIndexing: mcpSite.data.allowIndexing } });
  const mcpMoment = mcpTool('moment_create', { content: 'MCP 动态草稿' });
  const currentMoment = mcpTool('moment_get', { id: mcpMoment.data.id });
  const amended = mcpTool('moment_update', { id: mcpMoment.data.id, etag: currentMoment.meta.etag, content: 'MCP 动态修改' });
  assert.equal(amended.data.content, 'MCP 动态修改');
  mcpTool('moment_delete', { id: mcpMoment.data.id, etag: amended.meta.etag }, false);
  assert.equal(mcpTool('moment_delete', { id: mcpMoment.data.id, etag: amended.meta.etag, yes: true }).data.deleted, true);

  const initialAnnouncement = mcpTool('announcement_get', {});
  const savedAnnouncement = mcpTool('announcement_save', { etag: initialAnnouncement.meta.etag, text: '运营验收公告' });
  assert.equal(savedAnnouncement.data.published, initialAnnouncement.data.published);
  assert.equal(savedAnnouncement.data.draft, '运营验收公告');
  assert.equal(mcpTool('announcement_change', { action: 'publish', etag: initialAnnouncement.meta.etag }, false).code, 'precondition_failed');
  const publishedAnnouncement = mcpTool('announcement_change', { action: 'publish', etag: savedAnnouncement.meta.etag });
  assert.equal(publishedAnnouncement.data.published, '运营验收公告');
  if (withAria) assert.match(await check('/'), /运营验收公告/u);
  const withdrawnAnnouncement = mcpTool('announcement_change', { action: 'withdraw', etag: publishedAnnouncement.meta.etag });
  assert.equal(withdrawnAnnouncement.data.published, null);
  assert.equal(withdrawnAnnouncement.data.draft, '运营验收公告');
  mcpTool('announcement_change', { action: 'delete', etag: withdrawnAnnouncement.meta.etag, yes: true });
  assert.equal(mcpTool('announcement_get', {}).data.draft, null);
  assert.ok(mcpTool('comment_list', { status: 'approved', limit: 1 }).data.items.length > 0);
  const seoPost = mcpTool('post_get', { id: 'post_' + '1'.padStart(26, '0') });
  const seoPreview = mcpTool('post_update', { id: seoPost.data.id, etag: seoPost.meta.etag, seo: { description: '运营预演' }, dryRun: true });
  assert.equal(seoPreview.data.body.seo.description, '运营预演');
  assert.equal(mcpTool('post_get', { id: seoPost.data.id }).meta.etag, seoPost.meta.etag);

  const articlePath = '/archives/demo-1.html';
  const event = { name: 'article_click', path: articlePath, referrer: 'https://search.example/hidden-query?q=private' };
  const eventResponse = await fetch(origin + '/api/track', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone)' },
    body: JSON.stringify(event),
  });
  assert.equal(eventResponse.status, 204);
  const report = mcpTool('analytics_report', { path: articlePath, source: 'search.example', device: 'mobile', groupBy: 'event' }).data;
  assert.ok(report.items.some(row => row.key === 'article_click' && row.count === 1));
  assert.doesNotMatch(JSON.stringify(report), /private|hidden-query/u);
  assert.match(await check('/admin/analytics-report?groupBy=event'), /文章卡片点击/u);
  const recentDays = new Intl.DateTimeFormat('sv-SE', { timeZone: site.timezone, dateStyle: 'short' });
  const currentDay = recentDays.format(Date.now());
  const priorDay = recentDays.format(Date.now() - 86_400_000);
  const comparison = cli(['analytics', 'compare', '--path', articlePath, '--from', currentDay, '--to', currentDay,
    '--baseline-from', priorDay, '--baseline-to', priorDay], true, opsToken);
  assert.ok(comparison.delta.some(row => row.event === 'article_click' && row.change === 1));

  const modeFields = (mode, login = 'off', apiMode = 'off', allowIps = '') => ({
    csrf, 'public-mode': mode, 'public-match': 'automated', 'public-limit': '1',
    'login-mode': login, 'login-match': 'automated', 'login-limit': '1',
    'api-mode': apiMode, 'api-match': 'automated', 'api-limit': '1', allowIps,
  });
  const crawlerHeaders = { 'User-Agent': 'Googlebot/2.1' };
  await check('/admin/traffic-policy', 303, modeFields('observe'));
  for (let i = 0; i < 2; i++) assert.equal((await fetch(origin + '/robots.txt', { headers: crawlerHeaders })).status, 200);
  assert.match(await check('/admin/traffic-policy?policy=observe'), /\/traffic\/public/u);
  await check('/admin/traffic-policy', 303, modeFields('limit', 'block', 'limit'));
  assert.equal((await fetch(origin + '/robots.txt', { headers: crawlerHeaders })).status, 200);
  const limited = await fetch(origin + '/robots.txt', { headers: crawlerHeaders });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal((await fetch(origin + '/robots.txt', { headers: { 'User-Agent': 'Mozilla/5.0 Firefox/120' } })).status, 200);
  assert.equal((await fetch(origin + adminEntry + '/login', {
    method: 'POST', headers: { ...crawlerHeaders, Origin: origin }, body: new URLSearchParams({ username: 'editor', password }),
  })).status, 403);
  assert.equal((await fetch(origin + '/api/v1/site', { headers: crawlerHeaders })).status, 401);
  assert.equal((await fetch(origin + '/api/v1/site', { headers: crawlerHeaders })).status, 429);
  assert.equal((await fetch(origin + '/api/v1/site', {
    headers: { ...crawlerHeaders, Authorization: 'Bearer ' + opsToken },
  })).status, 200);
  await check('/admin/traffic-policy', 303, modeFields('block', 'off', 'off', '127.0.0.1'));
  assert.equal((await fetch(origin + '/robots.txt', { headers: crawlerHeaders })).status, 200);
  await check('/admin/traffic-policy', 303, modeFields('off'));
  assert.equal((await fetch(origin + '/api/v1/traffic-policy/hits', { headers: { Authorization: 'Bearer ' + readToken } })).status, 401);
  const policyHitsRes = await fetch(origin + '/api/v1/traffic-policy/hits?limit=10', { headers: { Authorization: 'Bearer ' + opsToken } });
  assert.equal(policyHitsRes.status, 200);
  const policyHits = await policyHitsRes.json();
  assert.ok(policyHits.counts.observe > 0 && policyHits.counts.limit > 0);
  assert.ok(policyHits.byRule['scope-policy']?.total >= 2);
  assert.ok(policyHits.items.some(row => row.ip === '127.0.0.1' && row.userAgent === 'Googlebot/2.1' && row.policyRule === 'scope-policy'));
  const cliHits = cli(['security', 'hits', '--policy', 'limit', '--policy-rule', 'scope-policy', '--ip', '127.0.0.1', '--limit', '5'], true, opsToken);
  assert.ok(cliHits.items.length > 0 && cliHits.items.every(row => row.policy === 'limit' && row.policyRule === 'scope-policy' && row.ip === '127.0.0.1'));
  const mcpHits = mcpTool('security_hits', { policy: 'observe', limit: 5 }).data;
  assert.ok(mcpHits.items.some(row => row.policy === 'observe' && typeof row.userAgent === 'string'));

  const backupDir = join(root, 'analytics-backup');
  mkdirSync(backupDir);
  const previousDay = new Intl.DateTimeFormat('sv-SE', { timeZone: site.timezone, dateStyle: 'short' })
    .format(Date.now() - 3 * 86_400_000);
  const historyTotal = 1379;
  const historyArticle = 'post_' + '2'.padStart(26, '0');
  writeFileSync(join(backupDir, 'totals.json'), JSON.stringify({ lifetimeVisits: historyTotal }));
  writeFileSync(join(backupDir, 'views.json'), JSON.stringify({
    [previousDay]: { total: 5, uv: 3, paths: { '/archives/demo-2.html': 5 }, browsers: { '爬虫/工具': 1 } },
  }));
  writeFileSync(join(backupDir, 'post-views.json'), JSON.stringify({ [historyArticle]: 11 }));
  const importArgs = ['analytics', 'import', backupDir, '--from', previousDay, '--through', previousDay, '--timezone', site.timezone];
  const previewHistory = cli([...importArgs, '--dry-run']);
  assert.equal(previewHistory.applied, false);
  assert.equal(previewHistory.increment, historyTotal);
  assert.equal(previewHistory.total, previewHistory.current + historyTotal);
  assert.equal(existsSync(join(env.STATE_DIR, 'analytics/history-imports.json')), false);
  // 爬虫和工具不计入 PV；仅真实浏览器访客计入 PV，且当次打开文章页面即展示 +1 后的阅读数
  const botVisit = await fetch(origin + '/archives/demo-1.html', { headers: { 'User-Agent': 'Googlebot/2.1' } });
  assert.equal(botVisit.status, 200);
  const botViews = Number((await botVisit.text()).match(/>([\d,]+) 阅读<\/span>/u)?.[1]?.replaceAll(',', '') ?? '0');
  const guestVisit = await fetch(origin + '/archives/demo-1.html', {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' },
  });
  assert.equal(guestVisit.status, 200);
  const guestViews = Number((await guestVisit.text()).match(/>([\d,]+) 阅读<\/span>/u)?.[1]?.replaceAll(',', '') ?? '0');
  assert.equal(guestViews, botViews + 1);
  await waitFor(async () =>
    (await (await api('analytics?range=7')).json()).lifetimeVisits === previewHistory.current + 1, '生产访问未计入');
  const readArticleViews = async () => {
    const response = await fetch(origin + '/archives/demo-2.html', { headers: { DNT: '1' } });
    const page = await response.text();
    return Number(page.match(/>([\d,]+) 阅读<\/span>/u)?.[1]?.replaceAll(',', ''));
  };
  const beforeArticle = await readArticleViews();
  const appliedHistory = cli([...importArgs, '--yes']);
  assert.equal(appliedHistory.applied, true);
  assert.equal(appliedHistory.total, previewHistory.total + 1);
  const afterImport = await (await api('analytics?range=7')).json();
  assert.equal(afterImport.lifetimeVisits, appliedHistory.total);
  assert.equal(afterImport.daily.find(day => day.date === previousDay).pv, 5);
  assert.equal(await readArticleViews(), beforeArticle + 16);
  const replayHistory = cli([...importArgs, '--yes']);
  assert.equal(replayHistory.duplicate, true);
  assert.equal(replayHistory.increment, 0);
  assert.equal(replayHistory.total, appliedHistory.total);
  writeFileSync(join(backupDir, 'totals.json'), JSON.stringify({ lifetimeVisits: historyTotal + 1 }));
  const overlapHistory = cli([...importArgs, '--dry-run']);
  assert.equal(overlapHistory.canApply, false);
  assert.deepEqual(overlapHistory.overlapImports, [{ from: previousDay, through: previousDay }]);
  assert.equal(cli([...importArgs, '--yes'], false).code, 'conflict');
  writeFileSync(join(backupDir, 'totals.json'), JSON.stringify({ lifetimeVisits: historyTotal }));
  await stop();
  await start();
  assert.equal(cli([...importArgs, '--yes']).duplicate, true);
  assert.equal((await (await api('analytics?range=7')).json()).lifetimeVisits, appliedHistory.total);

  const enabledModules = YAML.parse(enabledConfig).modules;
  for (const [module, path, marker] of [
    ['posts', '/posts.html', 'href="/posts.html"'], ['moments', '/journals.html', 'href="/journals.html"'],
    ['pages', '/about.html', 'href="/about.html"'], ['archives', '/archives.html', 'href="/archives.html"'],
    ['taxonomy', '/categories.html', 'href="/categories.html"'], ['search', '/search', '/quick-search.js'],
    ['rss', '/rss.xml', 'href="/rss.xml"'], ['seo', '/sitemap.xml'],
    ['links', '/links.html', 'href="/links.html"'], ['photos', '/photos.html', 'href="/photos.html"'],
    ['comments', '/comments/guestbook', '/comments.js'], ['analytics', '/api/presence', 'data-analytics="1"'],
  ]) {
    setSite({ modules: { ...enabledModules, [module]: false } });
    const data = module === 'analytics' ? {} : undefined;
    await waitFor(async () => (await get(path, data)).status === 404, module + ' 未关闭前台路由');
    if (marker) assert.ok(!(await check('/')).includes(marker), module + ' retained ' + marker);
    if (module === 'posts') {
      assert.equal(cli(['post', 'list'], false).code, 'not_found');
      await check('/archives/demo-1.html', 404);
    }
    if (module === 'seo') assert.equal((await get('/llms.txt')).status, 404);
    if (module === 'comments') assert.doesNotMatch(await check('/archives/demo-1.html'), /data-comment-reply-btn|\/comments\.js/u);
    setSite({});
    await waitFor(async () => (await get(path, data)).status === 200, module + ' 未恢复前台路由');
  }
  assert.match(await check('/archives/demo-1.html'), /这是测试留言/u);
  if (withSourceFixture) {
    await check('/admin/theme', 303, { csrf, tab: 'switch', theme: fixtureTheme });
    assert.match(await check('/'), new RegExp(`theme-${fixtureTheme}[^>]*>`));
    assert.match(await check('/'), /自定义源码首页/u);
    const themeCss = await check('/theme.css');
    assert.match(themeCss, /--local-test-color:/u);
    assert.match(await check(`/admin/theme-files?id=${fixtureTheme}&file=Shell.astro`), /本地源码布局/u);
    await check(`/melos-source-themes/${fixtureTheme}/local-theme.js`);
    const group = `/admin/theme?theme=${fixtureTheme}&tab=layout`;
    const preview = `/admin/theme-preview?id=${fixtureTheme}&mode=settings`;
    await check(group, 303, { csrf, tab: 'layout', spacing: '20' });
    assert.match(await check('/'), /--local-test-spacing:20px/u);
    assert.match(await check(preview, 200, { csrf, tab: 'layout', spacing: '24' }), /--local-test-spacing:24px/u);
    assert.match(await check('/'), /--local-test-spacing:20px/u);
    await check(preview, 422, { csrf, tab: 'layout', spacing: '25' });
    assert.equal(YAML.parse(readFileSync(config, 'utf8')).themeOptions[fixtureTheme].fields.spacing, 20);
  }
  await check('/admin/theme', 403, { tab: 'switch', theme: 'minimal' });
  for (const theme of ['minimal', 'ink', ...(withAria ? ['aria'] : [])]) {
    await check('/admin/theme', 303, { csrf, tab: 'switch', theme });
    assert.ok((await check('/')).includes('theme-' + theme));
    const enhanced = theme === 'aria';
    assert.equal((await check('/archives.html')).includes('旧站归档'), enhanced);
    const article = await check('/archives/demo-1.html');
    assert.equal(article.includes('class="article-footer"'), enhanced);
    assert.equal(article.includes('toc-card'), enhanced);
    assert.ok(article.includes('data-comment-reply-btn'));
    assert.doesNotMatch(article, /demo-2[12]\.html|UNPUBLISHED_FIXTURE/);
    if (enhanced) {
      let offset = -1;
      for (const part of ['Demo 1</h1>', '发布于 <time', ' 字', '分钟阅读', '随笔', 'article-attribution"', 'tag-chip"', 'post-pager"', 'related-posts-title"', 'data-comments-root']) {
        offset = article.indexOf(part, offset + 1);
        assert.ok(offset >= 0, part);
      }
    }
    assert.equal((await check('/journals.html')).includes('aria-single-col'), enhanced);
    assert.equal((await check('/posts.html')).includes('aria-feed-card'), enhanced);
    await check('/search?q=Example');
    await check('/search?q=Example&view=results');
    const oldSearch = await get('/browse/search?q=C%2B%2B&p=2');
    assert.equal(oldSearch.status, 301);
    assert.equal(oldSearch.headers.get('location'), '/search?q=C%2B%2B&p=2');
    await check('/links.html');
  }
  if (withAria) {
    const manifest = JSON.parse(readFileSync('src/themes/aria/theme.json'));
    for (const group of manifest.settings) {
      const html = await check('/admin/theme?theme=aria&tab=' + group.id);
      assert.ok(html.includes('name="tab" value="' + group.id + '"'), group.id);
    }
    await check('/admin/theme-extras', 302);
    const reading = '/admin/theme?theme=aria&tab=reading';
    const data = { csrf, tab: 'reading', fontSize: 18, mobileFontSize: 16, lineHeight: 1.8, paragraphGap: 1 };
    const previewPath = '/admin/theme-preview?id=aria&mode=settings';
    const beforePreview = readFileSync(config, 'utf8');
    assert.equal((await fetch(origin + adminPath(previewPath), { redirect: 'manual' })).status, 302);
    await check(previewPath, 403, { ...data, csrf: 'invalid' });
    await check(previewPath, 422, { ...data, fontSize: 45 });
    await check(previewPath, 422, { ...data, tab: 'transfer' });
    const preview = await get(previewPath, data);
    assert.equal(preview.status, 200);
    assert.match(preview.headers.get('cache-control'), /no-store/u);
    assert.equal(preview.headers.get('x-robots-tag'), 'noindex, nofollow');
    const html = await preview.text();
    assert.match(html, /未保存的主题设置预览/u);
    assert.match(html, /--aria-reading-size:18px/u);
    assert.match(html, /data-reading-id/u);
    assert.doesNotMatch(html, /UNPUBLISHED_FIXTURE/u);
    const momentPreview = await check(previewPath, 200, {
      csrf, tab: 'moments', momentsTitle: '临时动态标题', momentsEmptyText: '暂时没有', momentsEffect: 'fade', momentsMaxHeight: 480,
    });
    assert.match(momentPreview, /id="moments-title"[^>]*>临时动态标题/u);
    const homePreview = await check(previewPath, 200, {
      csrf, tab: 'home', editCarousel: '1', carousel: 'on', carouselSource: 'manual',
      carouselCount: 2, carouselStyle: 'cinema', carouselRatio: '5:2', carouselImageFit: 'contain', carouselAutoplayEditor: '1', carouselAutoplay: 'on', carouselInterval: 5, carouselItems: '临时精选 | /posts/demo-2',
    });
    assert.match(homePreview, /href="\/archives\/demo-2\.html"[^>]*>[\s\S]*?临时精选/u);
    assert.match(homePreview, /data-interval="5" data-variant="cinema" data-ratio="5:2" data-image-fit="contain"/u);
    const backdropPreview = await check(previewPath, 200, {
      csrf, tab: 'appearance', colorMode: 'light', accentLight: '#fb6c28', accentDark: '#9999ff',
      bgColorLight: '#eef4f9', bgColorDark: '#242830', likeEffect: 'pulse',
    });
    assert.match(backdropPreview, /--aria-bg:#eef4f9/u);
    assert.match(backdropPreview, /--aria-bg:#242830/u);
    assert.match(backdropPreview, /aria-no-grid/u);
    const cssPreview = await check('/admin/theme-preview?id=aria', 200, { csrf, css: 'body { --local-draft-css: 1; }' });
    assert.match(cssPreview, /--local-draft-css: 1/u);
    assert.equal(readFileSync(config, 'utf8'), beforePreview);
    await check(reading, 422, { ...data, fontSize: 45 });
    assert.ok((await check('/')).includes('--aria-reading-size:17px'));
    await check(reading, 303, data);
    assert.ok((await check('/')).includes('--aria-reading-size:18px'));
    assert.ok((await check('/admin/theme-preview?id=aria')).includes('is-home'));
    assert.match(await check('/admin/theme?theme=aria&tab=home'), /name="carousel"/u);
    assert.doesNotMatch(await check('/admin/theme?theme=aria&tab=pages'), /name="carousel"/u);
    assert.match(await check('/admin/theme?theme=aria&tab=nav_footer'), /name="social_email"/u);
    assert.doesNotMatch(await check('/admin/theme?theme=aria&tab=code_social'), /name="social_email"/u);
    const searchSettings = '/admin/theme?theme=aria&tab=search';
    assert.match(await check(searchSettings), /name="searchSubtitle"/u);
    assert.doesNotMatch(await check('/search'), /class="search-subtitle"|class="search-panel-artwork"/u);
    const searchFile = new FormData();
    searchFile.set('csrf', csrf);
    const transparentPng = await sharp({
      create: { width: 128, height: 128, channels: 4, background: { r: 20, g: 40, b: 60, alpha: .5 } },
    }).png().toBuffer();
    searchFile.set('image', new File([transparentPng], 'icon.png', { type: 'image/png' }));
    const uploaded = await get('/admin/brand-upload?kind=searchTitleIcon', searchFile);
    assert.equal(uploaded.status, 303);
    assert.match(uploaded.headers.get('location'), /tab=search&msg=/u);
    const searchIcon = YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aria.search.searchTitleIcon;
    const asset = await get(searchIcon);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-type'), 'image/webp');
    await check(searchSettings, 303, {
      csrf, tab: 'search', searchSubtitle: '探索博客星系', searchPlaceholder: '试试笔记',
      searchColorfulTopics: 'on', searchOutlinedTopics: 'on', searchTitleIcon: searchIcon,
      searchBanner: 'https://example.org/search.webp',
    });
    const customSearch = await check('/search');
    assert.match(customSearch, /class="search-subtitle"[^>]*>探索博客星系/u);
    assert.match(customSearch, /placeholder="试试笔记"/u);
    assert.match(customSearch, /class="search-topic-icon"/u);
    assert.match(customSearch, /class="search-panel-artwork"[^>]*src="https:\/\/example\.org\/search\.webp"/u);
    assert.match(await check('/search?view=recommendations'), /search-recommendation-topic is-outlined/u);
    assert.doesNotMatch(await check('/search?view=results&q=Demo'), /search-subtitle|search-panel-artwork/u);
    const pageSettings = '/admin/theme?theme=aria&tab=pages';
    const sectionCover = 'https://example.org/section-banner.webp';
    assert.match(await check(pageSettings), /name="sectionBanner_moments"/u);
    await check(pageSettings, 303, {
      csrf, tab: 'pages', archiveTitle: '旧站归档', archivePeriod: 'month', tagsTitle: '标签',
      categoriesTitle: '分类', photosTitle: '相册', linksTitle: '友情链接', guestbookTitle: '留言板',
      articleAside: 'on', photosGap: 16, sectionBanner_moments: sectionCover,
    });
    assert.match(await check('/journals.html'), /class="page-banner-image"[^>]*src="https:\/\/example\.org\/section-banner\.webp"/u);
    for (const route of ['/archives.html', '/tags.html', '/categories.html', '/categories/%E9%9A%8F%E7%AC%94.html']) {
      const html = await check(route);
      assert.match(html, /<header class="page-banner/u, route);
      assert.equal((html.match(/<h1\b/gu) ?? []).length, 1, route);
    }
    assert.match(await check('/categories/%E9%9A%8F%E7%AC%94.html'), /class="page-banner-back"[^>]*href="\/categories\.html"/u);
    const aboutId = 'page_01JZ8Y5P1Q2R3S4T5V6W7X8Y9Z';
    const editAbout = '/admin/edit?type=page&id=' + aboutId;
    for (const banner of ['show', 'hide']) {
      const editor = await check(editAbout);
      const etag = editor.match(/name="etag" value="([^"]+)"/u)?.[1].replaceAll('&quot;', '"');
      assert.ok(etag);
      await check(editAbout, 303, {
        csrf, kind: 'page', id: aboutId, etag, intent: 'save', title: '关于',
        slug: 'about', body: '关于本站', banner, cover: sectionCover,
      });
      const about = await check('/about.html');
      assert.equal(about.includes('class="page-banner-image"'), banner === 'show');
      assert.equal((about.match(/<h1\b/gu) ?? []).length, 1);
    }
    if (process.env.MELOS_BROWSER_DIR) {
      const { verifyAdminSettings } = await import('./test-browser.mjs');
      await verifyAdminSettings(origin, cookie, adminEntry);
    }
    await check('/aria-theme.js');
    const aside = '/admin/theme?theme=aria&tab=aside';
    const order = { csrf, tab: 'aside', aside_enable: 'on', aside_showMoments: 'on', aside_showLatestPosts: 'on', aside_showTags: 'on',
      aside_showSiteStatsCard: 'on', aside_siteStatsItems: 'posts',
      aside_secondaryCategories: 'on', aside_secondaryUpdatedPosts: 'on',
      weight_stats: 1, weight_moments: 2, weight_tags: 0, weight_author: 10 };
    await check(aside, 422, { ...order, weight_author: 1000 });
    await check(aside, 303, order);
    const sidebar = (await check('/')).split('class="aria-aside"')[1];
    assert.ok(sidebar.includes('aside-moment-list') && sidebar.indexOf('aside-moment-list') < sidebar.indexOf('author-avatar'));
    assert.ok(!sidebar.includes('tag-cloud'));
    const adFields = { ...order, aside_showStats: 'on', aside_authorStats_editor: '1',
      aside_authorStats_1: 'posts', aside_authorStats_2: 'categories', aside_authorStats_3: 'tags',
      aside_ads_editor: '1', aside_ad_switches: '1', aside_ad_title_posts: '测试广告', aside_ad_href_posts: '/links.html' };
    await check(aside, 303, adFields);
    const disabledAdSettings = YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aside;
    assert.deepEqual(disabledAdSettings.authorStats, ['posts', 'categories', 'tags']);
    assert.equal(disabledAdSettings.ads.posts.enabled, false);
    assert.equal(disabledAdSettings.ads.posts.title, '测试广告');
    assert.doesNotMatch(await check('/posts.html'), /class="melos-ad-placement"/u);
    await check(aside, 303, { ...adFields, aside_ad_enabled_posts: 'on' });
    assert.match(await check('/posts.html'), /class="melos-ad-placement"/u);
    await check(aside, 303, { ...order, aside_ads_editor: '1' });
    await check(aside, 303, { ...order, weight_popular: 0 });
    assert.doesNotMatch(await check('/'), /id="aside-popular-title"/u);
    await check(aside, 303, order);
    const transfer = '/admin/theme?theme=aria&tab=transfer';
    const original = JSON.parse(await check(transfer + '&download=1'));
    assert.equal(original.fields.fontSize, 18);
    async function submission(action, value) {
      const form = new FormData();
      const revision = (await check(transfer)).match(/name="revision" value="([a-f0-9]+)"/)?.[1];
      assert.ok(revision);
      for (const [key, v] of Object.entries({ csrf, action, revision, confirm: 'on', theme: 'aria', tab: 'transfer' })) form.set(key, v);
      if (value) form.set('config', new File([JSON.stringify(value)], 'style.json', { type: 'application/json' }));
      return form;
    }
    const reset = await submission('reset');
    reset.delete('confirm');
    await check(transfer, 422, reset);
    reset.set('confirm', 'on');
    await check(transfer, 303, reset);
    assert.ok((await check('/')).includes('--aria-reading-size:15.5px'));
    await check(transfer, 422, reset);
    await check(transfer, 422, await submission('import', { ...original, theme: 'ink' }));
    for (const homeColumns of ['1', '3', '2']) {
      const value = { ...original, layout: { ...original.layout, homeColumns } };
      await check(transfer, 303, await submission('import', value));
      assert.deepEqual(JSON.parse(await check(transfer + '&download=1')), value);
      for (const path of ['/', '/admin/theme-preview?id=aria']) {
        const page = await check(path);
        assert.equal(page.includes('aria-single-col'), homeColumns === '1');
        assert.equal(page.includes('aria-label="首页补充侧栏"'), homeColumns === '3');
        assert.equal(page.includes('id="aside-popular-title"'), homeColumns !== '1');
        assert.equal(page.includes('class="aria-home-intro"'), homeColumns === '1');
        assert.match(page, /aria-label="精选文章"/u);
      }
      assert.ok(!(await check('/posts.html')).includes('aria-single-col'));
      if (process.env.MELOS_BROWSER_DIR) {
        const { verifyLayout } = await import('./test-browser.mjs');
        await verifyLayout(origin, homeColumns);
      }
    }
    const beforeColumns = readFileSync(config, 'utf8');
    const { sidebarLabels } = await import('../src/themes/aria/sidebar.ts');
    function columnFields(columns) {
      return Object.fromEntries(Object.entries(columns).flatMap(([side, ids]) =>
        Object.keys(sidebarLabels).map(id => [`aside_${side}_${id}`, (ids.indexOf(id) + 1) * 10]),
      ));
    }
    const left = ['updated', 'categories', 'popular', 'countdown'];
    const right = ['author', 'moments', 'popular', 'countdown'];
    const three = { ...order, aside_column_order: '1', aside_homeColumns: '3', aside_position: 'right',
      aside_showLifeCountdown: 'on', authorBanner: 'https://example.org/author-cover.svg',
      authorAvatarBackground: '#534031', authorBio: '保持热爱，无限进步',
      ...columnFields({ left, right }) };
    const asideHtml = (page, side) => page.match(new RegExp(`<aside[^>]*data-sidebar-side="${side}"[^>]*>([\\s\\S]*?)<\\/aside>`, 'u'))?.[1];
    const hasOrder = (html, labels) => {
      assert.ok(html);
      let last = -1;
      for (const label of labels) {
        const next = html.indexOf(label, last + 1);
        assert.ok(next > last, label);
        last = next;
      }
    };
    await check(aside, 422, { ...three, aside_left_updated: 1000 });
    await check(aside, 422, { ...three, authorAvatarBackground: 'red' });
    const staged = await check(previewPath, 200, three);
    hasOrder(asideHtml(staged, 'left'), ['最近更新', '分类目录', '热门文章']);
    assert.match(asideHtml(staged, 'right'), /class="author-banner"[^>]*>\s*<img[^>]*src="https:\/\/example\.org\/author-cover\.svg"/u);
    assert.equal(readFileSync(config, 'utf8'), beforeColumns);
    await check(aside, 303, three);
    const homepage = await check('/');
    hasOrder(asideHtml(homepage, 'left'), ['最近更新', '分类目录', '热门文章', '人生倒计时']);
    hasOrder(asideHtml(homepage, 'right'), ['author-avatar', '最近动态', '热门文章', '人生倒计时']);
    assert.match(asideHtml(homepage, 'right'), /class="author-avatar[^"]*"[^>]*style="background-color:#534031"/u);
    assert.match(homepage, /class="directory-mark[^"]*"[^>]*style="background-color:#534031"/u);
    assert.match(homepage, /class="author-slogan">保持热爱，无限进步<\/p>/u);
    assert.match(homepage, /class="directory-identity"[^>]*>[^]*?<span class="directory-description"[^>]*>保持热爱，无限进步<\/span>/u);
    assert.equal((homepage.match(/id="aside-popular-title"/gu) ?? []).length, 1);
    const savedAside = YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aside;
    assert.deepEqual(savedAside.columns, { left, right });
    assert.equal(savedAside.authorBanner, three.authorBanner);
    assert.equal(savedAside.authorAvatarBackground, three.authorAvatarBackground);
    assert.equal(savedAside.authorBio, three.authorBio);
    if (process.env.MELOS_BROWSER_DIR) {
      const { verifyIndependentSidebars, verifySidebarEditor } = await import('./test-browser.mjs');
      await verifyIndependentSidebars(origin, 'three');
      await verifySidebarEditor(origin, cookie, adminEntry);
      await check(aside, 303, three);
    }
    for (const side of ['left', 'right']) {
      await check(aside, 303, { ...three, aside_homeColumns: '2', aside_position: side });
      const page = await check('/');
      assert.ok(asideHtml(page, side));
      assert.equal(asideHtml(page, side === 'left' ? 'right' : 'left'), undefined);
      assert.deepEqual(YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aside.columns, { left, right });
      if (process.env.MELOS_BROWSER_DIR) {
        const { verifyIndependentSidebars } = await import('./test-browser.mjs');
        await verifyIndependentSidebars(origin, side);
      }
    }
    await check(aside, 303, { ...three, ...columnFields({ left, right: [] }) });
    assert.equal(asideHtml(await check('/'), 'right')?.trim(), '');
    if (process.env.MELOS_BROWSER_DIR) {
      const { verifyIndependentSidebars } = await import('./test-browser.mjs');
      await verifyIndependentSidebars(origin, 'only-left');
    }
    const { sidebarPages } = await import('../src/themes/aria/sidebar.ts');
    const pageConfigs = {
      article: { left: ['toc', 'updated'], right: ['author', 'comments', 'popular'] },
      links: { left: ['author'], right: [] },
      archives: { left: [], right: [] },
      moments: { left: [], right: ['author', 'countdown'] },
      categories: { left: [], right: ['updated'] },
      search: { left: [], right: ['author'] },
    };
    const profileForm = (configs, enabled = true) => {
      const params = new URLSearchParams({ ...three, aside_page_columns: '1' });
      if (!enabled) params.delete('aside_enable');
      for (const page of sidebarPages) {
        const columns = configs[page];
        params.set(`aside_page_${page}`, columns ? 'custom' : 'default');
        if (columns) for (const [side, cards] of Object.entries(columns)) {
          for (const card of cards) params.append(`aside_page_${page}_${side}_cards`, card);
        }
      }
      return params;
    };
    const duplicate = profileForm(pageConfigs);
    duplicate.append('aside_page_links_left_cards', 'author');
    await check(aside, 422, duplicate);
    await check(aside, 303, profileForm(pageConfigs));
    assert.deepEqual(YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aside.pageColumns, pageConfigs);
    const articleAside = await check('/archives/demo-1.html');
    hasOrder(asideHtml(articleAside, 'left'), ['文章目录', '最近更新']);
    hasOrder(asideHtml(articleAside, 'right'), ['author-avatar', '最新评论', '热门文章']);
    const secondArticle = await check('/archives/demo-2.html');
    hasOrder(asideHtml(secondArticle, 'right'), ['author-avatar', '最新评论', '热门文章']);
    hasOrder(asideHtml(await check('/links.html'), 'left'), ['author-avatar']);
    assert.doesNotMatch(await check('/archives.html'), /data-sidebar-side=/u);
    for (const path of ['/journals.html', '/journals.html?p=2', '/moments/moment_' + '5'.padStart(26, '0')]) {
      const page = await check(path);
      assert.equal(asideHtml(page, 'left'), undefined);
      hasOrder(asideHtml(page, 'right'), ['author-avatar', '人生倒计时']);
    }
    hasOrder(asideHtml(await check('/categories.html'), 'right'), ['最近更新']);
    hasOrder(asideHtml(await check('/search'), 'right'), ['author-avatar']);
    assert.doesNotMatch(asideHtml(await check('/'), 'right'), /最新评论/u);
    await check(aside, 303, profileForm(pageConfigs, false));
    assert.doesNotMatch(await check('/links.html'), /data-sidebar-side=/u);
    await check(aside, 303, profileForm({}));
    assert.equal(YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria.aside.pageColumns, undefined);
    assert.doesNotMatch(await check('/links.html'), /data-sidebar-side=/u);
    writeFileSync(config, beforeColumns);
    await waitFor(async () => !(await check('/')).includes('aria-label="左侧栏"'), '旧侧栏测试配置未恢复');
  } else {
    await check('/admin/theme?theme=aria', 404);
    await check('/admin/theme', 422, { csrf, tab: 'switch', theme: 'aria' });
  }
  const saved = YAML.parse(readFileSync(config, 'utf8')).themeOptions.aria;
  assert.equal(saved.aria.archiveTitle, '旧站归档');
  assert.equal(saved.fields.fontSize, withAria ? 18 : 17);
  await stop();
  // Recheck the legacy article sidebar switch independently of the home layout.
  const restarted = YAML.parse(readFileSync(config, 'utf8'));
  restarted.themeOptions.aria.aria.articleAside = false;
  restarted.modules.comments = false;
  restarted.modules.analytics = false;
  if (fixtureTheme) {
    restarted.theme = fixtureTheme;
    restarted.themeOptions[fixtureTheme] ??= { fields: { spacing: 20 } };
  }
  restarted.post = { ...restarted.post, showPager: false, showCopyright: false, showReadingTime: false, showCopyrightNotice: false };
  writeFileSync(config, YAML.stringify(restarted));
  await start();
  const simple = await check('/archives/demo-1.html');
  assert.equal(simple.includes('aria-single-col'), withAria && !fixtureTheme);
  assert.doesNotMatch(simple, /data-comments-root|comments\.js|class="post-pager"|class="article-attribution"|class="article-notice"|分钟阅读/);
  const restartedHome = await check('/');
  assert.ok(restartedHome.includes(withSourceFixture ? '自定义源码首页' : withAria && !fixtureTheme ? '--aria-reading-size:18px' : 'theme-ink'));
  if (fixtureTheme) {
    assert.equal(YAML.parse(readFileSync(config, 'utf8')).themeOptions[fixtureTheme].fields.spacing, 20);
    if (!withSourceFixture) assert.match(await check('/admin/theme'), /当前主题未安装/u);
  }
  assert.doesNotMatch(restartedHome, /id="aside-popular-title"|role="tab"[^>]+sort=hot/u);
  const reloaded = await api('moments/' + draft.id);
  assert.equal(reloaded.status, 200);
  assert.equal((await reloaded.json()).etag, draft.etag);
  writeFileSync(config, YAML.stringify({ ...restarted, modules: { ...restarted.modules, comments: true } }));
  await waitFor(async () => (await get('/comments/guestbook')).status === 200, '评论快照样例未载入');
  const out = join(root, 'snapshot');
  const exported = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/export-static.ts', origin, out], { env, stdio: 'inherit', timeout: 60000 });
  assert.equal(exported.status, 0);
  await stop();
  const html = file => readFileSync(join(out, file), 'utf8');
  assert.ok(html('journals.html').includes('href="journals~page-2.html"'));
  assert.ok(html('journals~page-2.html').includes('href="journals.html"'));
  assert.ok(html('posts.html').includes('href="posts~page-2.html"'));
  assert.ok(html('index.html').includes('href="index~page-2.html#home-posts"'));
  assert.ok(html('tags/Melos.html').includes('Melos~page-2.html'));
  const categoryFile = encodeURIComponent('随笔');
  assert.ok(html('categories/' + categoryFile + '.html').includes(encodeURIComponent(categoryFile) + '~page-2.html'));
  assert.ok(html('categories/' + categoryFile + '~page-2.html').includes(encodeURIComponent(categoryFile) + '.html'));
  assert.ok(existsSync(join(out, 'friend-links.js')));
  assert.ok(existsSync(join(out, 'branding', brandName)));
  assert.match(html('archives/demo-1.html'), /这是测试留言/u);
  assert.doesNotMatch(html('archives/demo-1.html'), /data-comment-reply-btn|class="cmt-pager"|\/comments\.js/u);
  if (withSourceFixture) {
    assert.ok(existsSync(join(out, 'melos-source-themes', fixtureTheme, 'local-theme.js')));
    assert.ok(existsSync(join(out, 'melos-source-themes', fixtureTheme, 'test-badge.svg')));
    assert.match(html('theme.css'), new RegExp(`url\\("melos-source-themes/${fixtureTheme}/test-badge.svg"\\)`));
  }
  if (withAria && !fixtureTheme) {
    assert.ok(existsSync(join(out, 'footer-directory.js')));
    assert.ok(html('index.html').includes('https://example.org/logo.svg'));
  }
  await verifySnapshot(out);
  const exampleCollections = ['posts', 'moments', 'pages'];
  for (const collection of exampleCollections) renameSync(join(content, collection), join(root, collection));
  const emptyConfig = { ...restarted, links: [] };
  writeFileSync(config, YAML.stringify(emptyConfig));
  await start();
  const empty = await check('/journals.html');
  assert.match(empty, /class="moments-empty".*返回首页/s);
  assert.doesNotMatch(empty, /class="moments-pages"|class="moment-card"/);
  assert.match(await check('/archives.html'), /暂无已发布内容/);
  assert.match(await check('/categories.html'), /暂无分类/);
  assert.match(await check('/tags.html'), /暂无标签/);
  const emptyLinks = await check('/links.html');
  assert.match(emptyLinks, /还没有已发布的友链/u);
  assert.match(emptyLinks, /data-random-friend hidden/u);
  await stop();
  for (const collection of exampleCollections) renameSync(join(root, collection), join(content, collection));
  const disabled = YAML.parse(readFileSync(config, 'utf8'));
  disabled.modules = Object.fromEntries(Object.keys(disabled.modules).map(k => [k, false]));
  writeFileSync(config, YAML.stringify(disabled));
  await start();
  assert.doesNotMatch(await check('/'), /\/quick-search\.js|class="feed-random"|id="aside-popular-title"|data-footer-friends/u);
  const notFound = await check('/missing-public-fixture', 404);
  assert.doesNotMatch(notFound, /class="nf-search"|data-search-open|浏览归档|全部文章/);
  assert.match(notFound, /返回首页/);
  await check('/admin/theme');
  for (const kind of ['posts','moments','pages']) {
    for (const method of ['GET','POST','PATCH','DELETE']) {
      const res = await api(kind + (['PATCH','DELETE'].includes(method) ? '/missing' : ''), method);
      assert.equal(res.status, 404);
      assert.equal((await res.json()).code, 'not_found');
    }
  }
  console.log('已验证发布状态、模块禁用及离线快照');
  console.log('已验证安装、会话、主题切换、配置保留与重启', withAria ? 'Aria' : 'Ink + Minimal');
  await stop();
  env.CONTENT_DIR = join(root, 'welcome-content');
  env.STATE_DIR = join(root, 'welcome-state');
  cookie = '';
  adminEntry = '';
  await start();
  assert.doesNotMatch(await check('/'), /Hello World/u);
  const welcomeSetup = await check('/admin/setup', 200, { title: '新站', username: 'editor', password, confirm: password });
  const welcomeToken = welcomeSetup.match(/id="setup-api-token"[^>]*>([^<]+)</u)?.[1];
  assert.ok(welcomeToken);
  const welcomeAuth = { Authorization: 'Bearer ' + welcomeToken };
  const welcomeHome = await check('/');
  assert.match(welcomeHome, /Hello World/u);
  const welcomeHref = welcomeHome.match(/href="([^"]*\/hello-world[^"]*)"/u)?.[1];
  assert.ok(welcomeHref, '首页没有示例文章入口');
  assert.match(await check(welcomeHref), /<h1[^>]*>Hello World<\/h1>/u);
  const welcomePosts = async () => (await fetch(origin + '/api/v1/posts?status=published', { headers: welcomeAuth })).json();
  assert.equal((await welcomePosts()).total, 1);
  await stop();
  await start();
  assert.equal((await welcomePosts()).total, 1);
  await check('/admin/setup', 404);
  const welcomeFile = readdirSync(join(env.CONTENT_DIR, 'posts')).find(name => name.endsWith('.md'));
  assert.ok(welcomeFile);
  const welcomeItem = await (await fetch(origin + '/api/v1/posts/' + welcomeFile.slice(0, -3), { headers: welcomeAuth })).json();
  assert.equal((await fetch(origin + '/api/v1/posts/' + welcomeItem.id, {
    method: 'DELETE', headers: { ...welcomeAuth, 'If-Match': welcomeItem.etag },
  })).status, 204);
  await stop();
  await start();
  assert.equal((await welcomePosts()).total, 0);
  assert.doesNotMatch(await check('/'), /Hello World/u);
  console.log('已验证新站示例文章、重启后不重复生成及删除后不恢复');
} finally {
  await stop();
  rmSync(root, { recursive: true, force: true });
}
