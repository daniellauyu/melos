import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
});
