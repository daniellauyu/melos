import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { parseRedirectLines, permalinksSchema, type Permalinks } from '../src/schema/permalinks';
import { siteSettingsPatchSchema } from '../src/schema/site-settings';
import { contentPath, legacyPublicRedirect, postListPath, resolvePublicRoute, sectionPath, taxonomyPath } from '../src/services/permalinks';
import { runExtra } from '../cli/extra';
import { menuFor } from '../src/services/view';
import { ContentRepo } from '../src/store/repo';

let directory: string;
let repo: ContentRepo;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'melos-permalinks-'));
  await writeFile(join(directory, 'site.yml'), 'title: Test\nurl: https://example.test\ntimezone: UTC\nmodules: {}\n');
  repo = new ContentRepo(directory);
  await repo.load();
});
afterEach(async () => rm(directory, { recursive: true, force: true }));

it('文章列表使用伪静态后缀，兼容旧入口和已占用 posts 前缀的站点', async () => {
  expect(postListPath(repo.site())).toBe('/posts.html');
  for (const incoming of ['/posts', '/posts/', '/posts.html']) {
    expect(resolvePublicRoute(repo, incoming)).toMatchObject({ module: 'posts', path: '/posts.html', internal: '/posts' });
  }
  await repo.updateSite({ modules: { ...repo.site().modules, taxonomy: true } });
  expect(menuFor(repo.site(), repo)).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: '文章', href: '/posts.html' }),
    expect.objectContaining({ label: '标签', href: '/tags.html' }),
  ]));
  await repo.updateSite({ permalinks: permalinksSchema.parse({ archives: 'posts', suffix: '.htm' }) });
  expect(resolvePublicRoute(repo, '/posts.htm')?.section).toBe('archives');
  expect(resolvePublicRoute(repo, '/posts.html')).toBeUndefined();
  expect(resolvePublicRoute(repo, '/posts/list/index.htm')).toMatchObject({ module: 'posts', internal: '/posts' });
});

it('默认使用归档前缀和文章别名，并解析当前格式中的历史别名', async () => {
  const post = await repo.create('post', { title: '文章', slug: 'old-title', body: '正文', draft: false });
  const updated = await repo.update('post', post.id, { slug: 'example' });
  const path = '/archives/example.html';
  expect(contentPath(updated, repo.site())).toBe(path);
  for (const incoming of [path, '/archives/old-title.html']) {
    expect(resolvePublicRoute(repo, incoming)).toMatchObject({ module: 'posts', path, internal: '/posts/example' });
  }
  expect(resolvePublicRoute(repo, '/posts/example')).toBeUndefined();
  await repo.update('post', post.id, { draft: true });
  for (const incoming of [path, '/posts/old-title', '/archives/old-title.html']) {
    expect(resolvePublicRoute(repo, incoming)).toBeUndefined();
  }
});

it('文章所有结构都与配置互通，日期错误和 ID 与别名不匹配时拒绝匹配', async () => {
  const post = await repo.create('post', { title: '文章', slug: 'example', body: '正文', draft: false });
  const date = post.meta.publishedAt!.slice(0, 10).replaceAll('-', '/');
  const styles: Record<Permalinks['postStyle'], string> = {
    slug: 'example',
    year: `${date.slice(0, 4)}/example`,
    month: `${date.slice(0, 7)}/example`,
    day: `${date}/example`,
    id: post.id,
    'id-slug': `${post.id}/example`,
  };
  for (const [style, part] of Object.entries(styles)) {
    await repo.updateSite({ permalinks: permalinksSchema.parse({ archives: 'writing', suffix: '.htm', postStyle: style }) });
    const path = `/writing/${part}.htm`;
    expect(contentPath(post, repo.site())).toBe(path);
    expect(resolvePublicRoute(repo, path)?.item?.id).toBe(post.id);
    expect(resolvePublicRoute(repo, '/posts/example')).toBeUndefined();
  }
  expect(resolvePublicRoute(repo, `/writing/${post.id}/different.htm`)).toBeUndefined();
  await repo.updateSite({ permalinks: permalinksSchema.parse({ postStyle: 'day' }) });
  expect(resolvePublicRoute(repo, '/archives/2000/01/01/example.html')).toBeUndefined();
});

