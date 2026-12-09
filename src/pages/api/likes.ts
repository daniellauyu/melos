import type { APIRoute } from 'astro';
import { idPattern } from '../../schema';
import { clientIp, getRuntime } from '../../services/runtime';
import { isPubliclyVisible } from '../../store/repo';
import { requestOrigin } from '../../utils/security';

export const POST: APIRoute = async ({ request, url, clientAddress, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.posts || !site.modules.analytics) {
    return Response.json({ error: '点赞功能未启用' }, { status: 404 });
  }
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  const origin = request.headers.get('origin')?.trim();
  const expectedOrigin = requestOrigin(request, url, rt.trustProxy);
  if (
    (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') ||
    (origin && origin !== expectedOrigin)
  ) {
    return Response.json({ error: '禁止跨站点赞请求' }, { status: 403 });
  }
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  if (!rt.likeLimiter.take(ip)) {
    return Response.json({ error: '操作过于频繁，请稍后再试' }, { status: 429 });
  }
  const raw = await request.text().catch(() => '');
  if (!raw || raw.length > 1024) {
    return Response.json({ error: '请求格式无效' }, { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: '请求格式无效' }, { status: 400 });
  }
  const id = typeof (body as { id?: unknown })?.id === 'string' ? (body as { id: string }).id.trim() : '';
  if (!idPattern('post').test(id)) {
    return Response.json({ error: '无效的文章标识' }, { status: 400 });
  }
  const post = rt.repo.get('post', id);
  if (!post || !isPubliclyVisible(post)) {
    return Response.json({ error: '文章不存在' }, { status: 404 });
  }
  const { count, added } = await rt.operations.likeOnce(id, ip);
  return Response.json({ id, count, added });
};
