import { z } from 'zod';

export const announcementChange = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), text: z.string().trim().min(1).max(5000) }),
  z.strictObject({ action: z.enum(['publish', 'withdraw', 'delete']) }),
]);
