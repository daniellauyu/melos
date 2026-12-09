import type { APIRoute } from 'astro';
import { authenticate } from '../../../services/api';
import { getRuntime } from '../../../services/runtime';

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'posts-read');
  if (!auth.ok) return auth.response;
  const token = request.headers.get('authorization')!.split(/\s+/u)[1]!;
  const device = rt.state.cliCredential(token);
  return Response.json({
    username: rt.state.username(),
    scope: device ? device.scope ?? 'posts' : 'api-token',
    ...(device && { expiresAt: device.expiresAt, source: device.source ?? 'device' }),
  }, { headers: { 'Cache-Control': 'no-store' } });
};
