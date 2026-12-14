import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const toolDir = dirname(fileURLToPath(import.meta.url));
const versionPattern = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const repoPattern = /^[\w.-]+\/[\w.-]+$/u;

function fail(message) { throw new Error(message); }
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) fail(`${command} 执行失败。`);
}

function version(value) {
  if (typeof value !== 'string' || !versionPattern.test(value)) fail('只接受三段式正式版本号。');
  return value.replace(/^v/u, '');
}

function newer(next, current) {
  const a = next.split('.').map(BigInt), b = current.split('.').map(BigInt);
  const first = a.findIndex((part, i) => part !== b[i]);
  return first >= 0 && a[first] > b[first];
}

async function latest(repo) {
  if (typeof repo !== 'string' || !repoPattern.test(repo) || repo.split('/').some(part => part === '.' || part === '..')) {
    fail('请显式指定 GitHub owner/repo。');
  }
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'melos-release-tool' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) fail(`无法读取 ${repo} 的正式 Release（HTTP ${response.status}）。`);
  const data = await response.json();
  if (data.draft || data.prerelease) fail('候选版本须为公开正式 Release。');
  return { repo, tag: data.tag_name, version: version(data.tag_name) };
}

async function readVersion(dir, component) {
  const pkg = JSON.parse(await readFile(join(dir, component === 'core' ? 'package.json' : 'theme.json'), 'utf8'));
  if (component === 'core' ? pkg.name !== 'melos' : pkg.id !== 'aria') fail('候选源码的项目标识不匹配。');
  return version(pkg.version);
}

const coreFiles = ['package.json', 'package-lock.json', 'astro.config.mjs', 'tsconfig.json', 'Dockerfile', '.dockerignore', 'src', 'public', 'scripts', 'cli'];
const ariaFiles = ['package.json', 'theme.json', 'src', 'public'];

async function copySource(from, to, path, core = true) {
  const name = path.split('/').at(-1);
  if (name?.startsWith('.env') || name === '.DS_Store' || name === '.git' || name === 'node_modules' || (core && (
      path.startsWith('src/themes/installed-') || path === 'src/themes/aria' ||
      path === 'public/aria-brand' || path === 'public/melos-source-themes' ||
      /^public\/aria-(?:theme(?:-init)?|sidebar-editor)\.js$/u.test(path)))) return;
  const stat = await lstat(join(from, path));
  const target = join(to, path);
  if (stat.isDirectory()) {
    await mkdir(target, { recursive: true });
    for (const entry of await readdir(join(from, path))) await copySource(from, to, `${path}/${entry}`, core);
  } else if (stat.isFile()) {
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(from, path), target);
  } else {
    fail(`源码包含不受支持的文件类型：${path}`);
  }
}

async function digest(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function makeBundle(dirs, output, platform) {
  if (platform && !/^linux\/(?:amd64|arm64)$/u.test(platform)) fail('平台须为 linux/amd64 或 linux/arm64。');
  const versions = { core: await readVersion(dirs.core, 'core'), aria: await readVersion(dirs.aria, 'aria') };
  const dest = resolve(output);
  await mkdir(dirname(dest), { recursive: true });
  const stage = await mkdtemp(join(dirname(dest), '.melos-release-'));
  const build = await mkdtemp(join(tmpdir(), 'melos-release-build-'));
  try {
    try { await lstat(dest); fail('输出目录已存在。'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const core = join(stage, 'source', 'core');
    const aria = join(stage, 'source', 'aria');
    for (const path of coreFiles) await copySource(dirs.core, core, path);
    for (const path of ariaFiles) await copySource(dirs.aria, aria, path, false);
    for (const path of coreFiles) await copySource(core, build, path);
    for (const path of ariaFiles) await copySource(aria, join(build, 'release-aria'), path, false);
    const dockerfile = await readFile(join(build, 'Dockerfile'), 'utf8');
    const buildLine = /^RUN npm run build\s*$/mu;
    if (!buildLine.test(dockerfile)) fail('候选核心 Dockerfile 缺少受支持的主题安装入口。');
    await writeFile(join(build, 'Dockerfile'), dockerfile.replace(buildLine,
      'COPY release-aria /release-aria\nRUN node scripts/install-theme.mjs /release-aria\nRUN npm run build\n'));
    const image = `melos-bundle:core-${versions.core}-aria-${versions.aria}-${randomBytes(6).toString('hex')}`;
    run('docker', ['build', ...(platform ? ['--platform', platform] : []), '--tag', image, build], build);
    run('docker', ['save', '-o', join(stage, 'image.tar'), image], build);
    for (const file of ['docker-compose.image.yml', 'deploy.sh']) {
      await copyFile(resolve(toolDir, file === 'deploy.sh' ? file : '../' + file), join(stage, file));
    }
    const inspection = spawnSync('docker', ['image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', image], { encoding: 'utf8' });
    if (inspection.status !== 0) fail('无法读取候选镜像平台。');
    await writeFile(join(stage, 'image.ref'), image + '\n');
    await writeFile(join(stage, 'release.json'), JSON.stringify({ ...versions, image, platform: inspection.stdout.trim() }, null, 2) + '\n');
    const files = ['image.tar', 'image.ref', 'release.json', 'docker-compose.image.yml', 'deploy.sh'];
    const checksums = await Promise.all(files.map(async file => `${await digest(join(stage, file))}  ${file}\n`));
    await writeFile(join(stage, 'SHA256SUMS'), checksums.join(''));
    await rename(stage, dest);
    console.log(`部署包：${dest}`);
  } finally {
    await rm(stage, { recursive: true, force: true });
    await rm(build, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    core: { type: 'string' }, aria: { type: 'string' }, 'core-repo': { type: 'string' }, 'aria-repo': { type: 'string' },
    component: { type: 'string' }, output: { type: 'string' }, platform: { type: 'string' },
  } });
  const [command] = positionals;
  if (positionals.length !== 1 || !['bundle', 'check', 'update'].includes(command) || !values.core || !values.aria) {
    fail('用法：node scripts/release.mjs bundle|check|update --core DIR --aria DIR [--core-repo OWNER/REPO] [--aria-repo OWNER/REPO] [--component core|aria] [--output DIR] [--platform linux/amd64]');
  }
  const dirs = { core: resolve(values.core), aria: resolve(values.aria) };
  if (command === 'check') {
    const rows = await Promise.all(['core', 'aria'].map(async component => {
      const current = await readVersion(dirs[component], component);
      const remote = values[`${component}-repo`];
      if (!remote) return { component, current, configured: false };
      const release = await latest(remote);
      return { component, current, ...release, newer: newer(release.version, current) };
    }));
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!values.output) fail('请指定尚不存在的 --output 目录。');
  if (command === 'bundle') return makeBundle(dirs, values.output, values.platform);
  const component = values.component;
  if (component !== 'core' && component !== 'aria') fail('请选择 --component core 或 aria。');
  const release = await latest(values[`${component}-repo`]);
  if (!newer(release.version, await readVersion(dirs[component], component))) fail('该组件没有可用的新版本。');
  const staging = await mkdtemp(join(tmpdir(), 'melos-release-source-'));
  try {
    const checkout = join(staging, component);
    run('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '--depth', '1', '--branch', release.tag, '--',
      `https://github.com/${release.repo}.git`, checkout], staging);
    if (await readVersion(checkout, component) !== release.version) fail('Release 标签与源码版本不一致。');
    await makeBundle({ ...dirs, [component]: checkout }, values.output, values.platform);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
