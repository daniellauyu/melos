import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { commentBodySchema, commentIdSchema, commentMetaSchema, commentTargetSchema, type CommentStatus } from '../schema/comments';
import { assertInside, assertNotSymlink, atomicWrite } from './fs';
import { parseDocument, serializeDocument } from './frontmatter';
import { etagOf } from './repo';
import { ulid } from '../utils/ulid';
import { commentOwnerProof, ownsComment } from '../utils/comment-ownership';
import type { z } from 'zod';

type CommentMeta = z.infer<typeof commentMetaSchema>;
export interface CommentEntry extends CommentMeta {
  body: string;
  etag: string;
}

export class CommentError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

type Bucket = { entries: Map<string, CommentEntry>; skipped: number };

export class CommentStore {
  private readonly root: string;
  private readonly buckets = new Map<string, Promise<Bucket>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly contentDir: string, private readonly now = Date.now) {
    this.root = path.join(contentDir, 'comments');
  }

  private async folder(target?: string): Promise<string> {
    await assertNotSymlink(this.contentDir);
    await assertNotSymlink(this.root);
    if (target === undefined) return this.root;
    if (!commentTargetSchema.safeParse(target).success) throw new CommentError(404, '评论目标不存在。');
    const dir = path.join(this.root, target);
    assertInside(this.root, dir);
    await assertNotSymlink(dir);
    return dir;
  }

  private async load(target: string): Promise<Bucket> {
    const dir = await this.folder(target);
    const entries = new Map<string, CommentEntry>();
    let skipped = 0;
    for (const candidate of await readDirectory(dir)) {
      if (!candidate.name.endsWith('.md')) continue;
      const id = candidate.name.slice(0, -3);
      if (!candidate.isFile() || !commentIdSchema.safeParse(id).success) { skipped++; continue; }
      try {
        const file = path.join(dir, candidate.name);
        await assertNotSymlink(file);
        const text = await readFile(file, 'utf8');
        const { meta, body } = parseDocument(text);
        const parsed = commentMetaSchema.parse(meta);
        if (parsed.id !== id || parsed.target !== target) { skipped++; continue; }
        entries.set(id, { ...parsed, body: commentBodySchema.parse(body), etag: etagOf(text) });
      } catch {
        skipped++;
      }
    }
    return { entries, skipped };
  }

  private bucket(target: string): Promise<Bucket> {
    const cached = this.buckets.get(target);
    if (cached) return cached;
    const loaded = this.load(target).catch((error: unknown) => {
      this.buckets.delete(target);
      throw error;
    });
    this.buckets.set(target, loaded);
    return loaded;
  }

  async list(target: string): Promise<CommentEntry[]> {
    return [...(await this.bucket(target)).entries.values()];
  }

  async collect(): Promise<{ entries: CommentEntry[]; skipped: number }> {
    const root = await this.folder();
    const entries: CommentEntry[] = [];
    let skipped = 0;
    for (const dir of await readDirectory(root)) {
      if (!commentTargetSchema.safeParse(dir.name).success) continue;
      if (!dir.isDirectory()) { skipped++; continue; }
      try {
        const bucket = await this.bucket(dir.name);
        entries.push(...bucket.entries.values());
        skipped += bucket.skipped;
      } catch {
        skipped++;
      }
    }
    return { entries, skipped };
  }

  create(input: {
    target: string;
    role: CommentMeta['role'];
    author: string;
    authorUrl?: string;
    visitorKey?: string;
    ownerToken?: string;
    emailHash?: string;
    os?: string;
    browser?: string;
    device?: CommentMeta['device'];
    region?: string;
    countryCode?: string;
    status: CommentStatus;
    body: string;
    parent?: string;
    parentVersion?: string;
    approveParent?: boolean;
  }): Promise<CommentEntry> {
    return this.write(async () => {
      const bucket = await this.bucket(input.target);
      if (bucket.entries.size >= 2000) throw new CommentError(429, '此处已达评论存储上限。');
      let rootParent = input.parent;
      let replyToId: string | undefined;
      let replyToAuthor: string | undefined;
      const approvals: CommentEntry[] = [];
      if (input.approveParent && (input.role !== 'owner' || input.status !== 'approved' || !input.parent || !input.parentVersion)) {
        throw new CommentError(422, '请刷新后再回复并公开评论。');
      }
      if (input.parent) {
        const directParent = bucket.entries.get(input.parent);
        if (!directParent || directParent.status === 'removed' || directParent.status === 'spam') {
          throw new CommentError(404, '要回复的评论已不可用。');
        }
        // 访客仅可回复已审核通过的评论；博主可在后台或前台回复待审/已审评论
        if (input.role !== 'owner' && directParent.status !== 'approved') {
          throw new CommentError(404, '要回复的评论已不可用。');
        }
        if (input.parentVersion !== undefined && input.parentVersion !== directParent.etag) {
          throw new CommentError(412, '原评论已变化，请刷新后回复。');
        }
        if (input.approveParent && directParent.status === 'pending') approvals.push(directParent);
        // 楼中楼统一归并到顶层主评论下，同时保留实际被回复人与评论 ID（@xxx）
        if (directParent.parent) {
          const root = bucket.entries.get(directParent.parent);
          if (!root || (root.status === 'removed' && root.authorDeletion !== 'public') || root.status === 'spam') {
            throw new CommentError(404, '原主题评论已不可用。');
          }
          rootParent = root.id;
          if (input.approveParent && root.status === 'pending') approvals.push(root);
        } else {
          rootParent = directParent.id;
        }
        replyToId = directParent.id;
        replyToAuthor = directParent.author;
      }
      const now = this.now();
      const timestamp = new Date(now).toISOString();
      const id = `comment_${ulid(now)}`;
      const meta = commentMetaSchema.parse({
        id,
        target: input.target,
        parent: rootParent,
        replyToId,
        replyToAuthor,
        role: input.role,
        author: input.author,
        authorUrl: input.authorUrl || undefined,
        visitorKey: input.visitorKey || undefined,
        ownerProof: input.ownerToken ? commentOwnerProof(input.ownerToken, id) : undefined,
        emailHash: input.emailHash || undefined,
        os: input.os || undefined,
        browser: input.browser || undefined,
        device: input.device,
        region: input.region || undefined,
        countryCode: input.countryCode || undefined,
        status: input.status,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      if (!approvals.length) return this.persist(bucket, meta, input.body);

      const staged: Bucket = { ...bucket, entries: new Map(bucket.entries) };
      const reply = await this.persist(staged, meta, input.body);
      const applied: CommentEntry[] = [];
      try {
        for (const entry of approvals) {
          const approved = commentMetaSchema.parse({ ...entry, status: 'approved', updatedAt: timestamp });
          await this.persist(staged, approved, entry.body);
          applied.push(entry);
        }
      } catch (error) {
        const dir = await this.folder(input.target);
        const recovery = await Promise.allSettled([
          unlink(path.join(dir, `${reply.id}.md`)),
          ...applied.map(entry => this.persist(staged, commentMetaSchema.parse(entry), entry.body)),
        ]);
        if (recovery.some(result => result.status === 'rejected')) this.buckets.delete(input.target);
        throw error;
      }
      bucket.entries = staged.entries;
      return reply;
    });
  }

  moderate(target: string, id: string, etag: string, status: CommentStatus): Promise<CommentEntry> {
    return this.update(target, id, etag, { status });
  }

  update(
    target: string,
    id: string,
    etag: string,
    patch: { status?: CommentStatus; authorUrl?: string },
  ): Promise<CommentEntry> {
    return this.write(async () => {
      const bucket = await this.bucket(target);
      const entry = bucket.entries.get(id);
      if (!entry) throw new CommentError(404, '评论不存在。');
      if (entry.etag !== etag) throw new CommentError(412, '评论已被修改，请刷新后重试。');
      if (entry.authorDeletion) throw new CommentError(404, '作者已删除这条评论。');
      const nextStatus = patch.status ?? entry.status;
      const nextAuthorUrl = patch.authorUrl === undefined ? entry.authorUrl : (patch.authorUrl.trim() || undefined);
      if (nextStatus === entry.status && nextAuthorUrl === entry.authorUrl) return entry;
      const meta = commentMetaSchema.parse({
        ...entry,
        status: nextStatus,
        authorUrl: nextAuthorUrl,
        updatedAt: new Date(this.now()).toISOString(),
      });
      return this.persist(bucket, meta, entry.body);
    });
  }

  removeByAuthor(target: string, id: string, token: string | undefined, isOwner: boolean): Promise<void> {
    return this.write(async () => {
      const bucket = await this.bucket(target);
      const entry = bucket.entries.get(id);
      if (!entry || !ownsComment(entry, token, isOwner)) throw new CommentError(404, '无法删除这条评论。');
      if (entry.authorDeletion) return;
      if (entry.status !== 'pending' && entry.status !== 'approved') {
        throw new CommentError(404, '无法删除这条评论。');
      }
      const meta = commentMetaSchema.parse({
        id, target, parent: entry.parent, role: entry.role, ownerProof: entry.ownerProof,
        author: '已删除', status: 'removed', authorDeletion: entry.status === 'approved' ? 'public' : 'private',
        createdAt: entry.createdAt, updatedAt: new Date(this.now()).toISOString(),
      });
      await this.persist(bucket, meta, '该评论已删除');
    });
  }

  private write<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async persist(bucket: Bucket, meta: CommentMeta, value: string): Promise<CommentEntry> {
    const body = commentBodySchema.parse(value);
    const dir = await this.folder(meta.target);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${meta.id}.md`);
    assertInside(dir, file);
    const text = serializeDocument(meta, body);
    await atomicWrite(file, text);
    const entry = { ...meta, body, etag: etagOf(text) };
    bucket.entries.set(meta.id, entry);
    return entry;
  }
}

async function readDirectory(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
