import { z } from 'zod';
import { brandFile } from './branding';
import { commentIdSchema, commentTargetSchema } from './comments';
import { idPattern } from './index';

export const SYNC_MAX_BYTES = 50 * 1024 * 1024;
export const SYNC_MAX_FILES = 15_000;

export const syncFileEntrySchema = z.strictObject({
  path: z.string().min(1).max(160),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  text: z.string(),
  encoding: z.literal('base64').optional(),
});

export type SyncFileEntry = z.infer<typeof syncFileEntrySchema>;

export const syncSnapshotSchema = z.strictObject({
  format: z.literal(1),
  createdAt: z.iso.datetime(),
  site: z.strictObject({
    title: z.string().max(200),
    url: z.string().max(300),
  }),
  content: z.array(syncFileEntrySchema).max(SYNC_MAX_FILES),
  state: z.array(syncFileEntrySchema).max(SYNC_MAX_FILES),
});

export type SyncSnapshot = z.infer<typeof syncSnapshotSchema>;

const CONTENT_DIR_KINDS = { posts: 'post', moments: 'moment', pages: 'page' } as const;

const ANALYTICS_FILES = new Set([
  'analytics/totals.json',
  'analytics/views.json',
  'analytics/post-views.json',
  'analytics/events.json',
  'analytics/likes.json',
  'analytics/moment-likes.json',
  'analytics/history-imports.json',
]);

/** 校验 content/ 相对路径是否属于允许同步的白名单。 */
export function canSyncContentFile(filename: string): boolean {
  if (filename === 'site.yml') return true;
  const [folder, first, second, ...rest] = filename.split('/');
  if (!first || rest.length) return false;
  if (folder === 'branding') return second === undefined && Boolean(brandFile(first));
  if (folder === 'comments') {
    return commentTargetSchema.safeParse(first).success
      && second !== undefined
      && second.endsWith('.md')
      && commentIdSchema.safeParse(second.slice(0, -3)).success;
  }
  if (second !== undefined || !first.endsWith('.md') || !Object.hasOwn(CONTENT_DIR_KINDS, folder ?? '')) return false;
  return idPattern(CONTENT_DIR_KINDS[folder as keyof typeof CONTENT_DIR_KINDS]).test(first.slice(0, -3));
}

/**
 * 校验 state/ 相对路径是否属于非敏感运行态数据白名单。
 * 严格排除 state.json、secrets.json、idempotency.json、journal.json、comment-meta/ 等敏感或凭证文件。
 */
export function canSyncStateFile(filename: string): boolean {
  if (filename === 'friend-visits.json') return true;
  if (ANALYTICS_FILES.has(filename)) return true;
  const [folder, name, ...rest] = filename.split('/');
  if (!name || rest.length) return false;
  if (folder === 'comment-likes') {
    return name.endsWith('.json') && commentTargetSchema.safeParse(name.slice(0, -5)).success;
  }
  if (folder === 'access-logs') {
    return /^\d{4}-\d{2}-\d{2}\.json$/u.test(name);
  }
  return false;
}
