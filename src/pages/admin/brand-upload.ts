import type { APIRoute } from 'astro';
import { ALL_BRAND_KINDS, BRAND_LIMITS, isSearchBrand } from '../../schema/branding';
import { boundedForm, MediaUploadError } from '../../services/media-upload';
import { getRuntime } from '../../services/runtime';
import { saveBrandImage } from '../../store/branding';
import { getTheme, THEMES } from '../../themes/registry';
import { BrandImageError } from '../../utils/brand-image';
import { safeEqual } from '../../utils/security';

export const POST: APIRoute = async ({ request, locals, url, redirect }) => {
  const kind = ALL_BRAND_KINDS.find((value) => value === url.searchParams.get('kind'));
  if (!locals.admin || !kind) return new Response(null, { status: 404 });
  const search = isSearchBrand(kind);
  const rt = await getRuntime();
  const active = getTheme(rt.repo.site().theme);
  const searchTheme = active?.settings?.some((group) => group.id === 'search')
    ? active
    : THEMES.find((theme) => theme.settings?.some((group) => group.id === 'search'));
  const destination = search
    ? (searchTheme ? `/admin/theme?theme=${encodeURIComponent(searchTheme.id)}&tab=search` : '/admin/theme')
    : '/admin/settings?tab=general';
  const anchor = search ? '#search-images' : '#site-branding';
  try {
    const form = await boundedForm(request, BRAND_LIMITS[kind].uploadBytes + 8192);
    const csrf = form.get('csrf');
    if (typeof csrf !== 'string' || !safeEqual(csrf, locals.admin.csrf)) return new Response('CSRF 校验失败。', { status: 403 });
    const image = form.get('image');
    if (!(image instanceof File) || !image.size) throw new BrandImageError('请选择要上传的图片。');
    await saveBrandImage(rt.repo, rt.paths.contentDir, kind, Buffer.from(await image.arrayBuffer()));
    const sep = destination.includes('?') ? '&' : '?';
    return redirect(`${destination}${sep}${search ? 'msg' : 'brandingNotice'}=${encodeURIComponent(`${BRAND_LIMITS[kind].label} 已更新。`)}${anchor}`, 303);
  } catch (error) {
    const message = error instanceof BrandImageError || error instanceof MediaUploadError ? error.message : '无法保存品牌图片，请稍后重试。';
    const sep = destination.includes('?') ? '&' : '?';
    return redirect(`${destination}${sep}brandingError=${encodeURIComponent(message.slice(0, 180))}${anchor}`, 303);
  }
};
