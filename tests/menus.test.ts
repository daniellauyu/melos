import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { siteForTheme, siteSchema } from '../src/schema';
import { menuGroupSchema } from '../src/schema/menus';
import { menuFor } from '../src/services/view';
import { ContentRepo } from '../src/store/repo';

const input = { title: 'Melos', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'aria', modules: {} };
let dir: string | undefined;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

it('验证三级菜单、重名和无效链接', () => {
  const entries = ['a', 'b', 'c', 'd'].map((id, index, ids) => ({
    id, parent: ids[index - 1] ?? null, label: id, target: { type: 'group' },
  }));
  const group = { id: 'group', name: '菜单' };
  expect(menuGroupSchema.safeParse({ ...group, items: entries.slice(0, 3) }).success).toBe(true);
  expect(menuGroupSchema.safeParse({ ...group, items: entries }).success).toBe(false);
  expect(menuGroupSchema.safeParse({ ...group, items: [{ ...entries[0], parent: 'a' }] }).success).toBe(false);
  expect(menuGroupSchema.safeParse({ ...group, items: [entries[0], entries[0]] }).success).toBe(false);
  expect(menuGroupSchema.safeParse({ ...group, items: [{
    ...entries[0], target: { type: 'link', value: '//example.org' },
  }] }).success).toBe(false);
});

it('使用默认菜单，并随页面链接、草稿和模块状态刷新', async () => {
  dir = await mkdtemp(join(tmpdir(), 'melos-menu-test-'));
  await writeFile(join(dir, 'site.yml'), JSON.stringify(input));
  const repo = new ContentRepo(dir);
  await repo.load();
  expect(menuFor(repo.site(), repo)[0]?.href).toBe('/');
  const page = await repo.create('page', { title: '关于', slug: 'about', body: '内容', draft: false });
  await repo.updateSite({ menus: { defaultId: 'main', groups: [
    { id: 'main', name: '主菜单', items: [
      { id: 'group', label: '内容', parent: null, target: { type: 'group' } },
      { id: 'page', label: '作者', parent: 'group', target: { type: 'content', value: page.id } },
      { id: 'posts', label: '分类', parent: null, target: { type: 'link', value: '/posts?tag=demo' } },
    ] },
    { id: 'other', name: '备用菜单', items: [] },
  ] } });
  expect(menuFor(repo.site(), repo)[0]?.children[0]?.href).toBe('/about.html');
  await repo.update('page', page.id, { slug: 'author' });
  expect(menuFor(repo.site(), repo)[0]?.children[0]?.href).toBe('/author.html');
  await repo.updateSite({ modules: { posts: false, pages: true, moments: false } });
  expect(menuFor(repo.site(), repo)).toHaveLength(1);
  await repo.update('page', page.id, { draft: true });
  expect(menuFor(repo.site(), repo)).toEqual([]);
  await repo.updateSite((current) => ({ menus: { ...current.menus, defaultId: 'other' } }));
  const reopened = new ContentRepo(dir);
  await reopened.load();
  expect(reopened.site().menus.defaultId).toBe('other');
});

it('保留旧主题配置，并按主题解析独立覆盖', () => {
  const base = siteSchema.parse({ ...input, customCss: 'body {}', footer: { text: '共享页脚' } });
  const configured = siteSchema.parse({ ...base, themeOptions: {
    aria: { customCss: '.aria {}', footer: { showPoweredBy: false } },
    ink: { customCss: '' },
  } });
  expect(siteForTheme(configured).customCss).toBe('.aria {}');
  expect(siteForTheme(configured).footer).toMatchObject({ text: '共享页脚', showPoweredBy: false });
  expect(siteForTheme(configured, 'ink').customCss).toBe('');
  expect(siteForTheme(configured, 'minimal').customCss).toBe('body {}');
});
