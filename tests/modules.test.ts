import { describe, expect, it } from 'vitest';
import { enabledModules, moduleForPath, validateModuleDefs, type ModuleDef } from '../src/modules/registry';
import { navFor } from '../src/services/view';
import { siteSchema, type SiteConfig } from '../src/schema';

const site = (modules: Partial<SiteConfig['modules']>, nav: SiteConfig['nav'] = []): SiteConfig =>
  siteSchema.parse({
    title: 't', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink',
    modules: { posts: true, moments: true, pages: true, ...modules }, nav,
  });

describe('模块注册校验', () => {
  it('内置注册表合法', () => {
    expect(() => validateModuleDefs()).not.toThrow();
  });
  it('拒绝重复 ID', () => {
    const defs: ModuleDef[] = [
      { id: 'posts', label: 'a', deps: [], routePrefixes: [] },
      { id: 'posts', label: 'b', deps: [], routePrefixes: [] },
    ];
    expect(() => validateModuleDefs(defs)).toThrow(/重复/);
  });
  it('拒绝依赖缺失', () => {
    const defs: ModuleDef[] = [{ id: 'posts', label: 'a', deps: ['pages'], routePrefixes: [] }];
    expect(() => validateModuleDefs(defs)).toThrow(/依赖缺失/);
  });
  it('拒绝循环依赖', () => {
    const defs: ModuleDef[] = [
      { id: 'posts', label: 'a', deps: ['moments'], routePrefixes: [] },
      { id: 'moments', label: 'b', deps: ['posts'], routePrefixes: [] },
    ];
    expect(() => validateModuleDefs(defs)).toThrow(/循环/);
  });
  it('拒绝路由冲突与核心路径冲突', () => {
    expect(() => validateModuleDefs([
      { id: 'posts', label: 'a', deps: [], routePrefixes: ['/x'] },
      { id: 'moments', label: 'b', deps: [], routePrefixes: ['/x'] },
    ])).toThrow(/路由冲突/);
    expect(() => validateModuleDefs([{ id: 'posts', label: 'a', deps: [], routePrefixes: ['/admin'] }])).toThrow(/核心/);
  });
});

describe('模块开关与路由守卫', () => {
  it('关闭模块后该路径归属模块未启用', () => {
    const enabled = enabledModules({ posts: false, moments: true, pages: true });
    expect(enabled.has('posts')).toBe(false);
    expect(moduleForPath('/posts/first-post')).toBe('posts');
    expect(moduleForPath('/moments/x')).toBe('moments');
    expect(moduleForPath('/about')).toBe('pages');
  });
  it('核心路径不受模块开关影响', () => {
    expect(moduleForPath('/admin/login')).toBe(null);
    expect(moduleForPath('/api/v1/posts')).toBe(null);
    expect(moduleForPath('/healthz')).toBe(null);
    expect(moduleForPath('/robots.txt')).toBe(null);
  });
  it('全部模块关闭时导航为空且不报错', () => {
    const s = site({ posts: false, moments: false, pages: false });
    expect(navFor(s).map((n) => n.href)).toEqual(['/']);
  });
  it('站点自定义导航不会指向已关闭模块', () => {
    const s = site({ posts: false }, [{ label: '文章', href: '/posts/' }, { label: '动态', href: '/moments/' }]);
    expect(navFor(s).map((n) => n.href)).toEqual(['/journals.html']);
  });
});
