import { z } from 'zod';

export const cliScopeSchema = z.enum(['read', 'publish', 'manage']);
export type CliScope = z.infer<typeof cliScopeSchema>;
export const cliScopeLabels: Record<CliScope, string> = {
  read: '只读内容、站点与统计',
  publish: '读取与发布文章、动态、页面，以及上传图片',
  manage: '发布内容、管理站点和主题、审核评论及友链、删除内容',
};

export const loopbackCallbackSchema = z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/u)
  .refine((value) => Number(value.match(/:(\d+)\/callback$/u)?.[1]) <= 65535);
export const cliBrowserKeySchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/u);
