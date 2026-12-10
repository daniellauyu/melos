export const BUILTIN_COVER_POOL: readonly string[] = [
  '/melos-brand/covers/cover-1.svg',
  '/melos-brand/covers/cover-2.svg',
  '/melos-brand/covers/cover-3.svg',
  '/melos-brand/covers/cover-4.svg',
  '/melos-brand/covers/cover-5.svg',
  '/melos-brand/covers/cover-6.svg',
] as const;

export const EDITORIAL_TONE_COUNT = 6;

/** 与前端脚本完全一致的确定性哈希，保证每篇文章在 SSR 与前端降级时映射到相同配色/轮换图。 */
export function stableCoverHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function editorialToneIndex(seed: string): number {
  return stableCoverHash(seed || 'melos') % EDITORIAL_TONE_COUNT;
}

/** 计算「默认封面轮换」模式下该文章对应的稳定默认图 URL。 */
export function pickRotatingCover(
  seed: string,
  customPool?: readonly string[],
  defaultThumb?: string,
): string {
  const cleanPool = (customPool ?? []).map((u) => u.trim()).filter(Boolean);
  let pool: readonly string[];
  if (cleanPool.length > 0) {
    pool = cleanPool;
  } else if (defaultThumb && defaultThumb.trim()) {
    pool = [defaultThumb.trim(), ...BUILTIN_COVER_POOL];
  } else {
    pool = BUILTIN_COVER_POOL;
  }
  return pool[stableCoverHash(seed || 'melos') % pool.length] ?? BUILTIN_COVER_POOL[0]!;
}

/** 构造杂志风动态文字封面展示用的精简标题。 */
export function editorialHeadline(title: string, maxChars = 22): string {
  const clean = (title || '未命名文章').trim();
  const chars = Array.from(clean);
  if (chars.length <= maxChars) return clean;
  return `${chars.slice(0, maxChars - 1).join('')}…`;
}
