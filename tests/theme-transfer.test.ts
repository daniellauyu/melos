import { expect, it } from 'vitest';
import { siteSchema } from '../src/schema';
import { themeTransfer } from '../src/themes/transfer';

const transfer = themeTransfer('aria', [
  { key: 'size', label: '字号', default: 16, min: 14, max: 20, step: 0.5 },
]);
const site = siteSchema.parse({
  title: 'Demo', url: 'https://example.org', timezone: 'UTC', theme: 'ink', modules: {},
  themeOptions: {
    ink: { notice: 'private' },
    aria: {
      customCss: '/* private */', notice: 'private',
      aside: { authorName: 'private', homeColumns: '3', enable: false },
      appearance: { bgImageLight: 'https://private.example.org/bg.png' },
      fields: { size: 18, retired: 100 },
    },
  },
});
const snapshot = transfer.snapshot(site);
const revision = transfer.revision(site);

it('外观快照不携带站点资料，恢复默认与再次导入只修改目标主题的允许字段', () => {
  expect(JSON.stringify(snapshot)).not.toMatch(/private|retired|https|notice|customCss/);
  const reset = siteSchema.parse({ ...site, ...transfer.apply(site, revision, transfer.snapshot(site, true)) });
  expect(reset.theme).toBe('ink');
  expect(reset.themeOptions.ink).toEqual(site.themeOptions.ink);
  expect(reset.themeOptions.aria).toMatchObject({
    aside: { homeColumns: '2', authorName: 'private', enable: false },
    appearance: { bgImageLight: 'https://private.example.org/bg.png' },
    fields: { size: 16, retired: 100 }, notice: 'private', customCss: '/* private */',
  });
  expect(() => transfer.apply(reset, revision, snapshot)).toThrow(/刷新/);
  expect(transfer.apply(reset, transfer.revision(reset), snapshot).themeOptions).toEqual(site.themeOptions);
});

it('拒绝跨主题、版本、字段缺失、越界、错误步长及非展示数据', () => {
  for (const patch of [
    { theme: 'ink' }, { version: 2 }, { customCss: '' }, { layout: {} },
    { layout: { ...snapshot.layout, homeColumns: '4' } },
    { appearance: { ...snapshot.appearance, bgImageDark: 'https://example.org' } },
    { fields: {} }, { fields: { size: 100 } }, { fields: { size: 17.1 } },
    { fields: { size: 15, constructor: 1 } }, JSON.parse('{"__proto__":{}}'),
  ]) expect(() => transfer.apply(site, revision, { ...snapshot, ...patch })).toThrow();
});

it('背景底纹支持多样式导入导出并兼容旧配置 showGridBg: false', () => {
  const legacy = siteSchema.parse({
    title: 'Legacy', url: 'https://example.org', timezone: 'UTC', theme: 'aria', modules: {},
    themeOptions: { aria: { appearance: { showGridBg: false } } },
  });
  expect(legacy.themeOptions.aria?.appearance?.bgPattern).toBe('none');

  const withDots = siteSchema.parse({
    ...site,
    ...transfer.apply(site, revision, {
      ...snapshot,
      appearance: { ...snapshot.appearance, bgPattern: 'cosmos', showGridBg: true },
    }),
  });
  expect(withDots.themeOptions.aria?.appearance?.bgPattern).toBe('cosmos');
  expect(transfer.snapshot(withDots).appearance.bgPattern).toBe('cosmos');
});

it('最新评论友链样式默认使用徽章，按主题保存并保留其他侧栏设置', () => {
  expect(site.themeOptions.aria?.aside?.recentCommentFriendStyle).toBe('badge');
  for (const recentCommentFriendStyle of ['badge', 'corner', 'icon', 'ring']) {
    const configured = siteSchema.parse({ ...site, themeOptions: {
      ...site.themeOptions, aria: { aside: { recentCommentFriendStyle } },
    } });
    const restored = transfer.apply(configured, transfer.revision(configured), snapshot);
    expect(restored.themeOptions.aria?.aside?.recentCommentFriendStyle).toBe(recentCommentFriendStyle);
    expect(restored.themeOptions.ink).toEqual(site.themeOptions.ink);
  }
  expect(siteSchema.safeParse({ ...site, aside: { recentCommentFriendStyle: 'unknown' } }).success).toBe(false);
});
