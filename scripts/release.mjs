import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const toolDir = dirname(fileURLToPath(import.meta.url));
const versionPattern = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const repoPattern = /^[\w.-]+\/[\w.-]+$/u;

function fail(message) { throw new Error(message); }
function run(command, args, cwd, extraEnv) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', env: extraEnv ? { ...process.env, ...extraEnv } : process.env });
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

function validateRepo(repo) {
  if (typeof repo !== 'string' || !repoPattern.test(repo) || repo.split('/').some(part => part === '.' || part === '..')) {
    fail('请显式指定 GitHub owner/repo。');
  }
  return repo;
}

export function archiveName(coreVersion, ariaVersion, platform = 'linux/amd64') {
  const arch = platform.replace(/^linux\//u, '');
  return `melos-bundle-${version(coreVersion)}-aria-${version(ariaVersion)}-linux-${arch}.tar.gz`;
}

export function renderUpgradeScript({ coreVersion, ariaVersion, bundleDirName, archiveFilename }) {
  const core = version(coreVersion);
  const aria = version(ariaVersion);
  return `#!/bin/sh
set -eu

# Melos v${core} (Aria v${aria}) 生产一键升级脚本
# 将本脚本与 ${archiveFilename}、${archiveFilename}.sha256 放在同一目录后执行：
#   sh upgrade.sh

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
ARCHIVE="${archiveFilename}"
SHA_FILE="\${ARCHIVE}.sha256"
BUNDLE_NAME="${bundleDirName}"
ENV_FILE="\${MELOS_ENV_FILE:-/etc/melos-blog/compose.env}"
RELEASE_ROOT="\${MELOS_RELEASE_ROOT:-/opt/melos/releases}"
BACKUP_ROOT="\${MELOS_BACKUP_ROOT:-/var/lib/melos-blog/backups}"
PROJECT_NAME="\${MELOS_PROJECT:-melos-blog}"
DEPLOY_DIR="\${MELOS_DEPLOY_DIR:-/var/lib/melos-blog}"

echo "==> [1/6] 校验部署包完整性..."
cd "$SCRIPT_DIR"
test -f "$ARCHIVE" || { echo "错误：未找到 $ARCHIVE（请将脚本与部署包放在同一目录）" >&2; exit 1; }
test -f "$SHA_FILE" || { echo "错误：未找到 $SHA_FILE" >&2; exit 1; }
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c "$SHA_FILE"
else
  shasum -a 256 -c "$SHA_FILE"
fi

echo "==> [2/6] 读取现有生产配置：$ENV_FILE"
test -f "$ENV_FILE" || { echo "错误：未找到 $ENV_FILE" >&2; exit 1; }
set -a
. "$ENV_FILE"
set +a
test -n "\${CONTENT_DIR:-}" && test -d "$CONTENT_DIR" || { echo "错误：CONTENT_DIR 无效：\${CONTENT_DIR:-<空>}" >&2; exit 1; }
test -n "\${STATE_DIR:-}" && test -d "$STATE_DIR" || { echo "错误：STATE_DIR 无效：\${STATE_DIR:-<空>}" >&2; exit 1; }
PUBLISH_ADDR="\${MELOS_PUBLISH:-127.0.0.1:3001}"
export MELOS_PROJECT="$PROJECT_NAME" MELOS_DEPLOY_DIR="$DEPLOY_DIR"
mkdir -p "$DEPLOY_DIR"
UPGRADE_LOCK="$DEPLOY_DIR/.melos-upgrade.lock"
mkdir "$UPGRADE_LOCK" || { echo "错误：另一项升级正在运行。" >&2; exit 1; }
RUNNING_CID=""
RECOVERY_IMAGE=""
RECOVER=0
ENV_TEMP=""
cleanup_upgrade() {
  result="$?"
  trap - EXIT HUP INT TERM
  if [ "$RECOVER" -eq 1 ]; then
    echo "升级未完成，正在恢复旧服务。" >&2
    if docker start "$RUNNING_CID" >/dev/null 2>&1; then
      :
    elif ! sh "$BUNDLE_DIR/deploy.sh" use "$RECOVERY_IMAGE"; then
      echo "错误：旧服务恢复失败，请检查容器和镜像 $RECOVERY_IMAGE。" >&2
    fi
  fi
  if [ -n "$ENV_TEMP" ]; then rm -f "$ENV_TEMP" || true; fi
  rmdir "$UPGRADE_LOCK" || true
  exit "$result"
}
trap cleanup_upgrade EXIT
trap 'exit 1' HUP INT TERM

echo "==> [3/6] 解压部署包到 $RELEASE_ROOT/$BUNDLE_NAME..."
mkdir -p "$RELEASE_ROOT"
rm -rf "\${RELEASE_ROOT:?}/\${BUNDLE_NAME}"
tar -xzf "$SCRIPT_DIR/$ARCHIVE" -C "$RELEASE_ROOT"
BUNDLE_DIR="$RELEASE_ROOT/$BUNDLE_NAME"
NEW_IMAGE=$(cat "$BUNDLE_DIR/image.ref")
if [ -f "$BUNDLE_DIR/503.html" ]; then
  mkdir -p "$DEPLOY_DIR/error"
  chmod 0755 "$DEPLOY_DIR" "$DEPLOY_DIR/error"
  cp -f "$BUNDLE_DIR/503.html" "$DEPLOY_DIR/error/503.html"
  chmod 0644 "$DEPLOY_DIR/error/503.html"
fi

echo "==> [4/6] 停服并成对备份现有数据..."
umask 077
SNAPSHOT="$BACKUP_ROOT/pre-${core}-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$SNAPSHOT"
RUNNING_CID=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT_NAME" --filter "label=com.docker.compose.service=melos")
if [ -z "$RUNNING_CID" ] && [ -n "\${MELOS_CONTAINER_NAME:-}" ]; then
  RUNNING_CID=$(docker ps -q --filter "name=^/\${MELOS_CONTAINER_NAME}$" | head -n 1 || true)
fi
if [ -n "$RUNNING_CID" ]; then
  OLD_IMAGE_ID=$(docker inspect --format '{{.Image}}' "$RUNNING_CID")
  RECOVERY_IMAGE="melos-local-rollback:\${OLD_IMAGE_ID#sha256:}"
  docker image tag "$OLD_IMAGE_ID" "$RECOVERY_IMAGE"
  RECOVER=1
  docker stop "$RUNNING_CID" >/dev/null
fi
tar -C "$(dirname "$CONTENT_DIR")" -czf "$SNAPSHOT/content.tar.gz" "$(basename "$CONTENT_DIR")"
tar -C "$(dirname "$STATE_DIR")" -czf "$SNAPSHOT/state.tar.gz" "$(basename "$STATE_DIR")"
cp -p "$ENV_FILE" "$SNAPSHOT/compose.env"
echo "    备份已保存：$SNAPSHOT"

echo "==> [5/6] 导入新镜像并切换服务（失败将自动回滚）..."
sh "$BUNDLE_DIR/deploy.sh" load

echo "==> [6/6] 健康验收并更新配置记录..."
curl -fsS "http://\${PUBLISH_ADDR}/healthz"
echo ""
ENV_TEMP=$(mktemp "$ENV_FILE.XXXXXX")
cp -p "$ENV_FILE" "$ENV_TEMP"
awk -v image="$NEW_IMAGE" '
  /^MELOS_IMAGE=/ { if (!found++) print "MELOS_IMAGE=" image; next }
  { print }
  END { if (!found) print "MELOS_IMAGE=" image }
' "$ENV_FILE" > "$ENV_TEMP"
mv -f "$ENV_TEMP" "$ENV_FILE"
ENV_TEMP=""
RECOVER=0
if [ -f "$BUNDLE_DIR/upgrade-from-github.sh" ]; then
  if ! (mkdir -p /opt/melos && install -m 0755 "$BUNDLE_DIR/upgrade-from-github.sh" /opt/melos/upgrade-from-github.sh); then
    echo "站点已升级，但无法更新宿主机的升级脚本。" >&2
  fi
fi
docker ps --filter "label=com.docker.compose.project=$PROJECT_NAME" --format 'table {{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}'
if [ "\${MELOS_KEEP_INSTALLER:-0}" != "1" ]; then
  rm -f "$SCRIPT_DIR/$ARCHIVE" "$SCRIPT_DIR/$SHA_FILE" "$0" || true
  echo "已清理上传的安装包：$ARCHIVE、$SHA_FILE 及当前升级脚本"
fi

echo ""
echo "升级完成！当前运行镜像：$NEW_IMAGE"
echo "备份目录：$SNAPSHOT"
echo "后续直接从 GitHub Release 升级：sh /opt/melos/upgrade-from-github.sh"
echo "如需回滚，执行："
echo "  (set -a; . $ENV_FILE; set +a; MELOS_PROJECT=$PROJECT_NAME MELOS_DEPLOY_DIR=$DEPLOY_DIR sh $BUNDLE_DIR/deploy.sh rollback)"
`;
}

async function latest(repo) {
  validateRepo(repo);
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

const coreFiles = ['package.json', 'package-lock.json', 'astro.config.mjs', 'tsconfig.json', 'Dockerfile', '.dockerignore', 'src', 'public', 'scripts', 'cli', 'deploy'];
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

async function makeBundle(dirs, output, platform, npmRegistry) {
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
    const registry = npmRegistry ?? process.env.MELOS_NPM_REGISTRY;
    run('docker', [
      'build',
      ...(platform ? ['--platform', platform] : []),
      ...(registry ? ['--build-arg', `NPM_REGISTRY=${registry}`] : []),
      '--tag', image,
      build,
    ], build);
    run('docker', ['save', '-o', join(stage, 'image.tar'), image], build);
    for (const file of ['docker-compose.image.yml', 'deploy.sh', 'upgrade-from-github.sh']) {
      await copyFile(resolve(toolDir, file === 'docker-compose.image.yml' ? '../' + file : file), join(stage, file));
    }
    await copyFile(resolve(toolDir, '../deploy/503.html'), join(stage, '503.html'));
    await chmod(join(stage, 'deploy.sh'), 0o755);
    await chmod(join(stage, 'upgrade-from-github.sh'), 0o755);
    const inspection = spawnSync('docker', ['image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', image], { encoding: 'utf8' });
    if (inspection.status !== 0) fail('无法读取候选镜像平台。');
    const resolvedPlatform = inspection.stdout.trim();
    await writeFile(join(stage, 'image.ref'), image + '\n');
    await writeFile(join(stage, 'release.json'), JSON.stringify({ ...versions, image, platform: resolvedPlatform }, null, 2) + '\n');
    const files = ['image.tar', 'image.ref', 'release.json', 'docker-compose.image.yml', 'deploy.sh', 'upgrade-from-github.sh', '503.html'];
    const checksums = await Promise.all(files.map(async file => `${await digest(join(stage, file))}  ${file}\n`));
    await writeFile(join(stage, 'SHA256SUMS'), checksums.join(''));
    await rename(stage, dest);
    console.log(`部署包：${dest}`);
    return { dest, versions, image, platform: resolvedPlatform };
  } finally {
    await rm(stage, { recursive: true, force: true });
    await rm(build, { recursive: true, force: true });
  }
}

async function publishReleaseDirs(packDirs, repo, verifyTag = false) {
  validateRepo(repo);
  const packs = await Promise.all(packDirs.map(async packDir => {
    const dir = resolve(packDir);
    const meta = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8'));
    return { dir, meta };
  }));
  const { dir, meta } = packs[0];
  if (packs.some(pack => pack.meta.core !== meta.core || pack.meta.aria !== meta.aria)
    || new Set(packs.map(pack => pack.meta.platform)).size !== packs.length) {
    fail('发布包必须具有相同的 Melos 与 Aria 版本，且平台不能重复。');
  }
  const tag = `v${version(meta.core)}`;
  const assets = packs.flatMap(pack => [pack.meta.archive, pack.meta.checksum, pack.meta.upgradeScript]
    .map(name => join(pack.dir, name)));
  if (meta.githubUpgradeScript) assets.push(join(dir, meta.githubUpgradeScript));
  const check = spawnSync('gh', ['release', 'view', tag, '--repo', repo], { stdio: 'ignore' });
  if (check.status === 0) {
    run('gh', ['release', 'upload', tag, ...assets, '--repo', repo, '--clobber'], dir);
    console.log(`已更新 GitHub Release ${repo}@${tag} 资产`);
  } else {
    const notes = [
      `Melos \`v${meta.core}\` + Aria \`v${meta.aria}\` 预构建生产部署包（${packs.map(pack => pack.meta.platform).join('、')}）。`,
      '',
      '### 服务器一键升级',
      '```bash',
      'sh /opt/melos/upgrade-from-github.sh',
      '```',
      '',
      '### 手动上传升级',
      ...packs.map(({ meta }) =>
        `${meta.platform}：下载 \`${meta.archive}\`、\`${meta.checksum}\` 与 \`${meta.upgradeScript}\` 到同一目录后执行 \`sh ${meta.upgradeScript}\`。`),
    ].join('\n');
    run('gh', [
      'release', 'create', tag, ...assets,
      '--repo', repo,
      ...(verifyTag ? ['--verify-tag'] : []),
      '--title', `Melos v${meta.core} (Aria v${meta.aria})`,
      '--notes', notes,
    ], dir);
    console.log(`已发布 GitHub Release ${repo}@${tag}`);
  }
}

async function packRelease(dirs, output, platform, npmRegistry, publishRepo) {
  const dest = resolve(output);
  await mkdir(dest, { recursive: true });
  const coreVer = await readVersion(dirs.core, 'core');
  const bundleDirName = `melos-bundle-${coreVer}`;
  const bundle = await makeBundle(dirs, join(dest, bundleDirName), platform, npmRegistry);
  const tarName = archiveName(bundle.versions.core, bundle.versions.aria, bundle.platform);
  const tarPath = join(dest, tarName);
  run('tar', ['-czf', tarPath, '-C', dest, bundleDirName], dest, { COPYFILE_DISABLE: '1' });
  const shaName = `${tarName}.sha256`;
  const sha = await digest(tarPath);
  await writeFile(join(dest, shaName), `${sha}  ${tarName}\n`);
  const upgradeName = bundle.platform === 'linux/arm64' ? 'upgrade-linux-arm64.sh' : 'upgrade.sh';
  await writeFile(join(dest, upgradeName), renderUpgradeScript({
    coreVersion: bundle.versions.core,
    ariaVersion: bundle.versions.aria,
    bundleDirName,
    archiveFilename: tarName,
  }));
  await chmod(join(dest, upgradeName), 0o755);
  const githubUpgradeName = 'upgrade-from-github.sh';
  await copyFile(resolve(toolDir, githubUpgradeName), join(dest, githubUpgradeName));
  await chmod(join(dest, githubUpgradeName), 0o755);
  const meta = {
    core: bundle.versions.core,
    aria: bundle.versions.aria,
    image: bundle.image,
    platform: bundle.platform,
    bundleDirName,
    archive: tarName,
    checksum: shaName,
    upgradeScript: upgradeName,
    githubUpgradeScript: githubUpgradeName,
  };
  await writeFile(join(dest, 'pack.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`打包完成：${dest}`);
  console.log(`  压缩包：${tarPath}`);
  console.log(`  校验和：${join(dest, shaName)}`);
  console.log(`  升级脚本：${join(dest, upgradeName)}`);
  if (publishRepo) await publishReleaseDirs([dest], publishRepo);
  return meta;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    core: { type: 'string' }, aria: { type: 'string' }, 'core-repo': { type: 'string' }, 'aria-repo': { type: 'string' },
    component: { type: 'string' }, output: { type: 'string' }, platform: { type: 'string' },
    'npm-registry': { type: 'string' }, 'publish-github': { type: 'string' },
    dir: { type: 'string', multiple: true }, repo: { type: 'string' }, 'verify-tag': { type: 'boolean' },
  } });
  const [command] = positionals;
  if (command === 'publish') {
    if (!values.dir?.length || !values.repo) fail('用法：node scripts/release.mjs publish --dir PACK_DIR [--dir PACK_DIR] --repo OWNER/REPO');
    return publishReleaseDirs(values.dir, values.repo, values['verify-tag']);
  }
  if (positionals.length !== 1 || !['bundle', 'pack', 'check', 'update'].includes(command) || !values.core || !values.aria) {
    fail('用法：node scripts/release.mjs bundle|pack|check|update|publish --core DIR --aria DIR [--output DIR] [--platform linux/amd64] [--npm-registry URL] [--publish-github OWNER/REPO]');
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
  if (command === 'bundle') return makeBundle(dirs, values.output, values.platform, values['npm-registry']);
  if (command === 'pack') return packRelease(dirs, values.output, values.platform, values['npm-registry'], values['publish-github']);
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
    await makeBundle({ ...dirs, [component]: checkout }, values.output, values.platform, values['npm-registry']);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
