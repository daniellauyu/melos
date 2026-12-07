import type { APIRoute } from 'astro';
import { themeAssetName } from '../../../../schema/theme-package';
import { getRuntime } from '../../../../services/runtime';
import { themeAsset } from '../../../../store/theme-packages';

export const GET: APIRoute = async ({ params }) => {
  const file = themeAssetName.safeParse(params.file);
  if (file.success) {
    try {
      const pack = await (await getRuntime()).themePackages.version(params.id ?? '', params.version ?? '');
      const asset = pack && themeAsset(pack, file.data);
      if (asset) return new Response(new Uint8Array(asset.bytes), {
        headers: { 'Content-Type': asset.type, 'Cache-Control': 'no-cache' },
      });
    } catch { /* Invalid or missing assets leave the default theme intact. */ }
  }
  return new Response('Not Found', { status: 404 });
};