it('支持自定义前缀、分类别名和二级页面路径，并校验路径冲突', async () => {
  const page = await repo.create('page', { title: '关于', slug: 'about', body: '正文', draft: false });
  await expect(repo.updateSite({ permalinks: permalinksSchema.parse({ links: 'about' }) })).rejects.toThrow('页面别名冲突');
  await repo.updateSite({
    permalinks: permalinksSchema.parse({ categories: 'topics', journals: 'notes', links: 'about', pageStyle: 'nested' }),
    categories: [{ id: 'cat', name: '技术', slug: 'tech', parent: null, cover: '', description: '' }],
  });
  expect(contentPath(page, repo.site())).toBe('/pages/about.html');
  expect(resolvePublicRoute(repo, '/about')).toBeUndefined();
  expect(resolvePublicRoute(repo, '/pages/about.html')?.item?.id).toBe(page.id);
  expect(resolvePublicRoute(repo, '/about.html')?.module).toBe('links');
  expect(sectionPath(repo.site(), 'journals')).toBe('/notes.html');
  expect(taxonomyPath(repo.site(), 'categories', '技术')).toBe('/topics/tech.html');
  expect(resolvePublicRoute(repo, '/topics/tech.html')).toMatchObject({ term: '技术', module: 'taxonomy' });
  expect(resolvePublicRoute(repo, '/tags/C%2FC%2B%2B.html')?.term).toBe('C/C++');
  expect(permalinksSchema.safeParse({ archives: 'admin' }).success).toBe(false);
  expect(permalinksSchema.safeParse({ archives: 'tags' }).success).toBe(false);
  expect(permalinksSchema.safeParse({ photos: 'cover-image', suffix: '.js' }).success).toBe(false);
});

it('多次修改前缀后只解析当前站点链接', async () => {
  const post = await repo.create('post', { title: '文章', slug: 'my-slug', body: '正文', draft: false });
  for (const prefix of ['posts', 'archives', 's']) {
    await repo.updateSite({ permalinks: permalinksSchema.parse({ archives: prefix }) });
    expect(contentPath(post, repo.site())).toBe(`/${prefix}/my-slug.html`);
    for (const candidate of ['posts', 'archives', 's']) {
      const route = resolvePublicRoute(repo, `/${candidate}/my-slug.html`);
      expect(route?.item?.id).toBe(candidate === prefix ? post.id : undefined);
    }
  }
  expect(resolvePublicRoute(repo, '/browse/archives')).toBeUndefined();
  expect(resolvePublicRoute(repo, '/moments')).toBeUndefined();
});

it('兼容旧站分页、分类标签无后缀及标签大小写跳转', async () => {
  await repo.updateSite({
    modules: { ...repo.site().modules, posts: true, archives: true, taxonomy: true, moments: true, links: true },
  });
  await repo.create('post', { title: 'GPT', slug: 'gpt-post', body: '正文', draft: false, tags: ['chatGPT', 'Python'] });
  await repo.create('post', { title: 'Py', slug: 'py-post', body: '正文', draft: false, tags: ['python'] });

  expect(legacyPublicRedirect(repo, '/page/1')).toBe('/posts.html');
  expect(legacyPublicRedirect(repo, '/page/6')).toBe('/posts.html?page=6');
  expect(legacyPublicRedirect(repo, '/page/2.html')).toBe('/posts.html?page=2');
  expect(legacyPublicRedirect(repo, '/archives')).toBe('/archives.html');
  expect(legacyPublicRedirect(repo, '/categories')).toBe('/categories.html');
  expect(legacyPublicRedirect(repo, '/tags')).toBe('/tags.html');
  expect(legacyPublicRedirect(repo, '/journals')).toBe('/journals.html');
  expect(legacyPublicRedirect(repo, '/links')).toBe('/links.html');
  expect(legacyPublicRedirect(repo, '/tags/pandas')).toBe('/tags/pandas.html');
  expect(legacyPublicRedirect(repo, '/tags/chatgpt/page/1.html')).toBe('/tags/chatGPT.html');
  expect(legacyPublicRedirect(repo, '/tags/chatgpt/page/2.html')).toBe('/tags/chatGPT.html?p=2');

  expect(resolvePublicRoute(repo, '/tags/chatgpt.html')).toMatchObject({
    path: '/tags/chatGPT.html', term: 'chatGPT', categoryRedirect: true,
  });
  // 同时存在 Python 与 python 时，精确大小写不互相跳转
  expect(resolvePublicRoute(repo, '/tags/python.html')).toMatchObject({
    path: '/tags/python.html', term: 'python', categoryRedirect: false,
  });
});

