import { z } from 'zod';

export const friendPlacement = z.enum(['page', 'home']);
export const friendStatus = z.enum(['pending', 'approved', 'rejected', 'abnormal', 'expired']);
const webUrl = z.url({ protocol: /^https?$/u });
export const friendUrl = webUrl.max(2048).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.port && /[a-z]/iu.test(url.hostname)
    && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/iu.test(url.hostname);
}, '请输入使用标准端口的公开网站地址');

export function friendHost(value: string): string {
  return URL.canParse(value) ? new URL(value).hostname.toLowerCase().replace(/^www\./u, '') : '';
}

export const friendLinkSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/u).optional(),
  title: z.string().trim().min(1).max(80),
  url: webUrl,
  description: z.string().trim().max(240).default(''),
  avatar: z.union([z.literal(''), webUrl]).default(''),
  group: z.string().trim().min(1).max(40).optional(),
  placement: friendPlacement.default('page'),
  status: friendStatus.default('approved'),
  backlink: friendUrl.optional(),
  submittedAt: z.iso.datetime().optional(),
  checkedAt: z.iso.datetime().optional(),
  checkedUrl: webUrl.optional(),
  availability: z.object({
    checkedAt: z.iso.datetime(),
    checkedUrl: webUrl,
    state: z.enum(['reachable', 'unreachable', 'unconfirmed']),
    note: z.string().max(160),
  }).optional(),
  abnormalSince: z.iso.datetime().optional(),
  fault: z.enum(['unreachable', 'backlink']).optional(),
  note: z.string().max(160).optional(),
});

export function validBacklink({ url, backlink, placement }: { url: string; backlink: string; placement: 'page' | 'home' }) {
  if (friendHost(url) !== friendHost(backlink)) return false;
  const target = new URL(backlink);
  return !target.hash && (placement !== 'home' || (target.pathname === '/' && !target.search));
}

const applicationPage = friendUrl.refine((value) => {
  const url = new URL(value);
  return !url.search && !url.hash;
}, '请填写不带查询参数或锚点的网页地址');

const friendApplicationFields = z.strictObject({
  title: friendLinkSchema.shape.title,
  url: applicationPage,
  description: z.string().trim().min(1).max(240),
  avatar: friendUrl,
  placement: friendPlacement,
  backlink: applicationPage,
});
export const friendHomepagePattern = /^https?:\/\/[^/?#\\]+\/?$/iu;

function requireApplicationBacklink(data: Pick<z.infer<typeof friendApplicationFields>, 'url' | 'placement' | 'backlink'>, ctx: z.RefinementCtx) {
  if (data.placement === 'home') {
    if (!friendHomepagePattern.test(data.url)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: '申请首页友链时，博客地址须为域名首页，例如 https://example.com' });
    } else if (!friendHomepagePattern.test(data.backlink) || new URL(data.url).href !== new URL(data.backlink).href) {
      ctx.addIssue({ code: 'custom', path: ['backlink'], message: '首页友链的互链页面须与博客地址一致' });
    }
  } else if (!validBacklink(data)) {
    ctx.addIssue({ code: 'custom', path: ['backlink'], message: '互链页面必须属于博客域名' });
  }
}

export const friendApplicationSchema = friendApplicationFields.superRefine(requireApplicationBacklink)
  .transform((data) => data.placement === 'home' ? { ...data, backlink: data.url } : data);
export const friendApplicationCheckSchema = friendApplicationFields.pick({ url: true, placement: true, backlink: true })
  .superRefine(requireApplicationBacklink)
  .transform((data) => data.placement === 'home' ? { ...data, backlink: data.url } : data);

export type FriendLink = z.infer<typeof friendLinkSchema>;

export const friendLinkEditSchema = friendLinkSchema.pick({
  title: true, description: true, avatar: true, group: true, placement: true, backlink: true,
}).extend({ url: friendUrl }).refine((value) => !value.backlink || validBacklink({ ...value, backlink: value.backlink }),
  '互链页面必须属于网站域名。首页友链的互链页面须为网站首页。');
