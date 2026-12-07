import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';
import { MediaUploadError, uploadImage } from '../../services/media-upload';

export const POST: APIRoute = async ({ request, locals }) => {
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!locals.admin || request.headers.get('x-melos-csrf') !== locals.admin.csrf) return json({ error: 'CSRF 校验失败。' }, 403);
  try { return json({ url: await uploadImage(request, await getRuntime()) }, 201); }
  catch (error) {
    return error instanceof MediaUploadError ? json({ error: error.message }, error.status) : json({ error: '无法连接图床。' }, 502);
  }
};
