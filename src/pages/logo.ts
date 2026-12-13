import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';

export const GET: APIRoute = async ({ url, locals }) => {
  locals.skipAnalytics = true;
  const { repo } = await getRuntime();
  const site = repo.site();
  const siteOrigin = new URL(site.url).origin;
  for (const value of [site.siteLogo, site.logo, site.logoDark]) {
    if (!value) continue;
    const destination = new URL(value, url);
    const loops = destination.pathname.replace(/\/$/u, '') === '/logo'
      && (destination.origin === url.origin || destination.origin === siteOrigin);
    if (!loops) {
      return new Response(null, {
        status: 302,
        headers: { Location: value, 'Cache-Control': 'no-store' },
      });
    }
  }
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
};
