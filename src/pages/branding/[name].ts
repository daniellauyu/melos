import type { APIRoute } from 'astro';
import { BRAND_TYPES, brandFile, brandReference } from '../../schema/branding';
import { getRuntime } from '../../services/runtime';
import { loadPreparedBrandImage } from '../../store/branding';

export const GET: APIRoute = async ({ params, request, locals }) => {
  locals.skipAnalytics = true;
  const asset = brandFile(params.name ?? '');
  if (!asset) return new Response(null, { status: 404 });
  const rt = await getRuntime();
  if (brandReference(rt.repo.site(), asset.kind) !== `/branding/${asset.name}`) return new Response(null, { status: 404 });
  try {
    const image = await loadPreparedBrandImage(rt.paths.contentDir, asset.name);
    if (!image || image.extension !== asset.extension) return new Response(null, { status: 404 });
    const headers = {
      'Content-Type': BRAND_TYPES[asset.extension],
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: image.etag,
    };
    if (request.headers.get('if-none-match') === image.etag) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(new Uint8Array(image.bytes), { headers });
  } catch {
    return new Response(null, { status: 404 });
  }
};
