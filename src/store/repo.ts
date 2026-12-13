import type { PostMetadata, PostTemplate } from '../schema/post-settings';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ZodError } from 'zod';
import { type ContentCommentMode, type ContentType, metaSchemaFor, siteSchema, type SiteConfig, type SeoMeta, type TriState, idPattern } from '../schema';
import { pagePathConflict } from '../schema/permalinks';
import { ulid } from '../utils/ulid';
import { assertInside, assertNotSymlink, atomicWrite, removeFile } from './fs';
import { parseDocument, serializeDocument } from './frontmatter';

export type Kind = ContentType;

const DIR: Record<Kind, string> = { post: 'posts', moment: 'moments', page: 'pages' };
const FM_ORDER = [
  'id', 'title', 'slug', 'aliases', 'description', 'createdAt', 'updatedAt', 'publishedAt',
  'draft', 'trashedAt', 'importedPublishedAt', 'importDigest', 'pinned', 'toc', 'banner', 'copyright', 'comments', 'categories', 'tags', 'cover', 'seo', 'template', 'metadata',
];

/** 统一的内容元数据形状（三类内容的并集，按 Kind 校验后使用）。 */
export interface ItemMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  draft: boolean;
  trashedAt?: string;
  importedPublishedAt?: string;
  importDigest?: string;
  comments?: ContentCommentMode;
  title?: string;
  slug?: string;
  aliases?: string[];
  description?: string;
  categories?: string[];
  tags?: string[];
  cover?: string;
  pinned?: boolean;
  toc?: TriState;
  banner?: TriState;
  copyright?: TriState;
  seo?: SeoMeta;
  template?: PostTemplate;
  metadata?: PostMetadata;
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

export class DuplicateMarkdownImport extends Error {
  constructor(public readonly item: StoredItem) {
    super('这份 Markdown 已导入。');
  }
}

export function etagOf(text: string): string {
  return `"${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)}"`;
}

/** 判断内容当前是否公开可见（非草稿、未入回收站、且已到达发布时间）。 */
export function isPubliclyVisible(item: StoredItem, nowMs = Date.now()): boolean {
  if (item.meta.draft || item.meta.trashedAt || !item.meta.publishedAt) return false;
  const ts = Date.parse(item.meta.publishedAt);
  return Number.isFinite(ts) && ts <= nowMs;
}

/** 判断内容是否处于定时发布等待状态（非草稿且发布时间晚于当前时间）。 */
export function isScheduled(item: StoredItem, nowMs = Date.now()): boolean {
  if (item.meta.draft || item.meta.trashedAt || !item.meta.publishedAt) return false;
  const ts = Date.parse(item.meta.publishedAt);
  return Number.isFinite(ts) && ts > nowMs;
}

function hasSeo(seo: Partial<SeoMeta>): boolean {
  return Boolean(seo.title || seo.description || seo.keywords?.length || seo.ogImage || seo.canonical || seo.noindex);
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
  banner?: TriState;
  copyright?: TriState;
  comments?: ContentCommentMode;
  seo?: Partial<SeoMeta> | null;
  template?: PostTemplate;
  metadata?: PostMetadata;
  publishedAt?: string | null;
  body: string;
  draft: boolean;
}

export type UpdateInput = Partial<CreateInput>;

/**
 * 内容仓库：唯一的内容读写入口与内存索引。
 * 所有写操作串行执行（写锁），并通过原子写入落盘。
 */
export class ContentRepo {
  private items = new Map<Kind, Map<string, StoredItem>>();
  private siteConfig!: SiteConfig;
  private revision = 0;
  private allCache = new Map<Kind, StoredItem[]>();
  private publishedCache = new Map<Kind, { revision: number; nextScheduledAt: number; items: StoredItem[] }>();
  readonly errors: LoadError[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  private invalidateCache(): void {
    this.revision += 1;
    this.allCache.clear();
    this.publishedCache.clear();
  }

  constructor(
    private readonly contentDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  async load({ readOnly = false } = {}): Promise<void> {
    await assertNotSymlink(this.contentDir);
    if (!readOnly) await mkdir(this.contentDir, { recursive: true });
    const items = new Map<Kind, Map<string, StoredItem>>();
    const errors: LoadError[] = [];
    for (const kind of Object.keys(DIR) as Kind[]) {
      const map = new Map<string, StoredItem>();
      items.set(kind, map);
      const dir = await this.checkedContentFolder(kind);
      if (!readOnly) await mkdir(dir, { recursive: true });
      const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
        if (readOnly && error.code === 'ENOENT') return [];
        throw error;
      });
      for (const name of names.sort()) {
        if (!name.endsWith('.md')) continue;
        const file = path.join(dir, name);
        try {
          const item = await this.readItem(kind, file, name);
          if (map.has(item.id)) throw new Error(`重复 ID: ${item.id}`);
          map.set(item.id, item);
        } catch (err) {
          errors.push({ file: path.relative(this.contentDir, file), message: (err as Error).message });
        }
      }
    }
    const site = await this.readSite();
    this.siteConfig = site;
    this.items = items;
    this.invalidateCache();
    this.errors.splice(0, this.errors.length, ...errors);
  }

