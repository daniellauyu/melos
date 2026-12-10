import { z } from 'zod';

export const BRAND_KINDS = ['logo', 'logoDark', 'favicon', 'faviconDark'] as const;
export type BrandKind = (typeof BRAND_KINDS)[number];

export const BRAND_TYPES = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/vnd.microsoft.icon',
} as const;

const LOGO_LIMITS = { bytes: 512 * 1024, uploadBytes: 5 * 1024 * 1024, width: 2048, height: 1024, square: false } as const;
const FAVICON_LIMITS = { bytes: 256 * 1024, uploadBytes: 5 * 1024 * 1024, width: 512, height: 512, square: true } as const;

export const BRAND_LIMITS = {
  logo: { ...LOGO_LIMITS, label: '日间 Logo' },
  logoDark: { ...LOGO_LIMITS, label: '夜间 Logo' },
  favicon: { ...FAVICON_LIMITS, label: '日间 Favicon' },
  faviconDark: { ...FAVICON_LIMITS, label: '夜间 Favicon' },
} as const;

export const BRAND_PREFIXES = { logo: 'logo', logoDark: 'logo-dark', favicon: 'favicon', faviconDark: 'favicon-dark' } as const;
const NAME = /^([a-z-]+)-[\da-f]{32}\.(svg|png|jpg|gif|webp|avif|ico)$/u;

export function brandFile(value: string) {
  const match = NAME.exec(value);
  if (!match) return undefined;
  const kind = BRAND_KINDS.find((candidate) => BRAND_PREFIXES[candidate] === match[1]);
  if (!kind) return undefined;
  return { name: value, kind, extension: match[2] as keyof typeof BRAND_TYPES };
}

export function localBrand(value: string) {
  return value.startsWith('/branding/') ? brandFile(value.slice('/branding/'.length)) : undefined;
}

export function brandUrlSchema(kind: BrandKind) {
  return z.union([
    z.literal(''),
    z.url({ protocol: /^https?$/u }),
    z.string().refine((value) => localBrand(value)?.kind === kind, '不是有效的本站品牌图片地址'),
  ]).default('');
}
