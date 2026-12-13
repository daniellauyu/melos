// Install trusted local Astro source before building Melos. This command runs no package hooks.
import {
  installedThemeDirectory, sourceAssetFile, sourceAssetMedia, sourceThemeAssetRoot, validateSourceTheme,
} from '../src/schema/source-theme.ts';
import { sourceThemeId } from '../src/schema/theme-id.ts';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, watch, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const hostVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const hash = (data) => createHash('sha256').update(data).digest('hex');
const stat = (file) => lstatSync(file, { throwIfNoEntry: false });
const segment = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/u;
const sourceEntry = /\.(?:astro|css|ts|js|json|svg)$/u;
const ariaAssets = new Set(['aria-theme.js', 'aria-theme-init.js', 'aria-sidebar-editor.js', 'aria-brand']);

function requireType(file, directory = false) {
  const info = stat(file);
  if (!(directory ? info?.isDirectory() : info?.isFile())) throw new Error('缺少文件或类型不受支持 ' + file);
}

function readSource(source) {
  requireType(source, true);
  const path = join(source, 'theme.json');
  requireType(path);
  return validateSourceTheme(JSON.parse(readFileSync(path, 'utf8')), hostVersion);
}

function sourceFiles(directory, prefix, files) {
  requireType(directory, true);
  for (const name of readdirSync(directory)) {
    if (name === '.DS_Store') continue;
    if (!segment.test(name)) throw new Error('源码文件名无效 ' + name);
    const path = join(directory, name);
    const key = prefix + '/' + name;
    if (stat(path)?.isDirectory()) {
      sourceFiles(path, key, files);
    } else {
      requireType(path);
      if (!sourceEntry.test(name)) throw new Error('不支持的源码文件 ' + key);
      files.set(key, readFileSync(path));
    }
  }
}

function targetPaths(id) {
  const legacy = id === 'aria';
  return {
    dir: 'src/themes/' + (legacy ? id : installedThemeDirectory(id)),
    assets: legacy ? 'public' : 'public/' + sourceThemeAssetRoot + '/' + id,
    record: legacy ? '.aria-install.json' : '.source-theme-installs/' + id + '.json',
  };
}

function validTarget(key, paths) {
  if (key.startsWith(paths.dir + '/')) {
    const parts = key.slice(paths.dir.length + 1).split('/');
    return parts.every(part => segment.test(part)) && sourceEntry.test(parts.at(-1));
  }
  if (!key.startsWith(paths.assets + '/')) return false;
  const asset = key.slice(paths.assets.length + 1);
  const [directory, file, ...rest] = asset.split('/');
  if (paths.assets === 'public' && !ariaAssets.has(directory)) return false;
  return rest.length === 0 && (file === undefined
    ? sourceAssetFile.test(directory)
    : !directory.includes('.') && segment.test(directory) && sourceAssetMedia.test(file));
}

function collectFiles(source, manifest, paths) {
  const files = new Map();
  sourceFiles(join(source, 'src'), paths.dir, files);
  for (const file of [manifest.entry, manifest.style, ...(manifest.settings.some(group => !group.fields) ? ['src/Settings.astro', 'src/settings.ts'] : [])]) {
    if (!files.get(paths.dir + '/' + file.slice(4))?.length) throw new Error('缺少 ' + file);
  }
  files.set(paths.dir + '/theme.json', Buffer.from(JSON.stringify(manifest)));

  const publicDir = join(source, 'public');
  if (manifest.assets.length) requireType(publicDir, true);
  for (const asset of manifest.assets) {
    const path = join(publicDir, asset);
    if (asset.includes('.')) {
      requireType(path);
      files.set(paths.assets + '/' + asset, readFileSync(path));
      continue;
    }
    requireType(path, true);
    for (const entry of readdirSync(path)) {
      if (entry === '.DS_Store') continue;
      if (!sourceAssetMedia.test(entry)) throw new Error('不支持的主题资源 ' + entry);
      const file = join(path, entry);
      requireType(file);
      files.set(paths.assets + '/' + asset + '/' + entry, readFileSync(file));
    }
  }
  if (new Set([...files.keys()].map(key => key.toLowerCase())).size !== files.size) {
    throw new Error('主题文件名重复（忽略大小写）。');
  }
  return files;
}

