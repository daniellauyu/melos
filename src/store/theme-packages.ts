import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { themePackageId, themePackageSchema, type ThemePackage } from '../schema/theme-package';
import { assertNotSymlink, atomicWrite } from './fs';

const catalogSchema = z.record(themePackageId, z.object({ installed: themePackageSchema, previous: themePackageSchema.optional() }));
type Catalog = z.infer<typeof catalogSchema>;

const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', woff2: 'font/woff2',
};

export function themeAsset(pack: ThemePackage, filename: string) {
  if (!Object.hasOwn(pack.assets, filename)) return;
  const source = pack.assets[filename]!;
  const bytes = Buffer.from(source, 'base64');
  const type = types[filename.split('.').at(-1)!];
  if (!type || !source || bytes.toString('base64') !== source) throw new Error(`资源编码无效：${filename}`);
  const valid = type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : type === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    : type === 'image/gif' ? /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))
    : type === 'image/webp' ? bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    : bytes.toString('ascii', 0, 4) === 'wOF2';
  if (!valid) throw new Error(`资源格式与扩展名不匹配：${filename}`);
  return { bytes, type };
}

export function packageCss(pack: ThemePackage) {
  const css = pack.css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/[\\<>]|@\s*import\b|\b(?:image-set|image|src|cross-fade)\s*\(/iu.test(css)) {
    throw new Error('主题包样式只能使用包内资源，不支持导入或间接资源函数。');
  }
  return css.replace(/\burl\s*\(([^)]*)\)/giu, (_, raw: string) => {
    const match = /^(['"]?)([a-zA-Z0-9_.-]+)\1$/u.exec(raw.trim());
    const file = match?.[2];
    if (!file || !Object.hasOwn(pack.assets, file)) throw new Error('CSS 的 url() 必须是包内资源文件名。');
    return `url("/theme-assets/${pack.id}/${pack.version}/${file}")`;
  });
}

function validateThemePackage(input: unknown) {
  const pack = themePackageSchema.parse(input);
  packageCss(pack);
  for (const filename of Object.keys(pack.assets)) themeAsset(pack, filename);
  return pack;
}

function checkInstallation(pack: ThemePackage, catalog: Catalog) {
  const old = catalog[pack.id]?.installed;
  if (old?.layout && old.layout !== pack.layout) throw new Error('更新时布局必须与旧版本相同。');
  if (old?.version === pack.version) throw new Error('此版本已安装，请修改版本号后更新。');
  if (!old && Object.keys(catalog).length >= 20) throw new Error('最多安装 20 个主题包。');
  return old;
}

export class ThemePackages {
  private readonly file: string;
  private catalog?: Promise<Catalog>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly stateDir: string) {
    this.file = join(stateDir, 'theme-packages.json');
  }

  async list() {
    this.catalog ??= this.load().catch((error: unknown) => { this.catalog = undefined; throw error; });
    return this.catalog;
  }

  async get(id: string | undefined) {
    return id && themePackageId.safeParse(id).success ? (await this.list())[id]?.installed : undefined;
  }

  async version(id: string, version: string) {
    if (!themePackageId.safeParse(id).success) return;
    const pack = (await this.list())[id];
    return [pack?.installed, pack?.previous].find((entry) => entry?.version === version);
  }

  async inspect(input: unknown) {
    const pack = validateThemePackage(input);
    const previous = checkInstallation(pack, await this.list());
    return { id: pack.id, name: pack.name, version: pack.version, layout: pack.layout, previousVersion: previous?.version ?? null };
  }

  install(input: unknown) {
    const pack = validateThemePackage(input);
    return this.change((catalog) => {
      const previous = checkInstallation(pack, catalog);
      catalog[pack.id] = { installed: pack, previous };
    });
  }

  rollback(id: string) {
    return this.change((catalog) => {
      const entry = catalog[themePackageId.parse(id)];
      if (!entry?.previous) throw new Error('此主题没有可回滚的版本。');
      catalog[id] = { installed: entry.previous, previous: entry.installed };
    });
  }

  remove(id: string) {
    return this.change((catalog) => { delete catalog[themePackageId.parse(id)]; });
  }

  private async load(): Promise<Catalog> {
    await assertNotSymlink(this.stateDir);
    await assertNotSymlink(this.file);
    try {
      return catalogSchema.parse(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }

  private change(mutate: (next: Catalog) => void) {
    const run = this.queue.then(async () => {
      const next = { ...await this.list() };
      mutate(next);
      await assertNotSymlink(this.stateDir);
      await mkdir(this.stateDir, { recursive: true });
      await atomicWrite(this.file, JSON.stringify(next, null, 2));
      this.catalog = Promise.resolve(next);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
