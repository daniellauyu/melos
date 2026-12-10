import type { APIRoute } from 'astro';
import { BRAND_KINDS, BRAND_LIMITS } from '../../schema/branding';
import { boundedForm, MediaUploadError } from '../../services/media-upload';
import { getRuntime } from '../../services/runtime';
import { saveBrandImage } from '../../store/branding';
import { BrandImageError } from '../../utils/brand-image';
import { safeEqual } from '../../utils/security';

export const POST: APIRoute = async ({ request, locals, url, redirect }) => {
  const kind = BRAND_KINDS.find((value) => value === url.searchParams.get('kind'));
  if (!locals.admin || !kind) return new Response(null, { status: 404 });
  try {
    const form = await boundedForm(request, BRAND_LIMITS[kind].uploadBytes + 8192);
    const csrf = form.get('csrf');
    if (typeof csrf !== 'string' || !safeEqual(csrf, locals.admin.csrf)) return new Response('CSRF 校验失败。', { status: 403 });
    const image = form.get('image');
    if (!(image instanceof File) || !image.size) throw new BrandImageError('请选择要上传的图片。');
    const rt = await getRuntime();
    await saveBrandImage(rt.repo, rt.paths.contentDir, kind, Buffer.from(await image.arrayBuffer()));
    return redirect(`/admin/settings?tab=general&brandingNotice=${encodeURIComponent(`${BRAND_LIMITS[kind].label} 已更新。`)}#site-branding`, 303);
  } catch (error) {
    const message = error instanceof BrandImageError || error instanceof MediaUploadError ? error.message : '无法保存品牌图片，请稍后重试。';
    return redirect(`/admin/settings?tab=general&brandingError=${encodeURIComponent(message.slice(0, 180))}#site-branding`, 303);
  }
};
