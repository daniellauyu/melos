import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapSite } from '../src/store/bootstrap';
import { ContentRepo } from '../src/store/repo';

describe('首次安装站点配置', () => {
  let root: string;
  let content: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'melos-bootstrap-'));
    content = join(root, 'content');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('新目录可并发初始化，只留下可读的最小配置', async () => {
    await Promise.all(Array.from({ length: 5 }, () => bootstrapSite(content, false)));
    expect(await readdir(content)).toEqual(['site.yml']);
    const repo = new ContentRepo(content);
    await repo.load();
    expect(repo.site()).toMatchObject({
      title: 'Melos', theme: 'ink', allowIndexing: false,
      modules: { posts: true, pages: true, moments: true },
    });
    expect(repo.all('post')).toEqual([]);
  });

  it('空挂载目录可启动，向导保存后再次启动不覆盖设置', async () => {
    await mkdir(content);
    await bootstrapSite(content, false);
    const repo = new ContentRepo(content);
    await repo.load();
    await repo.updateSite({ title: '我的站点', theme: 'minimal' });
    await bootstrapSite(content, false);
    await repo.load();
    expect(repo.site()).toMatchObject({ title: '我的站点', theme: 'minimal' });
  });

  it('保留原有配置，即使配置已损坏', async () => {
    await mkdir(content);
    const file = join(content, 'site.yml');
    await writeFile(file, 'broken: [');
    await bootstrapSite(content, false);
    expect(await readFile(file, 'utf8')).toBe('broken: [');
    await expect(new ContentRepo(content).load()).rejects.toThrow();
  });

  it('已安装或有内容却丢失 site.yml 时不静默创建配置', async () => {
    await mkdir(content);
    await bootstrapSite(content, true);
    expect(await readdir(content)).toEqual([]);
    await mkdir(join(content, 'posts'));
    await expect(bootstrapSite(content, false)).rejects.toThrow(/缺少 site.yml/);
    expect(await readdir(content)).toEqual(['posts']);
  });

  it('拒绝内容根目录和站点配置的符号链接', async () => {
    const target = join(root, 'outside');
    await mkdir(target);
    await symlink(target, content, 'dir');
    await expect(bootstrapSite(content, false)).rejects.toThrow(/符号链接/);
    expect(await readdir(target)).toEqual([]);
    await symlink(join(root, 'absent'), join(target, 'site.yml'));
    await expect(bootstrapSite(target, false)).rejects.toThrow(/符号链接/);
  });
});
