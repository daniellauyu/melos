import { z } from 'zod';

export const legacyThemeId = 'joe';
export const themeKey = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/u)
  .refine(id => id !== 'constructor' && id !== 'prototype', '主题 ID 为保留标识。');
const builtIn = new Set(['ink', 'minimal', 'standard', 'views', legacyThemeId]);
export const sourceThemeId = themeKey
  .refine(id => !builtIn.has(id) && !id.startsWith('installed-'), '源码主题 ID 为保留标识。');
export const themePackageId = themeKey
  .refine(id => !builtIn.has(id) && id !== 'aria' && !id.startsWith('installed-'), '主题包 ID 为保留标识。');