  private async checkedContentFolder(kind: Kind): Promise<string> {
    await assertNotSymlink(this.contentDir);
    const dir = path.join(this.contentDir, DIR[kind]);
    await assertNotSymlink(dir);
    return dir;
  }

  private async readSite(): Promise<SiteConfig> {
    await assertNotSymlink(this.contentDir);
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
    assertInside(await this.checkedContentFolder(kind), file);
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
    let cached = this.allCache.get(kind);
    if (!cached) {
      cached = [...(this.items.get(kind)?.values() ?? [])].filter((item) => !item.meta.trashedAt).sort(compareByPublish);
      this.allCache.set(kind, cached);
    }
    return [...cached];
  }

  /** 公开可见：非草稿、未入回收站且已到达发布时间（同修订版内复用排序与筛选结果，定时文章到点自动失效）。 */
  published(kind: Kind): StoredItem[] {
    const nowMs = this.now();
    const cached = this.publishedCache.get(kind);
    if (cached && cached.revision === this.revision && nowMs < cached.nextScheduledAt) {
      return [...cached.items];
    }
    const all = this.all(kind);
    const items: StoredItem[] = [];
    let nextScheduledAt = Number.POSITIVE_INFINITY;
    for (const item of all) {
      if (isPubliclyVisible(item, nowMs)) {
        items.push(item);
      } else if (!item.meta.draft && !item.meta.trashedAt && item.meta.publishedAt) {
        const ts = Date.parse(item.meta.publishedAt);
        if (!Number.isNaN(ts) && ts > nowMs && ts < nextScheduledAt) nextScheduledAt = ts;
      }
    }
    this.publishedCache.set(kind, { revision: this.revision, nextScheduledAt, items });
    return [...items];
  }

  get(kind: Kind, id: string): StoredItem | undefined {
    const item = this.items.get(kind)?.get(id);
    return item?.meta.trashedAt ? undefined : item;
  }

