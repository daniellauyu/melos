import type { APIRoute } from 'astro';
import { readJson } from '../../services/api';
import { resolvePublicRoute, sectionPath } from '../../services/permalinks';
import { idPattern, siteForTheme, type ModuleId } from '../../schema';
import { trackEventSchema } from '../../schema/analytics';
import { clientIp, getRuntime } from '../../services/runtime';
import { isPubliclyVisible } from '../../store/repo';
import { requestOrigin } from '../../utils/security';

const KNOWN_STATIC_PATHS: Record<string, ModuleId | null> = {
  '/': null,
  '/posts': 'posts',
  '/moments': 'moments',
  '/browse/archives': 'archives',
  '/browse/categories': 'taxonomy',
  '/browse/tags': 'taxonomy',
  '/search': 'search',
  '/browse/search': 'search',
  '/browse/links': 'links',
  '/browse/photos': 'photos',
  '/comments/guestbook': 'comments',
};

function isKnownTrackPath(normalized: string, rt: Awaited<ReturnType<typeof getRuntime>>): boolean {
  if (Object.hasOwn(KNOWN_STATIC_PATHS, normalized)) {
    const mod = KNOWN_STATIC_PATHS[normalized];
    return mod == null || Boolean(rt.repo.site().modules[mod]);
  }
  const route = resolvePublicRoute(rt.repo, normalized);
  if (route) return Boolean(rt.repo.site().modules[route.module]);
  if (normalized.startsWith('/moments/')) {
    const id = normalized.slice('/moments/'.length);
    if (!idPattern('moment').test(id)) return false;
    const item = rt.repo.get('moment', id);
    return Boolean(rt.repo.site().modules.moments && item && isPubliclyVisible(item));
  }
  return false;
}

export const POST: APIRoute = async ({ request, url, clientAddress, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.analytics) return new Response(null, { status: 404 });
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  const origin = request.headers.get('origin')?.trim();
  const expectedOrigin = requestOrigin(request, url, rt.trustProxy);
  if (
    (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') ||
    (origin && origin !== expectedOrigin)
  ) {
    return Response.json({ error: '禁止跨站上报' }, { status: 403 });
  }
  if (request.headers.get('dnt') === '1') return new Response(null, { status: 204 });
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  if (!rt.trackLimiter.take(ip)) return new Response(null, { status: 429 });

  const body = await readJson(request, 1024);
  if (!body.ok) return new Response(null, { status: 400 });
  const parsed = trackEventSchema.safeParse(body.value);
  if (!parsed.success) return new Response(null, { status: 400 });

  if (parsed.data.name === 'search' && !site.modules.search) return new Response(null, { status: 404 });

  const normalizedPath = parsed.data.path.replace(/\/$/u, '') || '/';
  if (!isKnownTrackPath(normalizedPath, rt)) {
    return new Response(null, { status: 204 });
  }
  const route = resolvePublicRoute(rt.repo, normalizedPath);
  const event = parsed.data.name;
  if ((event.startsWith('article_') && route?.item?.kind !== 'post') ||
    (event.startsWith('moment_') && !/^\/moments\/moment_/u.test(normalizedPath)) ||
    (event.startsWith('announcement_') && !siteForTheme(site).notice)) return new Response(null, { status: 204 });
  const path = route?.term && route.section ? sectionPath(site, route.section) : route?.path ?? normalizedPath;
  await rt.operations.trackEvent({ ...parsed.data, path }, site.timezone, {
    referer: parsed.data.referrer ?? request.headers.get('referer') ?? '',
    siteHost: new URL(site.url).hostname,
    userAgent: request.headers.get('user-agent') ?? '',
  });
  return new Response(null, { status: 204 });
};
