import { expect, it } from 'vitest';
import { siteSchema } from '../src/schema';
import { prepareConfig, configSnapshot } from '../src/services/site-config';
import { runExtra } from '../cli/extra';

const site = siteSchema.parse({
  title: 'Test', url: 'https://test.example', timezone: 'UTC', modules: {}, theme: 'aria',
  aside: { authorName: '保留作者名', recentCommentAvatarShape: 'circle' },
  seo: { bingWebmasterApiKey: 'private-bing', baiduPushToken: 'private-baidu', indexnowKey: 'private-index' },
  themeOptions: { ink: { notice: '保留' }, aria: { fields: { size: 16 } } },
});
const lookup = {
  fields: (name: string) => name === 'aria' ? [{ key: 'size', label: '字号', min: 10, max: 22, step: 1, default: 16 }] : undefined,
  layout: async (name: string) => name === 'example' ? 'aria' : undefined,
};

it('局部写入不替换其他配置，首次编辑侧栏继承现有字段', async () => {
  const next = await prepareConfig(site, {
    themeOptions: { aria: { aside: { recentCommentFriendStyle: 'corner' } } },
    modules: { comments: true, rss: false }, seo: { keywords: ['博客'] },
    permalinks: { redirects: [{ from: '/a/', to: '/new' }] },
  }, lookup);
  expect(next.themeOptions.aria?.aside).toMatchObject({ authorName: '保留作者名', recentCommentAvatarShape: 'circle', recentCommentFriendStyle: 'corner' });
  expect(next.themeOptions.aria?.fields).toEqual({ size: 16 });
  expect(next.themeOptions.ink).toEqual(site.themeOptions.ink);
  expect(next.comment.enabled).toBe(true);
  expect(next.permalinks.redirects[0]?.from).toBe('/a');
  expect(next.seo.bingWebmasterApiKey).toBe('private-bing');
  expect(configSnapshot(next).etag).not.toBe(configSnapshot(site).etag);
  expect(site.themeOptions.aria?.aside).toBeUndefined();
  const cleared = await prepareConfig(next, { friendLinks: { profile: null }, noticeDraft: null }, lookup);
  expect(cleared.friendLinks.profile).toBeUndefined();
  expect(cleared.noticeDraft).toBeUndefined();
});

it('支持已安装主题包和切回源码主题', async () => {
  const pack = await prepareConfig(site, { themePackage: 'example' }, lookup);
  expect(pack.themePackage).toBe('example');
  expect((await prepareConfig(pack, { theme: 'aria' }, lookup)).themePackage).toBeUndefined();
});

it('拒绝无效字段、只读项、非法路径、无效主题参数与冲突开关', async () => {
  for (const data of [
    {}, { welcomeOnInstall: true }, { themeCssHistory: {} }, { theme: 'missing' },
    { themeOptions: { aria: { fields: { size: 29 } } } },
    { comment: { friendBadgeEnabld: true } }, { modules: { comments: true }, comment: { enabled: false } },
    { nav: [{ label: 'bad', href: 'javascript:void(0)' }] }, { customCss: 'body {' },
    { permalinks: { redirects: [{ from: '/a', to: '/a/' }] } },
    JSON.parse('{"themeOptions":{"__proto__":{}}}'),
  ]) await expect(prepareConfig(site, data, lookup)).rejects.toThrow();
});

it('配置快照与旧版站点预演均不回显 SEO 凭证', async () => {
  expect(JSON.stringify(configSnapshot(site))).not.toContain('private-');
  const result = await runExtra('site', 'set', [], {
    dryRun: true, bingApiKey: 'private-bing', baiduPushToken: 'private-baidu', indexnowKey: 'private-index',
  });
  expect(JSON.stringify(result)).not.toContain('private-');
});
