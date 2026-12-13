import MarkdownIt from 'markdown-it';

const noticeMd = new MarkdownIt({ html: true, breaks: true, linkify: false, typographer: false });
// 禁用 4 空格缩进代码块规则，避免粘贴的缩进 HTML（如 4 空格缩进的 <img>）被误当成代码块转义
noticeMd.disable('code');

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'del', 'details', 'div', 'em',
  'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol',
  'p', 'pre', 'q', 's', 'small', 'span', 'strong', 'sub', 'summary', 'sup',
  'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img']);

const SAFE_STYLE_PROPS = new Set([
  'color', 'background', 'background-color', 'font-size', 'font-weight', 'font-style',
  'text-align', 'text-decoration', 'line-height', 'letter-spacing',
  'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
  'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'border', 'border-top', 'border-bottom', 'border-left', 'border-right', 'border-radius',
  'border-width', 'border-top-width', 'border-bottom-width', 'border-left-width', 'border-right-width', 'border-color',
  'box-shadow', 'display', 'gap', 'align-items', 'justify-content', 'flex-wrap',
  'width', 'max-width', 'height', 'max-height', 'opacity', 'vertical-align',
]);

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeFromCodePoint(num: number): string {
  if (!Number.isInteger(num) || num < 0 || num > 0x10ffff) return '';
  if (num >= 0xd800 && num <= 0xdfff) return '';
  return String.fromCodePoint(num);
}

function decodeEntitiesMinimal(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]{1,8});?/gi, (_, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,10});?/g, (_, dec: string) => safeFromCodePoint(parseInt(dec, 10)));
}

function sanitizeUrl(raw: string, allowMailtoAndHash: boolean): string | null {
  const decoded = decodeEntitiesMinimal(raw).replace(/[\u0000-\u0020\u007f]/gu, '').trim();
  if (!decoded) return null;
  if (allowMailtoAndHash && (decoded.startsWith('#') || /^mailto:/iu.test(decoded))) return decoded;
  if (/^\/(?!\/)/u.test(decoded)) return decoded;
  if (/^https?:\/\//iu.test(decoded)) return decoded;
  return null;
}

function sanitizeStyle(raw: string): string {
  const cleaned: string[] = [];
  for (const decl of raw.split(';')) {
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop) || !val || val.length > 160) continue;
    const lowerVal = decodeEntitiesMinimal(val).toLowerCase();
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|data:|@import|behavior|-moz-binding|\\/u.test(lowerVal)) {
      continue;
    }
    if (!/^[#a-zA-Z0-9\s.,()%/_+-]+$/u.test(val)) continue;
    cleaned.push(`${prop}:${val}`);
  }
  return cleaned.join(';');
}

export function parseAttributes(rawAttrs: string): [string, string][] {
  const attrs: [string, string][] = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawAttrs)) !== null) {
    const name = match[1]!.toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.push([name, val]);
  }
  return attrs;
}

/** 严格白名单清洗公告 HTML：保留常用排版、链接、图片与安全内联样式，彻底拦截脚本、事件与未闭合标签注入。 */
export function sanitizeNoticeHtml(html: string): string {
  // 0. 清除 NUL 控制字符（同时保证占位符绝不冲突）
  let out = html.replace(/\u0000/gu, '');

  // 1. 先彻底移除危险容器标签及其内部文本（含未闭合至末尾的情况）
  out = out.replace(
    /<!--[\s\S]*?(?:-->|$)|<\/?(?:script|style|iframe|object|embed|svg|math|template|noscript)\b[^>]*?(?:>[\s\S]*?(?:<\/(?:script|style|iframe|object|embed|svg|math|template|noscript)\s*>|$)|$)/giu,
    '',
  );

  // 2. 逐标签校验白名单并暂存到占位符，确保任何未匹配或未闭合的残余 < > 均被强制转义
  const tokens: string[] = [];
  out = out.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/gu, (_full, closing: string, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (closing) {
      if (VOID_TAGS.has(tag)) return '';
      const idx = tokens.push(`</${tag}>`) - 1;
      return `\u0000T${idx}\u0000`;
    }

    const attrs = parseAttributes(rawAttrs);
    const kept = new Map<string, string>();

    for (const [name, value] of attrs) {
      if (name.startsWith('on')) continue;
      if (name === 'title') {
        kept.set('title', value.slice(0, 200));
      } else if (name === 'class') {
        const safeClass = value
          .split(/\s+/u)
          .filter((token) => /^[a-zA-Z0-9_-]{1,40}$/u.test(token))
          .slice(0, 8)
          .join(' ');
        if (safeClass) kept.set('class', safeClass);
      } else if (name === 'style') {
        const safeStyle = sanitizeStyle(value);
        if (safeStyle) kept.set('style', safeStyle);
      } else if (tag === 'a') {
        if (name === 'href') {
          const safe = sanitizeUrl(value, true);
          if (safe) kept.set('href', safe);
        } else if (name === 'target' && (value === '_blank' || value === '_self')) {
          kept.set('target', value);
        }
      } else if (tag === 'img') {
        if (name === 'src') {
          const safe = sanitizeUrl(value, false);
          if (safe) kept.set('src', safe);
        } else if (name === 'alt') {
          kept.set('alt', value.slice(0, 200));
        } else if ((name === 'width' || name === 'height') && /^\d{1,4}$/u.test(value.trim())) {
          kept.set(name, value.trim());
        } else if (name === 'loading' && (value === 'lazy' || value === 'eager')) {
          kept.set('loading', value);
        }
      } else if (tag === 'details' && name === 'open') {
        kept.set('open', '');
      } else if ((tag === 'td' || tag === 'th') && (name === 'colspan' || name === 'rowspan') && /^\d{1,2}$/u.test(value.trim())) {
        kept.set(name, value.trim());
      }
    }

    if (tag === 'a') {
      if (kept.get('target') === '_blank') {
        kept.set('rel', 'noopener noreferrer');
      } else {
        kept.set('rel', 'noopener');
      }
    }
    if (tag === 'img') {
      if (!kept.has('src')) return '';
      if (!kept.has('alt')) kept.set('alt', '');
      if (!kept.has('loading')) kept.set('loading', 'lazy');
      kept.set('referrerpolicy', 'no-referrer');
    }

    const attrStr = [...kept.entries()]
      .map(([k, v]) => (k === 'open' ? 'open' : `${k}="${escapeAttr(v)}"`))
      .join(' ');
    const rendered = attrStr ? `<${tag} ${attrStr}>` : `<${tag}>`;
    const idx = tokens.push(rendered) - 1;
    return `\u0000T${idx}\u0000`;
  });

  // 3. 转义所有残留裸 < / >（彻底堵死末尾未闭合标签如 <script src=... 或 <svg/onload=...）
  out = out.replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // 4. 还原已通过白名单校验的安全标签
  out = out.replace(/\u0000T(\d+)\u0000/gu, (_, idx: string) => tokens[Number(idx)] ?? '');

  return out.trim();
}

/** 渲染站点公告：同时支持安全 HTML 与 Markdown，并进行白名单 XSS 清洗。 */
export function renderNoticeHtml(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return '';
  return sanitizeNoticeHtml(noticeMd.render(trimmed));
}

/** Inline footer links share the announcement URL allowlist and preserve link labels. */
export function renderFooterLinks(source: string): string {
  return sanitizeNoticeHtml(source).replace(/<\/?([a-z][\w-]*)\b[^>]*>/giu, (tag, name: string) =>
    name === 'a' ? tag : '').trim();
}