it('支持后台可开关的旧站大写下划线文章、无后缀页面、sitemap.html 及自定义 301 重定向', async () => {
  await repo.updateSite({
    modules: { ...repo.site().modules, posts: true, pages: true, seo: true },
  });
  await repo.create('post', {
    title: '人生就是一场修行',
    slug: 'life-is-a-practice',
    body: '正文',
    draft: false,
  });
  await repo.create('post', {
    title: '关于注册登录的那些细节梳理（一）',
    slug: 'about-the-details-of-the-registration-login-part1',
    body: '正文',
    draft: false,
  });
  await repo.create('post', {
    title: '草稿文章',
    slug: 'draft-secret-post',
    body: '草稿',
    draft: true,
  });
  await repo.create('page', {
    title: '关于',
    slug: 'about',
    body: '关于我',
    draft: false,
  });

  // 默认开启 legacySlugRedirect
  expect(legacyPublicRedirect(repo, '/archives/Life_is_a_practice.html')).toBe('/archives/life-is-a-practice.html');
  expect(legacyPublicRedirect(repo, '/About_the_details_of_the_registration_login_part1.html')).toBe(
    '/archives/about-the-details-of-the-registration-login-part1.html',
  );
  expect(legacyPublicRedirect(repo, '/about')).toBe('/about.html');
  expect(legacyPublicRedirect(repo, '/sitemap.html')).toBe('/sitemap.xml');
  // 草稿文章绝不重定向泄露
  expect(legacyPublicRedirect(repo, '/archives/Draft_secret_post.html')).toBeUndefined();

  // 关闭自动兼容开关后不再触发自动兜底，但自定义 301 规则仍生效
  await repo.updateSite({
    permalinks: permalinksSchema.parse({
      legacySlugRedirect: false,
      redirects: [
        { from: '/bookshelf', to: '/about.html' },
        { from: '/old-guide.html', to: '/archives/life-is-a-practice.html' },
      ],
    }),
  });
  expect(legacyPublicRedirect(repo, '/archives/Life_is_a_practice.html')).toBeUndefined();
  expect(legacyPublicRedirect(repo, '/about')).toBeUndefined();
  expect(legacyPublicRedirect(repo, '/sitemap.html')).toBeUndefined();
  expect(legacyPublicRedirect(repo, '/bookshelf')).toBe('/about.html');
  expect(legacyPublicRedirect(repo, '/old-guide.html', '?ref=baidu')).toBe('/archives/life-is-a-practice.html?ref=baidu');

  // 校验非法自定义重定向规则（自循环 / 拦截后台）
  expect(permalinksSchema.safeParse({ redirects: [{ from: '/a', to: '/a' }] }).success).toBe(false);
  expect(permalinksSchema.safeParse({ redirects: [{ from: '/admin/login', to: '/about.html' }] }).success).toBe(false);
});

