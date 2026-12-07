import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ZodError } from 'zod';
import { type ContentType, metaSchemaFor, siteSchema, type SiteConfig, type SeoMeta, type TriState, idPattern } from '../schema';
import { ulid } from '../utils/ulid';
import { assertInside, assertNotSymlink, atomicWrite, removeFile } from './fs';
import { parseDocument, serializeDocument } from './frontmatter';

export type Kind = ContentType;

const DIR: Record<Kind, string> = { post: 'posts', moment: 'moments', page: 'pages' };
const FM_ORDER = [
  'id', 'title', 'slug', 'aliases', 'description', 'createdAt', 'updatedAt', 'publishedAt',
  'draft', 'pinned', 'toc', 'copyright', 'categories', 'tags', 'cover', 'seo',
];

/** 统一的内容元数据形状（三类内容的并集，按 Kind 校验后使用）。 */
export interface ItemMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  draft: boolean;
  title?: string;
  slug?: string;
  aliases?: string[];
  description?: string;
  categories?: string[];
  tags?: string[];
  cover?: string;
  pinned?: boolean;
  toc?: TriState;
  copyright?: TriState;
  seo?: SeoMeta;
}

export interface StoredItem {
  kind: Kind;
  id: string;
  file: string;
  etag: string;
  meta: ItemMeta;
  body: string;
}

export interface LoadError {
  file: string;
  message: string;
}

/** 业务错误，带 HTTP 语义，由路由层转换为响应。 */
export class RepoError extends Error {
  constructor(
    public readonly code: 'not_found' | 'conflict' | 'precondition_failed' | 'validation_error',
    message: string,
  ) {
    super(message);
  }
}

export function etagOf(text: string): string {
  return `"${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)}"`;
}

function nowIso(ms: number): string {
  // 以站点默认偏移 +08:00 之外的 UTC 输出亦合法（带时区偏移）；展示层按站点时区格式化。
  return new Date(ms).toISOString();
}

function validationMessage(err: ZodError): string {
  const first = err.issues[0];
  if (!first) return '内容校验失败';
  const field = first.path.join('.');
  return field ? `${field}: ${first.message}` : first.message;
}

export interface CreateInput {
  title?: string;
  slug?: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  cover?: string;
  pinned?: boolean;
  toc?: TriState;
  copyright?: TriState;
  seo?: SeoMeta;
  body: string;
  draft: boolean;
}

export type UpdateInput = Partial<CreateInput>;

/**
 * 内容仓库：唯一的内容读写入口与内存索引。
 * 所有写操作串行执行（写锁），并通过原子写入落盘。
 */
export class ContentRepo {
  private readonly items = new Map<Kind, Map<string, StoredItem>>();
  private siteConfig!: SiteConfig;
  readonly errors: LoadError[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly contentDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    await mkdir(this.contentDir, { recursive: true });
    this.errors.length = 0;
    for (const kind of Object.keys(DIR) as Kind[]) {
      const map = new Map<string, StoredItem>();
      this.items.set(kind, map);
      const dir = path.join(this.contentDir, DIR[kind]);
      await mkdir(dir, { recursive: true });
      for (const name of (await readdir(dir)).sort()) {
        if (!name.endsWith('.md')) continue;
        const file = path.join(dir, name);
        try {
          const item = await this.readItem(kind, file, name);
          if (map.has(item.id)) throw new Error(`重复 ID: ${item.id}`);
          map.set(item.id, item);
        } catch (err) {
          this.errors.push({ file: path.relative(this.contentDir, file), message: (err as Error).message });
        }
      }
    }
    this.siteConfig = await this.readSite();
  }

  private async readSite(): Promise<SiteConfig> {
    const file = path.join(this.contentDir, 'site.yml');
    await assertNotSymlink(file);
    const raw = await readFile(file, 'utf8');
    const data: unknown = YAML.parse(raw, { schema: 'core' });
    try {
      return siteSchema.parse(data);
    } catch (err) {
      if (err instanceof ZodError) throw new Error(`site.yml 校验失败: ${validationMessage(err)}`);
      throw err;
    }
  }

