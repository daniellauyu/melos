import { z } from 'zod';
import { sourceThemeId } from './theme-id.ts';

const identifier = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,47}$/u)
  .refine(key => !['constructor', 'prototype', 'csrf', 'tab', 'switch', 'custom', 'transfer'].includes(key));
const label = z.string().trim().min(1).max(80);
const numericField = z.strictObject({
  key: identifier, label, min: z.number(), max: z.number(),
  step: z.number().positive(), default: z.number(),
}).refine(f => f.min < f.max && matchesField(f, f.default), '数值范围或默认值无效');

export type NumericField = z.infer<typeof numericField>;
export function matchesField(field: { min: number; max: number; step: number }, value: number) {
  const units = (value - field.min) / field.step;
  return value >= field.min && value <= field.max && Math.abs(Math.round(units) - units) < 1e-7;
}

const group = z.strictObject({
  id: identifier, label, section: label.optional(),
  preview: z.enum(['home', 'article', 'moments']).optional(),
  fields: z.array(numericField).min(1).max(32).optional(),
});

const version = z.string().regex(/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/u);
export const sourceAssetFile = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.(?:js|css|svg|png|jpe?g|webp|gif|ico|woff2)$/u;
export const sourceAssetMedia = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.(?:svg|png|jpe?g|webp|gif|ico|woff2)$/u;
const sourceAssetDirectory = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/u;
const compareVersion = (first: string, second: string) => {
  const [major = 0, minor = 0, patch = 0] = first.split('.').map(Number);
  const [otherMajor = 0, otherMinor = 0, otherPatch = 0] = second.split('.').map(Number);
  return major - otherMajor || minor - otherMinor || patch - otherPatch;
};

// 本地源码主题和后台上传的 JSON 皮肤使用独立的校验规则。
export const sourceThemeSchema = z.strictObject({
  id: sourceThemeId, engine: z.literal('melos'), themeApiVersion: z.literal(1),
  name: label, description: z.string().trim().min(1).max(240),
  version,
  melosVersion: z.strictObject({ min: version, maxExclusive: version.optional() })
    .refine(range => !range.maxExclusive || compareVersion(range.min, range.maxExclusive) < 0, 'Melos 版本范围无效。').optional(),
  entry: z.literal('src/Shell.astro'), style: z.literal('src/theme.css'),
  swatches: z.array(z.string().regex(/^#[0-9a-f]{6}$/iu)).length(3),
  assets: z.array(z.string().refine(asset => sourceAssetFile.test(asset) || sourceAssetDirectory.test(asset))).max(64)
    .refine(items => new Set(items.map(item => item.toLowerCase())).size === items.length).default([]),
  settings: z.array(group).max(24).default([]),
}).superRefine(({ settings }, ctx) => {
  const ids = settings.map(g => g.id);
  const keys = settings.flatMap(g => g.fields?.map(f => f.key) ?? []);
  if (new Set(ids).size !== ids.length || new Set(keys).size !== keys.length || keys.length > 128) {
    ctx.addIssue({ code: 'custom', message: '主题分组或字段 ID 重复，或字段总数超过 128' });
  }
});
export type SourceTheme = z.infer<typeof sourceThemeSchema>;

export function validateSourceTheme(raw: unknown, hostVersion: string): SourceTheme {
  const theme = sourceThemeSchema.parse(raw);
  const range = theme.melosVersion;
  if (range && (compareVersion(hostVersion, range.min) < 0
    || (range.maxExclusive && compareVersion(hostVersion, range.maxExclusive) >= 0))) {
    const upper = range.maxExclusive ? ` 且低于 ${range.maxExclusive}` : '';
    throw new Error(`主题 ${theme.id} 要求 Melos ${range.min} 或以上${upper}，当前为 ${hostVersion}。`);
  }
  return theme;
}

export const installedThemeDirectory = (id: string) => `installed-${id}`;
export const sourceThemeAssetRoot = 'melos-source-themes';
