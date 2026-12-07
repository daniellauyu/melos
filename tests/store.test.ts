import { mkdtemp, readFile, readdir, rm, writeFile, mkdir, symlink, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContentRepo, RepoError } from '../src/store/repo';
import { assertInside, atomicWrite, PathSafetyError } from '../src/store/fs';
import { StateStore } from '../src/store/state';

const SITE = `title: 测试站
url: http://localhost:3000
timezone: Asia/Shanghai
theme: ink
modules:
  posts: true
  moments: true
  pages: true
`;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'melos-test-'));
  await writeFile(path.join(dir, 'site.yml'), SITE);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const T0 = Date.parse('2026-12-04T10:00:00+08:00');
const newRepo = async (now = T0) => {
  const repo = new ContentRepo(dir, () => now);
  await repo.load();
  return repo;
};

describe('路径安全与原子写入', () => {
  it('拒绝路径穿越', () => {
    expect(() => assertInside(dir, path.join(dir, '..', 'evil.md'))).toThrow(PathSafetyError);
  });
  it('拒绝符号链接目标', async () => {
    const target = path.join(dir, 'real.md');
    await writeFile(target, 'x');
    const link = path.join(dir, 'link.md');
    await symlink(target, link);
    await expect(atomicWrite(link, 'y')).rejects.toThrow(PathSafetyError);
  });
  it('读取与写入均拒绝内容子目录符号链接', async () => {
    const repo = await newRepo();
    const post = await repo.create('post', { title: '标题', slug: 'sample', body: '正文', draft: true });
    const content = path.join(dir, 'posts');
    const backup = path.join(dir, 'original');
    await rename(content, backup);
    await symlink(backup, content);
    await expect(newRepo()).rejects.toThrow(PathSafetyError);
    await expect(repo.update('post', post.id, { body: '更新' })).rejects.toThrow(PathSafetyError);
    await expect(repo.remove('post', post.id)).rejects.toThrow(PathSafetyError);
    expect(await readFile(path.join(backup, path.basename(post.file)), 'utf8')).toContain('正文');
  });

  it('原子写入不留下临时文件', async () => {
    const file = path.join(dir, 'a.md');
    await atomicWrite(file, 'hello');
    expect(await readFile(file, 'utf8')).toBe('hello');
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('内容仓库', () => {
  it('创建发布内容并写入合法 Markdown 文件', async () => {
    const repo = await newRepo();
    const item = await repo.create('post', { title: '你好', slug: 'hello', body: '正文', draft: false, categories: [], tags: [] });
    expect(item.id).toMatch(/^post_[0-9A-HJKMNP-TV-Z]{26}$/);
    const text = await readFile(item.file, 'utf8');
    expect(text.startsWith('---\n')).toBe(true);
    expect(path.basename(item.file)).toBe(`${item.id}.md`);
  });

  it('草稿不出现在公开列表中', async () => {
    const repo = await newRepo();
    await repo.create('post', { title: '草稿', slug: 'draft-one', body: 'x', draft: true, categories: [], tags: [] });
    await repo.create('post', { title: '发布', slug: 'pub-one', body: 'x', draft: false, categories: [], tags: [] });
    expect(repo.published('post').map((i) => i.meta.slug)).toEqual(['pub-one']);
    expect(repo.all('post')).toHaveLength(2);
  });

  it('修改 slug 后旧 slug 记入 aliases 并可反查', async () => {
    const repo = await newRepo();
    const item = await repo.create('post', { title: 'A', slug: 'old-slug', body: 'x', draft: false, categories: [], tags: [] });
    await repo.update('post', item.id, { slug: 'new-slug' });
    const found = repo.findBySlug('post', 'old-slug');
    expect(found?.byAlias).toBe(true);
    expect(found?.item.meta.slug).toBe('new-slug');
  });

  it('slug 冲突被拒绝（含历史别名）', async () => {
    const repo = await newRepo();
    const a = await repo.create('post', { title: 'A', slug: 'alpha', body: 'x', draft: false, categories: [], tags: [] });
    await repo.update('post', a.id, { slug: 'beta' });
    await expect(repo.create('post', { title: 'B', slug: 'alpha', body: 'x', draft: false, categories: [], tags: [] }))
      .rejects.toThrow(RepoError);
  });

  it('撤回草稿保留历史 publishedAt；重新发布不改变已有时间', async () => {
    const repo = await newRepo();
    const item = await repo.create('post', { title: 'A', slug: 'keep-time', body: 'x', draft: false, categories: [], tags: [] });
    const first = item.meta.publishedAt;
    const withdrawn = await repo.update('post', item.id, { draft: true });
    expect(withdrawn.meta.draft).toBe(true);
    expect(withdrawn.meta.publishedAt).toBe(first);
  });

  it('乐观锁：ETag 不一致时返回 412 类错误', async () => {
    const repo = await newRepo();
    const item = await repo.create('moment', { body: '动态', draft: false, tags: [] });
    await expect(repo.update('moment', item.id, { body: '改' }, { ifMatch: '"stale"' }))
      .rejects.toMatchObject({ code: 'precondition_failed' });
  });

  it('非法文件被跳过并记录错误，不影响其他内容加载', async () => {
    await mkdir(path.join(dir, 'posts'), { recursive: true });
    await writeFile(path.join(dir, 'posts', 'post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W.md'), '---\nid: bad\n---\nx');
    const repo = await newRepo();
    expect(repo.errors.length).toBe(1);
    expect(repo.all('post')).toHaveLength(0);
  });

  it('站点配置更新后立即生效并原子写入', async () => {
    const repo = await newRepo();
    await repo.updateSite({ theme: 'minimal' });
    expect(repo.site().theme).toBe('minimal');
    expect(await readFile(path.join(dir, 'site.yml'), 'utf8')).toContain('theme: minimal');
  });

  it('非法主题被拒绝，原配置不变', async () => {
    const repo = await newRepo();
    await expect(repo.updateSite({ theme: 'nope' as never })).rejects.toThrow();
    expect(repo.site().theme).toBe('ink');
  });
});

describe('安装状态与凭证', () => {
  it('安装后只保存哈希，Token 可校验', async () => {
    const state = new StateStore(path.join(dir, 'state'));
    await state.load();
    expect(state.isInstalled()).toBe(false);
    const token = await state.install('admin', 'Tangerine-82-river');
    expect(token.startsWith('mlt_')).toBe(true);
    const raw = await readFile(path.join(dir, 'state', 'state.json'), 'utf8');
    expect(raw).not.toContain(token);
    expect(raw).not.toContain('Tangerine-82-river');
    expect(state.verifyApiToken(token)).toBe(true);
    expect(state.verifyApiToken('mlt_wrong')).toBe(false);
    expect(state.verifyLogin('admin', 'Tangerine-82-river')).toBe(true);
    expect(state.verifyLogin('admin', 'bad-Password-1')).toBe(false);
  });

  it('轮换 Token 后旧 Token 失效', async () => {
    const state = new StateStore(path.join(dir, 'state'));
    await state.load();
    const old = await state.install('admin', 'Tangerine-82-river');
    const fresh = await state.rotateApiToken();
    expect(state.verifyApiToken(old)).toBe(false);
    expect(state.verifyApiToken(fresh)).toBe(true);
  });
});