  private async readItem(kind: Kind, file: string, name: string): Promise<StoredItem> {
    await assertNotSymlink(file);
    const text = await readFile(file, 'utf8');
    const { meta, body } = parseDocument(text);
    let parsed: ItemMeta;
    try {
      parsed = metaSchemaFor(kind, this.now()).parse(meta) as ItemMeta;
    } catch (err) {
      if (err instanceof ZodError) throw new Error(validationMessage(err));
      throw err;
    }
    if (`${parsed.id}.md` !== name) throw new Error('文件名必须为 <id>.md');
    if (!idPattern(kind).test(parsed.id)) throw new Error('ID 前缀与目录不匹配');
    return { kind, id: parsed.id, file, etag: etagOf(text), meta: parsed, body };
  }

  // ---------- 读取 ----------

  site(): SiteConfig {
    return this.siteConfig;
  }

  all(kind: Kind): StoredItem[] {
    return [...(this.items.get(kind)?.values() ?? [])].sort(compareByPublish);
  }

  /** 公开可见：非草稿且已发布。 */
  published(kind: Kind): StoredItem[] {
    return this.all(kind).filter((i) => !i.meta.draft && i.meta.publishedAt !== null);
  }

  get(kind: Kind, id: string): StoredItem | undefined {
    return this.items.get(kind)?.get(id);
  }

  /** 按 slug 或历史别名查找；byAlias=true 表示通过旧路径命中（调用方应 301）。 */
  findBySlug(kind: Kind, slug: string): { item: StoredItem; byAlias: boolean } | undefined {
    const all = this.all(kind);
    const direct = all.find((i) => i.meta.slug === slug);
    if (direct) return { item: direct, byAlias: false };
    const alias = all.find((i) => i.meta.aliases?.includes(slug));
    return alias ? { item: alias, byAlias: true } : undefined;
  }

  // ---------- 写入（串行） ----------

  /** 将任务放入写队列，保证同一进程内写操作顺序执行。 */
  withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private assertSlugFree(kind: Kind, slug: string, aliases: string[], selfId: string | null): void {
    if (kind === 'moment') return;
    for (const other of this.all(kind)) {
      if (other.id === selfId) continue;
      const taken = new Set([other.meta.slug, ...(other.meta.aliases ?? [])]);
      if (taken.has(slug) || aliases.some((a) => taken.has(a))) {
        throw new RepoError('validation_error', `slug 已被占用: ${slug}`);
      }
    }
  }

  async create(kind: Kind, input: CreateInput): Promise<StoredItem> {
    return this.withLock(async () => {
      const t = this.now();
      const stamp = nowIso(t);
      const id = `${kind}_${ulid(t)}`;
      const raw: Record<string, unknown> = {
        id,
        createdAt: stamp,
        updatedAt: stamp,
        publishedAt: input.draft ? null : stamp,
        draft: input.draft,
        description: input.description ?? '',
        tags: input.tags ?? [],
      };
      if (kind !== 'moment') {
        raw.title = input.title ?? '';
        raw.slug = input.slug ?? '';
        raw.aliases = [];
        if (input.toc !== undefined) raw.toc = input.toc;
        if (input.seo && (input.seo.title || input.seo.description || input.seo.noindex)) raw.seo = input.seo;
      }
      if (kind === 'post') {
        raw.categories = input.categories ?? [];
        if (input.cover) raw.cover = input.cover;
        if (input.pinned !== undefined) raw.pinned = input.pinned;
        if (input.copyright !== undefined) raw.copyright = input.copyright;
      }
      return this.validateAndPersist(kind, raw, input.body, null);
    });
  }