  trashed(kind: Kind): StoredItem[] {
    return [...(this.items.get(kind)?.values() ?? [])].filter((item) => item.meta.trashedAt)
      .sort((a, b) => Date.parse(b.meta.trashedAt!) - Date.parse(a.meta.trashedAt!));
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

  importedPost(digest: string): StoredItem | undefined {
    const posts = this.items.get('post')?.values() ?? [];
    for (const item of posts) if (item.meta.importDigest === digest) return item;
  }

  async create(kind: Kind, input: CreateInput, imported?: {
    aliases: string[];
    publishedAt?: string;
    comments?: ContentCommentMode;
    digest?: string;
  }): Promise<StoredItem> {
    return this.withLock(async () => {
      if (kind === 'post' && imported?.digest) {
        const existing = this.importedPost(imported.digest);
        if (existing) throw new DuplicateMarkdownImport(existing);
      }
      const t = this.now();
      const stamp = nowIso(t);
      const id = `${kind}_${ulid(t)}`;
      const raw: Record<string, unknown> = {
        id,
        createdAt: stamp,
        updatedAt: stamp,
        publishedAt: input.publishedAt !== undefined ? input.publishedAt : input.draft ? null : imported?.publishedAt ?? stamp,
        draft: input.draft,
        comments: input.comments,
        description: input.description ?? '',
        tags: input.tags ?? [],
      };
      if (kind !== 'moment') {
        raw.title = input.title ?? '';
        raw.slug = input.slug ?? '';
        raw.aliases = kind === 'post' ? imported?.aliases.filter((alias) => alias !== raw.slug) ?? [] : [];
        if (input.toc !== undefined) raw.toc = input.toc;
        if (input.cover) raw.cover = input.cover;
        if (input.banner !== undefined) raw.banner = input.banner;
        if (input.seo && hasSeo(input.seo)) raw.seo = input.seo;
      }
      if (kind === 'post') {
        raw.categories = input.categories ?? [];
        if (input.template && input.template !== 'default') raw.template = input.template;
        if (input.metadata?.length) raw.metadata = input.metadata;
        if (input.draft && imported?.publishedAt) raw.importedPublishedAt = imported.publishedAt;
        if (imported?.comments) raw.comments = imported.comments;
        if (imported?.digest) raw.importDigest = imported.digest;
        if (input.pinned !== undefined) raw.pinned = input.pinned;
        if (input.copyright !== undefined) raw.copyright = input.copyright;
      }
      return this.validateAndPersist(kind, raw, input.body, null);
    });
  }

  async update(kind: Kind, id: string, patch: UpdateInput, opts: { ifMatch?: string; mergeSeo?: boolean } = {}): Promise<StoredItem> {
    return this.withLock(async () => {
      const current = this.get(kind, id);
      this.checkVersion(current, opts.ifMatch);
      const t = this.now();
      const raw: Record<string, unknown> = { ...current.meta };
      for (const key of ['title', 'slug', 'description', 'tags', 'categories', 'cover', 'pinned', 'toc', 'banner', 'copyright', 'comments'] as const) {
        if (patch[key] !== undefined) raw[key] = patch[key];
      }
      if (patch.cover === '') delete raw.cover;
      if (patch.template !== undefined) {
        if (patch.template === 'default') delete raw.template;
        else raw.template = patch.template;
      }
      if (patch.metadata !== undefined) {
        if (patch.metadata.length) raw.metadata = patch.metadata;
        else delete raw.metadata;
      }
      if (patch.seo !== undefined) {
        const seo = patch.seo && (opts.mergeSeo ? { ...current.meta.seo, ...patch.seo } : patch.seo);
        if (seo && hasSeo(seo)) {
          raw.seo = seo;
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
      if (patch.publishedAt !== undefined) {
        raw.publishedAt = patch.publishedAt;
        delete raw.importedPublishedAt;
      }
      if (patch.draft !== undefined) {
        raw.draft = patch.draft;
        if (!patch.draft && !raw.publishedAt) {
          raw.publishedAt = current.meta.importedPublishedAt ?? nowIso(t);
          delete raw.importedPublishedAt;
        }
      }
      raw.updatedAt = nowIso(t);
      const body = patch.body ?? current.body;
      return this.validateAndPersist(kind, raw, body, id);
    });
  }

  async moveToTrash(kind: Kind, id: string, ifMatch: string): Promise<void> {
    await this.withLock(async () => {
      const item = this.get(kind, id);
      this.checkVersion(item, ifMatch);
      const stamp = nowIso(this.now());
      await this.validateAndPersist(kind, { ...item.meta, trashedAt: stamp, updatedAt: stamp }, item.body, id);
    });
  }

  async restore(kind: Kind, id: string, ifMatch: string): Promise<void> {
    await this.withLock(async () => {
      const item = this.items.get(kind)?.get(id);
      const trashed = item?.meta.trashedAt ? item : undefined;
      this.checkVersion(trashed, ifMatch);
      const { trashedAt: _, ...meta } = trashed.meta;
      await this.validateAndPersist(kind, { ...meta, updatedAt: nowIso(this.now()) }, trashed.body, id);
    });
  }

  async remove(kind: Kind, id: string, options: { ifMatch?: string; fromTrash?: boolean } = {}): Promise<void> {
    return this.withLock(async () => {
      const current = this.items.get(kind)?.get(id);
      const item = Boolean(current?.meta.trashedAt) === Boolean(options.fromTrash) ? current : undefined;
      this.checkVersion(item, options.ifMatch);
      assertInside(await this.checkedContentFolder(kind), item.file);
      await removeFile(item.file);
      this.items.get(kind)?.delete(id);
      this.invalidateCache();
    });
  }

  private checkVersion(item: StoredItem | undefined, ifMatch?: string): asserts item is StoredItem {
    if (!item) throw new RepoError('not_found', '内容不存在');
    if (ifMatch !== undefined && ifMatch !== item.etag) {
      throw new RepoError('precondition_failed', '内容已被修改，请刷新后重试');
    }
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
    if (!meta.trashedAt) {
      const existing = selfId ? this.get(kind, selfId) : undefined;
      if (kind === 'page' && meta.slug && meta.slug !== existing?.meta.slug && pagePathConflict(meta.slug, this.siteConfig.permalinks)) {
        throw new RepoError('validation_error', `页面别名与固定链接冲突：${meta.slug}`);
      }
      this.assertSlugFree(kind, meta.slug ?? '', meta.aliases ?? [], selfId);
    }

    const ordered: Record<string, unknown> = {};
    for (const key of FM_ORDER) {
      if (key in meta) ordered[key] = (meta as unknown as Record<string, unknown>)[key];
    }
    const text = serializeDocument(ordered, body);
    const dir = await this.checkedContentFolder(kind);
    const file = path.join(dir, `${meta.id}.md`);
    assertInside(dir, file);
    await mkdir(dir, { recursive: true });
    await atomicWrite(file, text);

    const item: StoredItem = { kind, id: meta.id, file, etag: etagOf(text), meta, body: body.replace(/\s+$/, '') };
    const map = this.items.get(kind) ?? new Map<string, StoredItem>();
    map.set(meta.id, item);
    this.items.set(kind, map);
    this.invalidateCache();
    return item;
  }

  /** 更新站点配置（站点数据文件 site.yml，原子写入）。 */
  async updateSite(patch: Partial<SiteConfig> | ((current: SiteConfig) => Partial<SiteConfig> | Promise<Partial<SiteConfig>>)): Promise<SiteConfig> {
    return this.withLock(async () => {
      const changes = typeof patch === 'function' ? await patch(this.siteConfig) : patch;
      const merged = siteSchema.parse({ ...this.siteConfig, ...changes });
      if (changes.permalinks) {
        const conflict = this.all('page').find(({ meta }) =>
          meta.slug && pagePathConflict(meta.slug, merged.permalinks) && !pagePathConflict(meta.slug, this.siteConfig.permalinks));
        if (conflict) throw new RepoError('validation_error', `固定链接前缀或后缀与页面别名冲突：${conflict.meta.slug}`);
      }
      await assertNotSymlink(this.contentDir);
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
