import type { APIRoute } from 'astro';
import { getRuntime } from '../../../services/runtime';

export const GET: APIRoute = async ({ url }) => {
  const rt = await getRuntime();
  const headers = { 'Cache-Control': 'no-store' };
  if (!rt.repo.site().modules.links) return new Response(null, { status: 404, headers });
  const mode = url.searchParams.get('mode') === 'availability' ? 'availability' : 'backlink';
  return Response.json(rt.friendLinks.checkProgress(mode) ?? null, { headers });
};
