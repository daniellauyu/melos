import { describe, expect, it } from 'vitest';
import { siteForTheme, siteSchema } from '../src/schema';
import {
  BUILTIN_COVER_POOL,
  EDITORIAL_TONE_COUNT,
  editorialHeadline,
  editorialToneIndex,
  pickRotatingCover,
} from '../src/utils/cover-fallback';

describe('cover fallback modes & presets', () => {
  const base = {
    title: 'Melos',
    url: 'https://melos.example',
    timezone: 'Asia/Shanghai',
    theme: 'aria',
    modules: { posts: true },
  };

  it('defaults coverFallbackMode to text-only and supports theme-level override', () => {
    const parsed = siteSchema.parse(base);
    expect(parsed.home.coverFallbackMode).toBe('text-only');
    expect(parsed.home.defaultThumbPool).toEqual([]);

    const overridden = siteSchema.parse({
      ...base,
      themeOptions: {
        aria: {
          home: {
            coverFallbackMode: 'editorial-card',
            defaultThumbPool: ['https://img.example/a.webp', 'https://img.example/b.webp'],
          },
        },
      },
    });
    const effective = siteForTheme(overridden, 'aria');
    expect(effective.home.coverFallbackMode).toBe('editorial-card');
    expect(effective.home.defaultThumbPool).toEqual(['https://img.example/a.webp', 'https://img.example/b.webp']);
  });

  it('deterministically rotates covers across custom pool or built-in 6-cover pool', () => {
    const picked = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const url = pickRotatingCover(`post_${i}`);
      expect(BUILTIN_COVER_POOL).toContain(url);
      picked.add(url);
    }
    expect(picked.size).toBeGreaterThanOrEqual(4);

    // Same post always gets the same cover
    expect(pickRotatingCover('post_stable_123')).toBe(pickRotatingCover('post_stable_123'));

    // Custom pool takes precedence over built-in pool
    const custom = ['https://cdn.example/1.webp', 'https://cdn.example/2.webp'];
    for (let i = 0; i < 10; i++) {
      expect(custom).toContain(pickRotatingCover(`seed_${i}`, custom));
    }
  });

  it('computes deterministic editorial tones and truncates long headlines cleanly', () => {
    for (let i = 0; i < 20; i++) {
      const tone = editorialToneIndex(`article-${i}`);
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(tone).toBeLessThan(EDITORIAL_TONE_COUNT);
    }
    expect(editorialHeadline('短标题', 22)).toBe('短标题');
    expect(editorialHeadline('这是一篇非常非常非常非常非常非常长而且超过限制的文章标题', 10)).toBe('这是一篇非常非常非…');
  });
});
