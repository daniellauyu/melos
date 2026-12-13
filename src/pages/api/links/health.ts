import type { APIRoute } from 'astro';
import { getRuntime } from '../../../services/runtime';

export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const site = rt.repo.site();
  const headers = { 'Cache-Control': 'no-store' };
  if (!site.modules.links) return new Response(null, { status: 404, headers });
  return Response.json({ running: rt.friendLinks.checkProgress()?.running ?? false }, { headers });
};
