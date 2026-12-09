import { access, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { resolvePaths } from '../src/config';
import { exportContent, restoreContent } from '../src/store/backup';
import { atomicWrite } from '../src/store/fs';

async function main() {
  const [action, filename, destination] = process.argv.slice(2);
  if (action === 'export' && filename) {
    const outPath = resolve(filename);
    const exists = await access(outPath).then(() => true, () => false);
    if (exists) throw new Error(`目标文件已存在：${outPath}`);
    const data = await exportContent(resolvePaths().contentDir);
    await atomicWrite(outPath, data, 0o600);
    console.log('备份已保存。');
  } else if (action === 'import' && filename && destination) {
    if ((await stat(filename)).size > 60 * 1024 * 1024) throw new Error('压缩包过大。');
    const total = await restoreContent(await readFile(filename), resolve(destination));
    console.log(`已验证并恢复 ${total} 个文件。启动前将 CONTENT_DIR 指向恢复目录。`);
  } else {
    throw new Error('使用 npm run export -- backup.json.gz 或 npm run import -- backup.json.gz ./restored-content');
  }
}

main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
