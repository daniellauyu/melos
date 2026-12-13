import { createHash } from 'node:crypto';
import { COMMENT_NODE, ELEMENT_NODE, TEXT_NODE, parse, type Node } from 'ultrahtml';
import type { CustomHead } from '../schema/custom-head';

export type CustomHeadEntry = { tag: 'meta' | 'link' | 'script' | 'style'; attributes: Record<string, string | boolean>; body: string };

const allowedAttributes = {
  meta: ['name', 'property', 'content'],
  link: ['rel', 'href', 'as', 'media', 'type', 'sizes', 'crossorigin', 'referrerpolicy', 'integrity', 'hreflang'],
  style: ['media'],
  script: ['src', 'type', 'defer', 'async', 'crossorigin', 'referrerpolicy', 'integrity'],
};
const linkRelationships = new Set(['stylesheet', 'icon', 'apple-touch-icon', 'preconnect', 'dns-prefetch', 'preload', 'alternate', 'canonical']);
const scriptTypes = new Set(['', 'text/javascript', 'application/javascript', 'module', 'application/ld+json']);
const googleTracker = 'https://www.googletagmanager.com/gtag/js';

function decodeAttribute(value: string) {
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return value.replace(/&(amp|quot|apos|lt|gt|#\d{1,7}|#x[\da-f]{1,6});/giu, (entity, literal: string) => {
    const key = literal.toLowerCase();
    if (key[0] !== '#') return entities[key] ?? entity;
    const number = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return number <= 0x10ffff ? String.fromCodePoint(number) : entity;
  });
}

function resourceUrl(url: string) {
  if (!url || /[\s\u0000-\u001f\u007f\\<>"']/u.test(url)) throw new Error('资源地址包含无效字符。');
  if (url.startsWith('/') && !url.startsWith('//')) return;
  if (!/^https:\/\//iu.test(url) || !URL.canParse(url)) throw new Error('资源请使用 HTTPS 地址或以 / 开头的站内路径。');
  const parsed = new URL(url);
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/iu.test(parsed.hostname)) throw new Error('资源域名格式无效。');
  if (parsed.username || parsed.password) throw new Error('资源地址不能包含账号或密码。');
}

export function parseHeadSnippet(value: string, analyticsOnly = false): CustomHeadEntry[] {
  if (!value.trim()) return [];
  if (value.includes('\0')) throw new Error('代码包含无效字符。');
  const children = parse(value).children as Node[];
  const entries: CustomHeadEntry[] = [];
  for (const node of children) {
    if (node.type === COMMENT_NODE || (node.type === TEXT_NODE && !node.value.trim())) continue;
    if (node.type !== ELEMENT_NODE) throw new Error('请填写完整的 Head 标签。');
    const tag = node.name.toLowerCase();
    if ((tag !== 'meta' && tag !== 'link' && tag !== 'style' && tag !== 'script') || (analyticsOnly && tag !== 'script')) {
      throw new Error(analyticsOnly ? '统计代码只支持 script 标签。' : 'Head 支持 meta、link、style 和 script 标签。');
    }

    const attributes: CustomHeadEntry['attributes'] = {};
    for (const [key, raw] of Object.entries(node.attributes)) {
      const name = key.toLowerCase();
      const data = tag === 'script' && /^data-[a-z][a-z\d-]{0,60}$/u.test(name) && name !== 'data-melos-custom-head';
      if (!allowedAttributes[tag].includes(name) && !data) throw new Error(`不支持的 ${tag} 属性 ${name}。`);
      const decoded = decodeAttribute(raw).trim();
      if (name === 'src' || name === 'href' || name === 'data-host-url') resourceUrl(decoded);
      attributes[name] = name === 'defer' || name === 'async' ? true : decoded;
    }

    if (node.children.some((child) => child.type !== TEXT_NODE)) throw new Error('Head 标签中不支持嵌套其他标签。');
    const body = node.children.map((child) => child.type === TEXT_NODE ? child.value : '').join('').replace(/\r\n?/gu, '\n');
    if (tag === 'link' && (!attributes.href || !linkRelationships.has(String(attributes.rel)))) throw new Error('link 标签需要有效的 rel 和 href。');
    if (tag === 'script' && !scriptTypes.has(String(attributes.type ?? ''))) throw new Error('不支持此 script 类型。');
    if ((tag === 'meta' || tag === 'link' || (tag === 'script' && attributes.src)) && body.trim()) {
      throw new Error(`${tag} 标签包含多余内容。`);
    }
    entries.push({ tag, attributes, body });
  }
  return entries;
}

export function readCustomHead(settings: CustomHead | undefined, isContent: boolean): CustomHeadEntry[] {
  if (!settings) return [];
  try {
    return [
      ...parseHeadSnippet(settings.global),
      ...(isContent ? parseHeadSnippet(settings.content) : []),
      ...parseHeadSnippet(settings.analytics, true),
    ];
  } catch {
    return [];
  }
}

export function customHeadSources(entries: CustomHeadEntry[]) {
  const scripts = new Set<string>();
  const styles = new Set<string>();
  const connections = new Set<string>();
  const addOrigin = (sources: Set<string>, value: string | boolean | undefined) => {
    if (typeof value === 'string' && !value.startsWith('/')) sources.add(new URL(value).origin);
  };
  for (const { tag, attributes, body } of entries) {
    if (tag === 'script') {
      addOrigin(scripts, attributes.src);
      if (!attributes.src && body && attributes.type !== 'application/ld+json') {
        scripts.add(`'sha256-${createHash('sha256').update(body).digest('base64')}'`);
      }
      if (attributes['data-website-id'] || attributes['data-host-url']) {
        addOrigin(connections, attributes['data-host-url'] ?? attributes.src);
      }
      if (String(attributes.src).split('?')[0] === googleTracker) {
        connections.add('https://www.googletagmanager.com');
        connections.add('https://*.google-analytics.com');
        connections.add('https://*.google.com');
      }
    } else if (tag === 'link' && (attributes.rel === 'stylesheet' || (attributes.rel === 'preload' && attributes.as === 'style'))) {
      addOrigin(styles, attributes.href);
    }
  }
  return { scripts: [...scripts], styles: [...styles], connections: [...connections] };
}
