import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import packageInfo from '../package.json';
import { archiveName, renderUpgradeScript } from '../scripts/release.mjs';

const repoRoot = resolve(import.meta.dirname, '..');

describe('一键打包与 GitHub Release 升级脚本', () => {
  it('按核心与主题版本及架构生成标准压缩包名', () => {
    expect(archiveName('0.1.31', '0.1.7', 'linux/amd64')).toBe('melos-bundle-0.1.31-aria-0.1.7-linux-amd64.tar.gz');
    expect(archiveName('v0.2.0', 'v0.1.8', 'linux/arm64')).toBe('melos-bundle-0.2.0-aria-0.1.8-linux-arm64.tar.gz');
    expect(() => archiveName('bad-ver', '0.1.7', 'linux/amd64')).toThrow('只接受三段式正式版本号');
  });

  it('生成的 upgrade.sh 与仓库内 Shell 脚本全部通过 POSIX sh 语法校验', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-upgrade-script-'));
    try {
      const script = renderUpgradeScript({
        coreVersion: packageInfo.version,
        ariaVersion: '0.1.7',
        bundleDirName: `melos-bundle-${packageInfo.version}`,
        archiveFilename: archiveName(packageInfo.version, '0.1.7', 'linux/amd64'),
      });
      expect(script).toContain('deploy.sh" load');
      expect(script).toContain('upgrade-from-github.sh');
      expect(script).toContain('/healthz');
      const file = join(dir, 'upgrade.sh');
      writeFileSync(file, script, 'utf8');
      for (const target of [file, join(repoRoot, 'scripts/deploy.sh'), join(repoRoot, 'scripts/upgrade-from-github.sh')]) {
        const res = spawnSync('sh', ['-n', target], { encoding: 'utf8' });
        expect(res.status, `${target}: ${res.stderr}`).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('upgrade-from-github.sh 支持 --help 且拒绝未知参数', () => {
    const script = join(repoRoot, 'scripts/upgrade-from-github.sh');
    const help = spawnSync('sh', [script, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('MELOS_REPO');
    const bad = spawnSync('sh', [script, '--unknown-flag'], { encoding: 'utf8' });
    expect(bad.status).toBe(2);
  });

  it('停服后备份失败会重新启动原容器', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-upgrade-rollback-'));
    const archive = 'candidate.tar.gz';
    try {
      for (const name of ['bin', 'candidate', 'content', 'state']) mkdirSync(join(dir, name));
      writeFileSync(join(dir, 'candidate/image.ref'), 'melos:test\n');
      expect(spawnSync('tar', ['-czf', archive, 'candidate'], { cwd: dir }).status).toBe(0);
      const hash = createHash('sha256').update(readFileSync(join(dir, archive))).digest('hex');
      writeFileSync(join(dir, archive + '.sha256'), `${hash}  ${archive}\n`);
      writeFileSync(join(dir, 'compose.env'), "CONTENT_DIR='" + join(dir, 'content') + "'\nSTATE_DIR='" + join(dir, 'state') + "'\n");
      writeFileSync(join(dir, 'upgrade.sh'), renderUpgradeScript({
        coreVersion: packageInfo.version, ariaVersion: '0.1.8', bundleDirName: 'candidate', archiveFilename: archive,
      }));
      writeFileSync(join(dir, 'bin/docker'), `#!/bin/sh
printf '%s\\n' "$*" >> "$DOCKER_CALLS"
case "$1" in
  ps) echo old-container ;;
  inspect) echo sha256:123456789 ;;
esac
`, { mode: 0o755 });
      writeFileSync(join(dir, 'bin/tar'), `#!/bin/sh
if [ "$1" = -xzf ]; then exec /usr/bin/tar "$@"; fi
exit 1
`, { mode: 0o755 });
      const run = spawnSync('sh', ['upgrade.sh'], { cwd: dir, encoding: 'utf8', env: {
        ...process.env,
        PATH: join(dir, 'bin') + ':' + process.env.PATH,
        DOCKER_CALLS: join(dir, 'docker-calls'),
        MELOS_ENV_FILE: join(dir, 'compose.env'),
        MELOS_RELEASE_ROOT: join(dir, 'releases'),
        MELOS_BACKUP_ROOT: join(dir, 'backups'),
        MELOS_DEPLOY_DIR: join(dir, 'deploy'),
      } });
      expect(run.status, run.stdout + run.stderr).toBe(1);
      expect(readFileSync(join(dir, 'docker-calls'), 'utf8')).toMatch(/stop old-container\nstart old-container\n$/u);
      expect(readFileSync(join(dir, 'compose.env'), 'utf8')).not.toContain('MELOS_IMAGE');
      expect(existsSync(join(dir, archive))).toBe(true);
      expect(existsSync(join(dir, archive + '.sha256'))).toBe(true);
      expect(existsSync(join(dir, 'upgrade.sh'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('升级成功后自动清理上传的安装包与升级脚本', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-upgrade-cleanup-'));
    const archive = 'candidate.tar.gz';
    try {
      for (const name of ['bin', 'candidate', 'content', 'state']) mkdirSync(join(dir, name));
      writeFileSync(join(dir, 'candidate/image.ref'), 'melos:test\n');
      writeFileSync(join(dir, 'candidate/deploy.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      expect(spawnSync('tar', ['-czf', archive, 'candidate'], { cwd: dir }).status).toBe(0);
      const hash = createHash('sha256').update(readFileSync(join(dir, archive))).digest('hex');
      writeFileSync(join(dir, archive + '.sha256'), `${hash}  ${archive}\n`);
      writeFileSync(join(dir, 'compose.env'), "CONTENT_DIR='" + join(dir, 'content') + "'\nSTATE_DIR='" + join(dir, 'state') + "'\n");
      writeFileSync(join(dir, 'upgrade.sh'), renderUpgradeScript({
        coreVersion: packageInfo.version, ariaVersion: '0.1.8', bundleDirName: 'candidate', archiveFilename: archive,
      }));
      writeFileSync(join(dir, 'bin/docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(join(dir, 'bin/curl'), '#!/bin/sh\necho \'{"status":"ok"}\'\n', { mode: 0o755 });
      const run = spawnSync('sh', ['upgrade.sh'], { cwd: dir, encoding: 'utf8', env: {
        ...process.env,
        PATH: join(dir, 'bin') + ':' + process.env.PATH,
        MELOS_ENV_FILE: join(dir, 'compose.env'),
        MELOS_RELEASE_ROOT: join(dir, 'releases'),
        MELOS_BACKUP_ROOT: join(dir, 'backups'),
        MELOS_DEPLOY_DIR: join(dir, 'deploy'),
      } });
      expect(run.status, run.stdout + run.stderr).toBe(0);
      expect(readFileSync(join(dir, 'compose.env'), 'utf8')).toContain('MELOS_IMAGE=melos:test');
      expect(existsSync(join(dir, archive))).toBe(false);
      expect(existsSync(join(dir, archive + '.sha256'))).toBe(false);
      expect(existsSync(join(dir, 'upgrade.sh'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