  async update(kind: Kind, id: string, patch: UpdateInput, opts: { ifMatch?: string } = {}): Promise<StoredItem> {
    return this.withLock(async () => {
      const current = this.get(kind, id);
      if (!current) throw new RepoError('not_found', '内容不存在');
      if (opts.ifMatch !== undefined && opts.ifMatch !== current.etag) {
        throw new RepoError('precondition_failed', '内容已被修改，请刷新后重试');
      }
      const t = this.now();
      const raw: Record<string, unknown> = { ...current.meta };
      for (const key of ['title', 'slug', 'description', 'tags', 'categories', 'cover', 'pinned', 'toc', 'copyright'] as const) {
        if (patch[key] !== undefined) raw[key] = patch[key];
      }
      if (patch.cover === '') delete raw.cover;
      if (patch.seo !== undefined) {
        if (patch.seo.title || patch.seo.description || patch.seo.noindex) {
          raw.seo = patch.seo;
        } else {
          delete raw.seo;
        }
      }
      if (kind !== 'moment' && patch.slug !== undefined && patch.slug !== current.meta.slug) {
        const old = current.meta.slug ?? '';
        const aliases = [...(current.meta.aliases ?? [])];
        if (old && !aliases.includes(old)) aliases.push(old);
        raw.aliases = aliases.filter((a) => a !== patch.slug);
      }
      if (patch.draft !== undefined) {
        raw.draft = patch.draft;
        if (!patch.draft && !raw.publishedAt) raw.publishedAt = nowIso(t);
      }
      raw.updatedAt = nowIso(t);
      const body = patch.body ?? current.body;
      return this.validateAndPersist(kind, raw, body, id);
    });
  }

  async remove(kind: Kind, id: string): Promise<void> {
    return this.withLock(async () => {
      const current = this.get(kind, id);
      if (!current) throw new RepoError('not_found', '内容不存在');
      assertInside(path.join(this.contentDir, DIR[kind]), current.file);
      await removeFile(current.file);
      this.items.get(kind)?.delete(id);
    });
  }

  private async validateAndPersist(
    kind: Kind,
    raw: Record<string, unknown>,
    body: string,
    selfId: string | null,
  ): Promise<StoredItem> {
    let meta: ItemMeta;
    try {
      meta = metaSchemaFor(kind, this.now()).parse(raw) as ItemMeta;
    } catch (err) {
      if (err instanceof ZodError) throw new RepoError('validation_error', validationMessage(err));
      throw err;
    }
    this.assertSlugFree(kind, meta.slug ?? '', meta.aliases ?? [], selfId);

    const ordered: Record<string, unknown> = {};
    for (const key of FM_ORDER) {
      if (key in meta) ordered[key] = (meta as unknown as Record<string, unknown>)[key];
    }
    const text = serializeDocument(ordered, body);
    const dir = path.join(this.contentDir, DIR[kind]);
    const file = path.join(dir, `${meta.id}.md`);
    assertInside(dir, file);
    await mkdir(dir, { recursive: true });
    await atomicWrite(file, text);

    const item: StoredItem = { kind, id: meta.id, file, etag: etagOf(text), meta, body: body.replace(/\s+$/, '') };
    const map = this.items.get(kind) ?? new Map<string, StoredItem>();
    map.set(meta.id, item);
    this.items.set(kind, map);
    return item;
  }

  /** 更新站点配置（站点数据文件 site.yml，原子写入）。 */
  async updateSite(patch: Partial<SiteConfig>): Promise<SiteConfig> {
    return this.withLock(async () => {
      const merged = siteSchema.parse({ ...this.siteConfig, ...patch });
      const file = path.join(this.contentDir, 'site.yml');
      await atomicWrite(file, YAML.stringify(merged, { lineWidth: 0 }));
      this.siteConfig = merged;
      return merged;
    });
  }
}

function compareByPublish(a: StoredItem, b: StoredItem): number {
  if (a.kind === 'post' && b.kind === 'post') {
    const pa = a.meta.pinned ? 1 : 0;
    const pb = b.meta.pinned ? 1 : 0;
    if (pa !== pb) return pb - pa;
  }
  const ta = Date.parse(a.meta.publishedAt ?? a.meta.updatedAt);
  const tb = Date.parse(b.meta.publishedAt ?? b.meta.updatedAt);
  if (ta !== tb) return tb - ta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}
