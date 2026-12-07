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
export const commentMetaSchema = z.object({
  id: commentIdSchema,
  target: commentTargetSchema,
  parent: commentIdSchema.optional(),
  role: z.enum(['visitor', 'owner']),
  author: commentAuthorSchema,
  status: commentStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