it('支持通过 API Schema 与 CLI site set 推送 permalinks 重定向规则', async () => {
  // parseRedirectLines 支持注释、空行及 -> / => / | 分隔符
  expect(parseRedirectLines('# 注释\n\n/atom.xml -> /rss.xml\n/photos => /journals.html\n/archives/page/5 | /archives.html')).toEqual([
    { from: '/atom.xml', to: '/rss.xml' },
    { from: '/photos', to: '/journals.html' },
    { from: '/archives/page/5', to: '/archives.html' },
  ]);
  expect(() => parseRedirectLines('/broken-line')).toThrow('重定向规则格式错误');

  // siteSettingsPatchSchema 须兼容 MCP 的 JSON Schema 导出（不能包含 Zod transform）
  expect(() => z.toJSONSchema(siteSettingsPatchSchema)).not.toThrow();

  // siteSettingsPatchSchema 校验并拦截重复与非法路径
  const parsed = siteSettingsPatchSchema.parse({
    permalinks: {
      legacySlugRedirect: true,
      redirects: [
        { from: '/archives/page/5/', to: '/archives.html' },
        { from: '/posts/page/2', to: '/posts.html?page=2' },
      ],
    },
  });
  expect(parsed.permalinks?.redirects).toEqual([
    { from: '/archives/page/5/', to: '/archives.html' },
    { from: '/posts/page/2', to: '/posts.html?page=2' },
  ]);
  expect(siteSettingsPatchSchema.safeParse({
    permalinks: { redirects: [{ from: '/dup', to: '/a.html' }, { from: '/dup/', to: '/b.html' }] },
  }).success).toBe(false);
  expect(siteSettingsPatchSchema.safeParse({
    permalinks: { redirects: [{ from: '/api/v1/site', to: '/about.html' }] },
  }).success).toBe(false);

  // CLI site set --redirects-file / --redirect / --legacy-slug-redirect 预演
  const rulesFile = join(directory, 'redirects.txt');
  await writeFile(rulesFile, '# 批量规则\n/atom.xml -> /rss.xml\n/archives/page/5/ -> /archives.html\n');
  const dryRun = await runExtra('site', 'set', [], {
    legacySlugRedirect: 'true',
    redirectsFile: rulesFile,
    redirect: ['/photos -> /journals.html'],
    dryRun: true,
  });
  expect(dryRun.data).toEqual({
    method: 'PATCH',
    path: '/api/v1/site',
    body: {
      permalinks: {
        legacySlugRedirect: true,
        redirects: [
          { from: '/atom.xml', to: '/rss.xml' },
          { from: '/archives/page/5', to: '/archives.html' },
          { from: '/photos', to: '/journals.html' },
        ],
      },
    },
  });
});

it('文本和 API 在规范化之前拒绝路径内部空格，并阻止站内自循环', async () => {
  for (const [from, to] of [['/foo /', '/new'], ['/old', '/old/'], ['/old/', '/old?x=1'], ['/old', '/old/#top']]) {
    expect(() => parseRedirectLines(`${from} -> ${to}`)).toThrow();
    const redirects = [{ from, to }];
    expect(permalinksSchema.safeParse({ redirects }).success).toBe(false);
    expect(siteSettingsPatchSchema.safeParse({ permalinks: { redirects } }).success).toBe(false);
  }
  await expect(runExtra('site', 'set', [], { redirect: ['/foo / -> /new'], dryRun: true })).rejects.toThrow();
  expect(parseRedirectLines('/old/ -> https://example.org/old/')).toEqual([{ from: '/old', to: 'https://example.org/old/' }]);
});

it('历史自循环不阻断站点加载，也不返回重复 301', async () => {
  await repo.updateSite({ permalinks: { ...repo.site().permalinks, redirects: [{ from: '/old', to: '/old/' }] } });
  await repo.load();
  expect(repo.site().permalinks.redirects).toHaveLength(1);
  expect(legacyPublicRedirect(repo, '/old/')).toBeUndefined();
});
