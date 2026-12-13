import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { symlinkSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ContentRepo } from '../src/store/repo';
import { contentPath } from '../src/services/permalinks';

it('源码安装、升级、冲突保护、清理与重新安装不会触碰站点配置', () => {
  const root = mkdtempSync(join(tmpdir(), 'melos-aria-'));
  const src = join(root, 'fixture');
  const script = join(root, 'scripts/install-aria.mjs');
  const file = join(root, 'src/themes/aria/Shell.astro');
  const run = (arg = src) => spawnSync(process.execPath, [script, arg], { encoding: 'utf8' });
  try {
    for (const dir of ['scripts', 'src/schema', 'content', 'fixture/src', 'fixture/public/aria-brand']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    for (const file of ['package.json', 'scripts/install-aria.mjs', 'scripts/install-theme.mjs', 'src/schema/source-theme.ts', 'src/schema/theme-id.ts']) {
      copyFileSync(file, join(root, file));
    }
    symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'), 'dir');
    writeFileSync(join(root, 'content/site.yml'), 'theme: aria');
    const assets = ['aria-theme.js', 'aria-theme-init.js', 'aria-brand'];
    const manifest = { engine: 'melos', id: 'aria', version: '0.1.0', themeApiVersion: 1,
      name: 'Aria', description: 'fixture', swatches: ['#ffffff','#000000','#aaaaaa'], entry: 'src/Shell.astro', style: 'src/theme.css', assets };
    const save = (version: number) => writeFileSync(join(src, 'theme.json'), JSON.stringify({ ...manifest, themeApiVersion: version }));
    for (const name of ['src/Shell.astro', 'src/theme.css', 'public/aria-theme.js', 'public/aria-theme-init.js']) {
      writeFileSync(join(src, name), 'original');
    }
    save(999);
    expect(run().status).not.toBe(0);
    expect(existsSync(file)).toBe(false);
    save(1);
    expect(run().status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('original');
    writeFileSync(join(src, 'src/Shell.astro'), 'upgrade');
    expect(run().status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('upgrade');
    writeFileSync(file, 'local edits');
    expect(run().status).not.toBe(0);
    expect(run('--remove').status).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('local edits');
    writeFileSync(file, 'upgrade');
    expect(run('--remove').status).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(root, 'public/aria-theme.js'))).toBe(false);
    expect(run().status).toBe(0);
    expect(readFileSync(join(root, 'content/site.yml'), 'utf8')).toBe('theme: aria');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

it('自定义 ID 隔离资源并支持兼容性检查、升级回退和卸载', () => {
  const root = mkdtempSync(join(tmpdir(), 'melos-source-'));
  const source = join(root, 'fixture');
  const generated = join(root, 'src/themes/installed-lake-view');
  const assets = join(root, 'public/melos-source-themes/lake-view');
  const run = (...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts/install-theme.mjs'), ...args], { encoding: 'utf8' });
  try {
    for (const dir of ['scripts', 'src/schema', 'fixture/src', 'fixture/public', 'content']) mkdirSync(join(root, dir), { recursive: true });
    for (const file of ['scripts/install-theme.mjs', 'src/schema/source-theme.ts', 'src/schema/theme-id.ts']) copyFileSync(file, join(root, file));
    writeFileSync(join(root, 'package.json'), '{"type":"module","version":"1.5.0"}');
    symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'), 'dir');
    const manifest = {
      id: 'lake-view', engine: 'melos', name: 'Lake', version: '1.0.0', description: 'Fixture',
      themeApiVersion: 1, melosVersion: { min: '1.0.0', maxExclusive: '2.0.0' },
      entry: 'src/Shell.astro', style: 'src/theme.css', assets: ['theme.js'],
      swatches: ['#abcdef', '#ffffff', '#111111'],
    };
    const save = (patch: object = {}) => writeFileSync(join(source, 'theme.json'), JSON.stringify({ ...manifest, ...patch }));
    const shell = join(source, 'src/Shell.astro');
    const siteFile = join(root, 'content/site.yml');
    writeFileSync(siteFile, 'theme: lake-view\nthemeOptions:\n  lake-view:\n    fields: { size: 17 }\n');
    writeFileSync(shell, 'release 1');
    writeFileSync(join(source, 'src/theme.css'), '.sample {}');
    writeFileSync(join(source, 'public/theme.js'), '/* locally trusted */');
    save({ melosVersion: { min: '1.6.0' } });
    expect(run(source).stderr).toContain('当前为 1.5.0');
    expect(existsSync(generated)).toBe(false);
    save();
    mkdirSync(join(root, 'src/themes/lake-view'), { recursive: true });
    expect(run(source).stderr).toContain('已有同 ID');
    rmSync(join(root, 'src/themes/lake-view'), { recursive: true });
    expect(run(source).status).toBe(0);
    expect(readFileSync(join(assets, 'theme.js'), 'utf8')).toContain('trusted');
    expect(existsSync(join(root, 'public/theme.js'))).toBe(false);
    save({ version: '1.1.0', assets: [] });
    writeFileSync(shell, 'release 2');
    expect(run(source).status).toBe(0);
    expect(existsSync(join(assets, 'theme.js'))).toBe(false);
    expect(readFileSync(join(generated, 'Shell.astro'), 'utf8')).toBe('release 2');
    save();
    writeFileSync(shell, 'release 1');
    expect(run(source).status).toBe(0);
    expect(readFileSync(join(generated, 'Shell.astro'), 'utf8')).toBe('release 1');
    expect(run('--remove', 'lake-view').status).toBe(0);
    expect(existsSync(join(generated, 'theme.json'))).toBe(false);
    expect(existsSync(join(assets, 'theme.js'))).toBe(false);
    expect(readFileSync(siteFile, 'utf8')).toContain('fields: { size: 17 }');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

it('固定版本 Aria 升级、回退与重装保持文章 ID、URL、内容摘要与主题配置一致', async () => {
  const ariaSource = join(process.cwd(), '..', 'melos-theme-aria');
  if (!existsSync(join(ariaSource, 'theme.json'))) return;
  const root = mkdtempSync(join(tmpdir(), 'melos-aria-joint-'));
  const v1 = join(root, 'aria-v1');
  const v2 = join(root, 'aria-v2');
  const contentDir = join(root, 'content');
  const run = (...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts/install-theme.mjs'), ...args], { encoding: 'utf8' });
  const digest = (text: string) => createHash('sha256').update(text).digest('hex');
  const snapshot = async () => {
    const repo = new ContentRepo(contentDir);
    await repo.load();
    const site = repo.site();
    return {
      theme: site.theme,
      ariaOptions: JSON.stringify(site.themeOptions.aria ?? null),
      posts: repo.all('post').map((p) => ({
        id: p.id,
        url: contentPath(p, site),
        digest: digest(p.body),
      })),
    };
  };
  try {
    for (const dir of ['scripts', 'src/schema', 'content/posts', 'content/moments', 'content/pages']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    for (const file of ['package.json', 'scripts/install-theme.mjs', 'src/schema/source-theme.ts', 'src/schema/theme-id.ts']) {
      copyFileSync(file, join(root, file));
    }
    symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'), 'dir');
    cpSync(join(process.cwd(), 'examples/content'), contentDir, { recursive: true });
    const sitePath = join(contentDir, 'site.yml');
    const rawSite = readFileSync(sitePath, 'utf8').replace(/^theme:\s*.*$/m, 'theme: aria');
    writeFileSync(sitePath, `${rawSite}\nthemeOptions:\n  aria:\n    fields:\n      fontSize: 17\n`);
    cpSync(ariaSource, v1, { recursive: true });
    cpSync(ariaSource, v2, { recursive: true });
    const m2 = JSON.parse(readFileSync(join(v2, 'theme.json'), 'utf8'));
    m2.version = '0.2.0';
    writeFileSync(join(v2, 'theme.json'), JSON.stringify(m2, null, 2));

    const baseline = await snapshot();
    expect(baseline.posts.length).toBeGreaterThan(0);

    expect(run(v1).status).toBe(0);
    expect(JSON.parse(readFileSync(join(root, 'src/themes/aria/theme.json'), 'utf8')).version).toBe(
      JSON.parse(readFileSync(join(v1, 'theme.json'), 'utf8')).version,
    );
    expect(await snapshot()).toEqual(baseline);

    expect(run(v2).status).toBe(0);
    expect(JSON.parse(readFileSync(join(root, 'src/themes/aria/theme.json'), 'utf8')).version).toBe('0.2.0');
    expect(await snapshot()).toEqual(baseline);

    expect(run(v1).status).toBe(0);
    expect(await snapshot()).toEqual(baseline);

    expect(run('--remove', 'aria').status).toBe(0);
    expect(existsSync(join(root, 'src/themes/aria/theme.json'))).toBe(false);
    expect(await snapshot()).toEqual(baseline);

    expect(run(v2).status).toBe(0);
    expect(JSON.parse(readFileSync(join(root, 'src/themes/aria/theme.json'), 'utf8')).version).toBe('0.2.0');
    expect(await snapshot()).toEqual(baseline);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
