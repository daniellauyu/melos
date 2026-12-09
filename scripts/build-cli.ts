import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build, type Plugin } from 'esbuild';

/**
 * 独立分发版 Melos CLI 不打包 native addon（sharp）与服务端本地备份模块；
 * 仅在服务端仓库目录执行本机备份时由 npm run export / import 或源码 CLI 提供完整能力。
 */
const standaloneBackupStub: Plugin = {
  name: 'melos-standalone-backup-stub',
  setup(buildApi) {
    buildApi.onResolve({ filter: /\/store\/backup(\.ts)?$/ }, () => ({
      path: 'melos-backup-stub',
      namespace: 'melos-stub',
    }));
    buildApi.onLoad({ filter: /.*/, namespace: 'melos-stub' }, () => ({
      contents: `
        const msg = '本机内容备份与恢复需在 Melos 服务端目录执行 npm run export / npm run import。';
        export async function exportContent() { throw new Error(msg); }
        export async function restoreContent() { throw new Error(msg); }
      `,
      loader: 'js',
    }));
  },
};

async function main() {
  const root = process.cwd();
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version: string };
  const skillMd = await readFile(path.join(root, 'cli/skills/melos-publishing/SKILL.md'), 'utf8');
  const outDir = path.join(root, 'dist', 'cli');
  const outFile = path.join(outDir, 'melos.mjs');

  await mkdir(outDir, { recursive: true });
  await build({
    entryPoints: [path.join(root, 'cli/main.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    plugins: [standaloneBackupStub],
    banner: {
      js: [
        '#!/usr/bin/env node',
        "import { createRequire as __melosCreateRequire } from 'node:module';",
        'const require = __melosCreateRequire(import.meta.url);',
      ].join('\n') + '\n',
    },
    define: {
      __MELOS_CLI_BUNDLED__: 'true',
      __MELOS_CLI_VERSION__: JSON.stringify(pkg.version),
      __MELOS_SKILL_MD__: JSON.stringify(skillMd),
    },
  });

  await chmod(outFile, 0o755);
  const bytes = await readFile(outFile);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(path.join(outDir, 'melos.mjs.sha256'), `${sha256}  melos.mjs\n`, 'utf8');
  console.log(`Built standalone Melos CLI v${pkg.version} (${(bytes.length / 1024).toFixed(1)} KB, sha256=${sha256.slice(0, 12)}…)`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
