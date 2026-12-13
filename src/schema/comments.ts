import { z } from 'zod';

export const GUESTBOOK_ID = 'guestbook';
export const guestbookHref = '/comments/guestbook';
export const commentTargetSchema = z.string().regex(/^(guestbook|(post|page|moment)_[0-9A-HJKMNP-TV-Z]{26})$/u);
export const commentIdSchema = z.string().regex(/^comment_[0-9A-HJKMNP-TV-Z]{26}$/u);
export const commentStatusSchema = z.enum(['pending', 'approved', 'spam', 'removed']);
export type CommentStatus = z.infer<typeof commentStatusSchema>;

export const commentAuthorSchema = z.string().trim().min(1, '请输入昵称。').max(60, '昵称最多 60 字。')
  .refine((name) => !/[\u0000-\u001f\u007f]/u.test(name), '昵称不能包含控制字符。');
export const commentBodySchema = z.string().trim().min(1, '请输入评论内容。').max(2000, '评论最多 2000 字。');
export const commentAuthorUrlSchema = z.union([
  z.literal(''),
  z.url({ protocol: /^https?$/u, message: '网址须以 http:// 或 https:// 开头。' }).max(240),
]).optional();

export const commentMetaSchema = z.object({
  id: commentIdSchema,
  target: commentTargetSchema,
  parent: commentIdSchema.optional(),
  replyToId: commentIdSchema.optional(),
  replyToAuthor: commentAuthorSchema.optional(),
  role: z.enum(['visitor', 'owner']),
  author: commentAuthorSchema,
  authorUrl: commentAuthorUrlSchema,
  legacyImages: z.array(z.url({ protocol: /^https$/u })).max(10).optional(),
  visitorKey: z.string().regex(/^[a-f0-9]{16}$/u).optional(),
  ownerProof: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  authorDeletion: z.enum(['private', 'public']).optional(),
  emailHash: z.string().regex(/^[a-f0-9]{32}$/u).optional(),
  os: z.string().trim().max(40).optional(),
  browser: z.string().trim().max(40).optional(),
  device: z.enum(['desktop', 'mobile', 'tablet']).optional(),
  region: z.string().trim().max(60).optional(),
  countryCode: z.string().trim().max(8).optional(),
  status: commentStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
