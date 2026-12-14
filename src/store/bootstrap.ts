import { randomUUID } from 'node:crypto';
import { link, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import YAML from 'yaml';
import { siteSchema } from '../schema';
import { assertNotSymlink, atomicWrite } from './fs';

/** 只为尚未安装的空站点生成配置。已有内容缺少配置时应报错，避免掩盖挂载或恢复失败。 */
export async function bootstrapSite(contentDir: string, installed: boolean): Promise<void> {
  if (installed) return;
  await assertNotSymlink(contentDir);
  await mkdir(contentDir, { recursive: true });
  await assertNotSymlink(contentDir);
  const file = join(contentDir, 'site.yml');
  await assertNotSymlink(file);
  const names = await readdir(contentDir);
  if (names.includes('site.yml')) return;
  const staging = /^\.melos-bootstrap-[0-9a-f-]{36}(?:\.[0-9a-f]{12}\.tmp)?$/u;
  if (names.some((name) => name !== '.gitkeep' && !staging.test(name))) {
    throw new Error('内容目录非空但缺少 site.yml，请检查挂载路径或恢复配置。');
  }

  const defaults = {
    title: 'Melos',
    url: 'http://localhost:3000',
    timezone: 'Asia/Shanghai',
    theme: 'ink',
    allowIndexing: false,
    welcomeOnInstall: true,
    modules: {},
  };
  siteSchema.parse(defaults);
  const staged = join(contentDir, `.melos-bootstrap-${randomUUID()}`);
  await atomicWrite(staged, YAML.stringify(defaults));
  try {
    // 硬链接原子发布已写完的文件。即使检查后另一个进程先完成安装，也不会覆盖配置。
    await link(staged, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    await assertNotSymlink(file);
  } finally {
    await unlink(staged);
  }
}
