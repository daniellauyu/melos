import type { APIRoute } from 'astro';
import { clientIp, getRuntime } from '../../services/runtime';
import { isCrossOriginFormPost } from '../../utils/security';

export const POST: APIRoute = async ({ request, url, clientAddress, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  if (!rt.repo.site().modules.analytics) return new Response(null, { status: 404 });
  if (isCrossOriginFormPost(request, url, rt.trustProxy)) {
    return Response.json({ error: '禁止跨站请求' }, { status: 403 });
  }
  if (request.headers.get('dnt') === '1') return Response.json({ online: rt.presence.count() });
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  if (!rt.presenceLimiter.take(ip)) {
    return Response.json({ online: rt.presence.count() }, { status: 200 });
  }
  const online = rt.presence.touch(ip, request.headers.get('user-agent') ?? '');
  return Response.json({ online });
};
