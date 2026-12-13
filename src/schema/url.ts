import { z } from 'zod';

export const httpUrlSchema = z.url({ protocol: /^https?$/, message: '仅允许 http/https 地址' });
export const optionalUrlSchema = z.union([z.literal(''), httpUrlSchema]).default('');
