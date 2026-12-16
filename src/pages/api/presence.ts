import type { APIRoute } from 'astro';
import { classifyReferrer } from '../../schema/analytics';
import { readJson } from '../../services/api';
import { shouldTrackPresence } from '../../services/presence';
import { clientIp, getRuntime } from '../../services/runtime';
import { parseCommentClient } from '../../utils/comment-env';
import { requestOrigin } from '../../utils/security';

export const POST: APIRoute = async ({ request, url, clientAddress, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.analytics) return new Response(null, { status: 404 });
  const expectedOrigin = requestOrigin(request, url, rt.trustProxy);
  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  const origin = request.headers.get('origin')?.trim();
  if ((fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') || (origin && origin !== expectedOrigin)) {
    return Response.json({ error: '禁止跨站请求' }, { status: 403 });
  }
  const countResponse = (online = rt.presence.count()) =>
    Response.json({ online }, { headers: { 'Cache-Control': 'no-store' } });
  const userAgent = request.headers.get('user-agent') ?? '';
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  if (!shouldTrackPresence({
    userAgent,
    origin,
    expectedOrigin,
    dnt: request.headers.get('dnt'),
    ip,
    blockIps: site.trafficPolicy.blockIps,
  })) {
    return countResponse();
  }
  if (!rt.presenceLimiter.take(ip)) return countResponse();

  const body = await readJson(request, 1024);
  if (!body.ok) return body.response;
  const input = body.value as { referrer?: unknown } | null;
  const referrer = typeof input?.referrer === 'string' ? input.referrer : '';
  if (!rt.repo.site().modules.analytics) return new Response(null, { status: 404 });
  const source = classifyReferrer(referrer, new URL(expectedOrigin).hostname);
  return countResponse(rt.presence.touch(ip, { ...parseCommentClient(userAgent), source }));
};
