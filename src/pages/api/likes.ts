import type { APIRoute } from 'astro';
import { idPattern } from '../../schema';
import { clientIp, getRuntime } from '../../services/runtime';
import { isPubliclyVisible } from '../../store/repo';
import { isHttpsRequest, randomToken, requestOrigin } from '../../utils/security';
import { MOMENT_LIKE_COOKIE, momentLikeCookieOptions, momentLikeToken } from '../../utils/moment-like';

export const POST: APIRoute = async ({ request, url, clientAddress, locals, cookies }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = rt.repo.site();
  if ((!site.modules.posts && !site.modules.moments) || !site.modules.analytics) {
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
  const kind = idPattern('post').test(id) ? 'post' : idPattern('moment').test(id) ? 'moment' : undefined;
  if (!kind) return Response.json({ error: '无效的内容标识' }, { status: 400 });
  if (!site.modules[kind === 'post' ? 'posts' : 'moments']) {
    return Response.json({ error: '点赞功能未启用' }, { status: 404 });
  }
  const item = rt.repo.get(kind, id);
  if (!item || !isPubliclyVisible(item)) {
    return Response.json({ error: kind === 'post' ? '文章不存在' : '动态不存在' }, { status: 404 });
  }
  if (kind === 'moment') {
    const requested = (body as { liked?: unknown })?.liked;
    if (requested !== undefined && typeof requested !== 'boolean') {
      return Response.json({ error: '点赞状态无效' }, { status: 400 });
    }
    const current = momentLikeToken(cookies.get(MOMENT_LIKE_COOKIE)?.value);
    const token = current ?? randomToken();
    const state = await rt.operations.setMomentLike(id, token, requested ?? true);
    if (!current) cookies.set(MOMENT_LIKE_COOKIE, token, momentLikeCookieOptions(isHttpsRequest(request, url, rt.trustProxy)));
    return Response.json({ id, ...state }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const { count, added } = await rt.operations.likeOnce(id, ip);
  return Response.json({ id, count, added });
};
