import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { describeColorMode, normalizeColorMode, resolveColorMode } from '../src/utils/color-mode';

describe('Aria 三态外观模式（跟随系统 / 日间 / 夜间）', () => {
  it('正确归一化本地存储与站点默认配置，显式 auto 可覆盖站点固定默认模式', () => {
    expect(normalizeColorMode(null, 'auto')).toBe('auto');
    expect(normalizeColorMode(null, 'dark')).toBe('dark');
    expect(normalizeColorMode(null, 'light')).toBe('light');
    expect(normalizeColorMode('invalid', 'dark')).toBe('dark');
    expect(normalizeColorMode('invalid', 'invalid')).toBe('auto');

    expect(normalizeColorMode('auto', 'dark')).toBe('auto');
    expect(normalizeColorMode('auto', 'light')).toBe('auto');
    expect(normalizeColorMode('light', 'dark')).toBe('light');
    expect(normalizeColorMode('dark', 'light')).toBe('dark');
  });

  it('auto 模式随系统深色偏好动态解析，light/dark 固定生效', () => {
    expect(resolveColorMode('auto', false)).toBe('light');
    expect(resolveColorMode('auto', true)).toBe('dark');
    expect(resolveColorMode('light', true)).toBe('light');
    expect(resolveColorMode('dark', false)).toBe('dark');
  });

  it('生成准确的无障碍提示文案', () => {
    expect(describeColorMode('auto', 'light')).toBe('外观模式：跟随系统（当前日间）');
    expect(describeColorMode('auto', 'dark')).toBe('外观模式：跟随系统（当前夜间）');
    expect(describeColorMode('light', 'light')).toBe('外观模式：日间模式');
    expect(describeColorMode('dark', 'dark')).toBe('外观模式：夜间模式');
  });

  it('客户端初始化脚本、交互脚本与静态导出白名单保持一致', () => {
    const root = process.cwd();
    const initScript = readFileSync(join(root, 'public/aria-theme-init.js'), 'utf8');
    const themeScript = readFileSync(join(root, 'public/aria-theme.js'), 'utf8');
    const exportScript = readFileSync(join(root, 'scripts/export-static.ts'), 'utf8');

    expect(initScript).toContain("saved === 'auto'");
    expect(initScript).toContain('data-mode-pref');
    expect(initScript).toContain('prefers-color-scheme: dark');

    expect(themeScript).toContain('data-aria-mode-option');
    expect(themeScript).toContain('data-aria-mode-menu');
    expect(themeScript).toContain('prefers-color-scheme: dark');
    expect(themeScript).toContain("window.addEventListener('storage'");

    expect(exportScript).toContain('aria-theme-init\\.js');
  });

  it.each([
    [undefined, 'dark', 'dark'],
    ['light', 'dark', 'light'],
  ])('首屏将旧版外观偏好迁移到 Aria，并优先采用已有的 Aria 偏好', (current, legacy, expected) => {
    const storage = new Map([['melos_joe_mode', legacy]]);
    if (current) storage.set('melos_aria_mode', current);
    const attrs = new Map<string, string>();
    const init = readFileSync(join(process.cwd(), 'public/aria-theme-init.js'), 'utf8');
    runInNewContext(init, {
      window: {},
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      document: {
        documentElement: {
          getAttribute: (name: string) => attrs.get(name) ?? null,
          setAttribute: (name: string, value: string) => attrs.set(name, value),
          removeAttribute: (name: string) => attrs.delete(name),
          style: {},
        },
        querySelector: () => null,
      },
    });
    expect(storage.get('melos_aria_mode')).toBe(expected);
    expect(storage.has('melos_joe_mode')).toBe(false);
    expect(attrs.get('data-mode-pref')).toBe(expected);
  });
});
