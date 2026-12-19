import { siteSchema, themeOptionsSchema, type SiteConfig } from '../schema';
import { normalizeRedirectRules, permalinksSchema } from '../schema/permalinks';
import { menuHref } from '../schema/menus';
import { matchesField, type NumericField } from '../schema/source-theme';
import { parseHeadSnippet } from './custom-head';
import { validateThemeCss } from '../utils/theme-css';
import { RepoError, etagOf } from '../store/repo';

type Dict = Record<string, unknown>;
const object = (v: unknown): v is Dict => v !== null && typeof v === 'object' && !Array.isArray(v);
function invalid(message: string): never { throw new RepoError('validation_error', message); }

export function configSnapshot(site: SiteConfig) {
  const { themeCssHistory, welcomeOnInstall, seo, ...rest } = site;
  const { baiduPushToken, bingWebmasterApiKey, indexnowKey, ...publicSeo } = seo;
  return { body: { ...rest, seo: publicSeo }, etag: etagOf(JSON.stringify(site)) };
}

// Merge only submitted branches. Arrays are complete replacements. Bound recursion before parsing.
function merge(base: unknown, patch: unknown, depth = 0): unknown {
  if (depth > 32) invalid('配置嵌套过深。');
  if (Array.isArray(patch)) return patch.map(item => merge(undefined, item, depth + 1));
  if (!object(patch)) return patch;
  const out: Dict = object(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) invalid('非法配置键。');
    out[key] = merge(out[key], value, depth + 1);
  }
  return out;
}

// Zod strips unknown properties. Reject a misspelled field instead of reporting a successful save.
function checkKeys(input: unknown, parsed: unknown, path = ''): void {
  if (Array.isArray(input) && Array.isArray(parsed)) {
    input.forEach((item, i) => checkKeys(item, parsed[i], path + '[' + i + '].'));
  } else if (object(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (!object(parsed) || !Object.hasOwn(parsed, key)) invalid('未知配置字段：' + path + key);
      checkKeys(value, parsed[key], path + key + '.');
    }
  }
}

interface ThemeLookup {
  fields(id: string): NumericField[] | undefined;
  layout(id: string): Promise<string | undefined>;
}

export async function prepareConfig(current: SiteConfig, input: unknown, themes: ThemeLookup) {
  if (!object(input) || !Object.keys(input).length) invalid('请提供非空配置对象。');
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(siteSchema.shape, key) || ['themeCssHistory', 'welcomeOnInstall'].includes(key)) {
      invalid('未知或只读配置字段：' + key);
    }
  }
  const base = { ...current, themeOptions: { ...current.themeOptions } };
  // Seed only newly overridden groups. Otherwise schema defaults would displace inherited values.
  if (object(input.themeOptions)) {
    for (const [id, patch] of Object.entries(input.themeOptions)) {
      if (!object(patch) || !/^[a-z][a-z0-9-]+$/u.test(id) || Object.hasOwn(Object.prototype, id)) continue;
      const existing = base.themeOptions[id];
      const inherited: Dict = {};
      for (const group of ['appearance', 'navbar', 'home', 'aside', 'codeBlock', 'social', 'footer'] as const) {
        if (Object.hasOwn(patch, group) && !existing?.[group]) inherited[group] = current[group];
      }
      base.themeOptions[id] = { ...themeOptionsSchema.parse(inherited), ...existing };
    }
  }
  const merged = merge(base, input) as Dict;
  // These optional records have explicit clear operations in the dashboard.
  if (object(input.friendLinks) && input.friendLinks.profile === null && object(merged.friendLinks)) {
    merged.friendLinks.profile = undefined;
  }
  if (input.noticeDraft === null) merged.noticeDraft = undefined;
  if (input.themePackage === null || (input.theme !== undefined && input.themePackage === undefined)) {
    merged.themePackage = undefined;
  }
  const next = siteSchema.parse(merged);
  checkKeys(input, next);
  if (input.themePackage && next.themePackage) {
    const layout = await themes.layout(next.themePackage);
    if (!layout || (input.theme && next.theme !== layout)) invalid('主题包不存在或布局不匹配。');
    next.theme = layout;
  }
  if ((input.theme || input.themePackage) && !themes.fields(next.theme)) invalid('该主题布局未安装。');
  if (object(input.themeOptions)) {
    for (const [id, patch] of Object.entries(input.themeOptions)) {
      const fields = themes.fields(id);
      if (!fields) invalid('主题未安装：' + id);
      if (object(patch) && object(patch.fields)) {
        for (const key of Object.keys(patch.fields)) {
          const field = fields.find(f => f.key === key);
          const value = next.themeOptions[id]?.fields?.[key];
          if (!field || value === undefined || !matchesField(field, value)) invalid('无效的主题参数：' + key);
        }
      }
    }
  }
  const comments = object(input.modules) ? input.modules.comments : undefined;
  const enabled = object(input.comment) ? input.comment.enabled : undefined;
  if (comments !== undefined && enabled !== undefined && comments !== enabled) invalid('评论开关不一致。');
  const toggle = comments ?? enabled;
  if (typeof toggle === 'boolean') {
    next.modules.comments = toggle;
    next.comment.enabled = toggle;
  }
  if (object(input.permalinks) && input.permalinks.redirects !== undefined) {
    next.permalinks.redirects = normalizeRedirectRules(permalinksSchema.parse(next.permalinks).redirects);
  }
  if (input.nav) for (const link of next.nav) menuHref.parse(link.href);
  try {
    if (input.customHead && next.customHead) {
      for (const key of ['global', 'content', 'analytics'] as const) parseHeadSnippet(next.customHead[key], key === 'analytics');
    }
    if (input.customCss !== undefined) validateThemeCss(next.customCss);
    if (object(input.themeOptions)) {
      for (const id of Object.keys(input.themeOptions)) validateThemeCss(next.themeOptions[id]?.customCss ?? '');
    }
  } catch { invalid('自定义页头或主题样式未通过校验。'); }
  return next;
}