function checkedDestination(relative) {
  const target = join(root, relative);
  for (let path = target; path !== root; path = dirname(path)) {
    if (stat(path)?.isSymbolicLink()) throw new Error('拒绝安装位置的符号链接 ' + path);
  }
  return target;
}

function atomicSave(target, data) {
  mkdirSync(dirname(target), { recursive: true });
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, data, { flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    if (stat(temporary)) unlinkSync(temporary);
  }
}

function readOwnership(record, paths) {
  if (!stat(record)) return new Map();
  requireType(record);
  const saved = JSON.parse(readFileSync(record, 'utf8'));
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('安装记录格式无效。');
  return new Map(Object.entries(saved).map(([key, raw]) => {
    const hashes = Array.isArray(raw) ? raw : [raw];
    if (!validTarget(key, paths) || !hashes.length || hashes.some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value))) {
      throw new Error('安装记录包含无效文件 ' + key);
    }
    return [key, hashes];
  }));
}

function sync(source, manifest, id) {
  const paths = targetPaths(id);
  const lock = join(root, '.source-theme-install.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('已有源码主题安装操作，或上次安装异常退出。请确认安装进程已结束后清除安装锁。');
    throw error;
  }
  try {
    if (manifest && stat(join(root, 'src/themes', manifest.id)) && id !== 'aria') {
      throw new Error('已有同 ID 的源码主题 ' + id);
    }
    const record = checkedDestination(paths.record);
    const previous = readOwnership(record, paths);
    const files = manifest ? collectFiles(source, manifest, paths) : new Map();
    const pending = new Map(previous);
    const next = new Map();
    const changes = [];
    for (const key of new Set([...previous.keys(), ...files.keys()])) {
      if (!validTarget(key, paths)) throw new Error('拒绝非主题文件 ' + key);
      const target = checkedDestination(key);
      const ownedHashes = previous.get(key) ?? [];
      const data = files.get(key);
      if (stat(target)) {
        requireType(target);
        const current = readFileSync(target);
        if (!ownedHashes.includes(hash(current))) throw new Error('安装位置已有文件或包含本地修改 ' + key);
        if (!data?.equals(current)) changes.push({ target, data });
      } else if (data) {
        changes.push({ target, data });
      }
      if (data) {
        const checksum = hash(data);
        pending.set(key, [...new Set([...ownedHashes, checksum])]);
        next.set(key, checksum);
      }
    }
    if (changes.length) {
      // 先记录新旧摘要。若写入中断，重跑仍能分辨安装器写入的文件和本地编辑。
      atomicSave(record, JSON.stringify(Object.fromEntries(pending)));
      for (const { target, data } of changes) {
        if (data) atomicSave(target, data);
        else unlinkSync(target);
      }
    }
    if (manifest) {
      const contents = JSON.stringify(Object.fromEntries(next));
      if (!stat(record) || readFileSync(record, 'utf8') !== contents) atomicSave(record, contents);
    } else if (stat(record)) {
      unlinkSync(record);
    }
    console.log(id + (manifest ? ' 已同步' : ' 已卸载') + '，变更 ' + changes.length + ' 个文件');
  } finally {
    rmdirSync(lock);
  }
}

export function installTheme(args, ariaOnly = false) {
  const [input, mode] = args;
  const remove = input === '--remove';
  const source = resolve(input && !remove ? input : join(root, '../melos-theme-aria'));
  if (args.length > 2 || (!remove && mode && mode !== '--watch')) {
    throw new Error('用法：npm run theme:install -- <源码目录> [--watch]，或 npm run theme:remove -- <主题 ID>');
  }
  const manifest = remove ? undefined : readSource(source);
  const id = manifest?.id ?? sourceThemeId.parse(mode ?? 'aria');
  if (ariaOnly && id !== 'aria') throw new Error('此命令只同步 Aria。请使用通用安装命令。');
  sync(source, manifest, id);
  if (mode === '--watch' && !remove) {
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const updated = readSource(source);
          if (updated.id !== id) throw new Error('监听期间不能更改主题 ID。');
          sync(source, updated, id);
        } catch (error) {
          console.error(error.message);
        }
      }, 150);
    };
    watch(source, (_, name) => {
      if (!name || name === 'theme.json') schedule();
    });
    for (const name of ['src', 'public']) {
      const path = join(source, name);
      if (stat(path)?.isDirectory()) watch(path, { recursive: true }, schedule);
    }
  }
  process.send?.('ready');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) installTheme(process.argv.slice(2));
