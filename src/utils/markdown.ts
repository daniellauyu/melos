import MarkdownIt from 'markdown-it';
import { parseAttributes } from './notice';
import { highlightCode } from './highlight';
import { detectDiagramFeatures, diagramKindOf } from './markdown-diagrams';
import { renderMarkmapContainer } from './markdown-markmap';
import { mathPlugin } from './markdown-math';

export interface TocItem {
  id: string;
  level: number;
  text: string;
}

// html:false 禁止原始 HTML 与脚本，防止 XSS；仅允许 Markdown 语法。
const md = new MarkdownIt({ html: false, linkify: false, typographer: false, highlight: highlightCode });
md.use(mathPlugin);

// CommonMark 对「中文字符 + ** + 标点」不判定为有效强调边界，这里兼容 CJK 与标点紧邻的 * / **。
const cjkOrFullwidth = (code: number) =>
  (code >= 0x2e80 && code <= 0x9fff)
  || (code >= 0xac00 && code <= 0xd7af)
  || (code >= 0xf900 && code <= 0xfaff)
  || (code >= 0xff00 && code <= 0xffef);

const origScanDelims = md.inline.State.prototype.scanDelims;
md.inline.State.prototype.scanDelims = function (start: number, canSplitWord: boolean) {
  const res = origScanDelims.call(this, start, canSplitWord);
  if (this.src.charCodeAt(start) !== 0x2a || (res.can_open && res.can_close)) return res;

  const { isWhiteSpace, isPunctChar, isMdAsciiPunct } = md.utils;
  const lastChar = start > 0 ? this.src.charCodeAt(start - 1) : 0x20;
  let pos = start;
  while (pos < this.posMax && this.src.charCodeAt(pos) === 0x2a) pos++;
  const nextChar = pos < this.posMax ? this.src.charCodeAt(pos) : 0x20;

  const lastIsPunct = isMdAsciiPunct(lastChar) || isPunctChar(String.fromCharCode(lastChar));
  const nextIsPunct = isMdAsciiPunct(nextChar) || isPunctChar(String.fromCharCode(nextChar));
  const lastIsSpace = isWhiteSpace(lastChar);
  const nextIsSpace = isWhiteSpace(nextChar);

  if (!res.can_open && !nextIsSpace && nextIsPunct && cjkOrFullwidth(lastChar) && !lastIsPunct) {
    res.can_open = true;
  }
  if (!res.can_close && !lastIsSpace && lastIsPunct && cjkOrFullwidth(nextChar) && !nextIsPunct) {
    res.can_close = true;
  }
  return res;
};

// Parse legacy image tags as Markdown image tokens. Other HTML stays escaped.
md.inline.ruler.before('text', 'legacy_image', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 60) return false;
  const raw = /^<img(?=\s)(?:[^<>"']|"[^"]*"|'[^']*')*>/iu.exec(state.src.slice(state.pos, state.posMax))?.[0];
  if (!raw) return false;
  const attrs = new Map(parseAttributes(raw.slice(4, -1)));
  const src = md.utils.unescapeAll(attrs.get('src') ?? '').trim();
  if (!/^(?:https?:\/\/|\/(?!\/))/iu.test(src) || /[\\\u0000-\u001f\u007f]/u.test(src)
      || !URL.canParse(src, 'https://melos.invalid')) return false;

  if (!silent) {
    const image = state.push('image', 'img', 0);
    image.attrSet('src', md.normalizeLink(src));
    image.attrSet('alt', '');
    const alt = new state.Token('text', '', 0);
    alt.content = md.utils.unescapeAll(attrs.get('alt') ?? '');
    image.children = [alt];
    const width = attrs.get('width')?.trim();
    const height = attrs.get('height')?.trim();
    const zoom = /(?:^|;)\s*zoom\s*:\s*(\d{1,3})%\s*(?:;|$)/iu.exec(attrs.get('style') ?? '')?.[1];
    if (width && /^[1-9]\d{0,3}$/u.test(width)) image.attrSet('width', width);
    if (height && /^[1-9]\d{0,3}$/u.test(height)) image.attrSet('height', height);
    if (zoom && Number(zoom) > 0 && Number(zoom) <= 100) image.attrSet('style', 'zoom:' + Number(zoom) + '%');
  }
  state.pos += raw.length;
  return true;
});

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]!;
  token.attrSet('rel', 'noopener nofollow ugc');
  return self.renderToken(tokens, idx, options);
};

md.renderer.rules.table_open = (tokens, idx, options, _env, self) =>
  `<div class="markdown-table-scroll">${self.renderToken(tokens, idx, options)}`;
md.renderer.rules.table_close = (tokens, idx, options, _env, self) =>
  `${self.renderToken(tokens, idx, options)}</div>\n`;

md.renderer.rules.td_open = (tokens, idx, options, _env, self) => {
  const [value] = tokens[idx + 1]?.children ?? [];
  if (value && tokens[idx + 1]?.children?.length === 1
    && (value.type === 'text' || value.type === 'code_inline')
    && /^\d{4}([./-])(?:0?[1-9]|1[0-2])\1(?:0?[1-9]|[12]\d|3[01])$/u.test(value.content)) {
    tokens[idx]!.attrJoin('class', 'markdown-date-cell');
  }
  return self.renderToken(tokens, idx, options);
};

const defaultFence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  const lang = token.info.trim().split(/\s+/u)[0]?.toLowerCase() ?? '';
  const diagramKind = diagramKindOf(token.info);
  if (diagramKind === 'markmap') {
    return renderMarkmapContainer(token.content);
  }
  if (diagramKind) {
    return `<pre data-melos-diagram="${diagramKind}" data-lang="${lang}"><code class="language-${lang}">${md.utils.escapeHtml(token.content)}</code></pre>\n`;
  }
  const rendered = defaultFence ? defaultFence(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
  if (rendered.includes('data-lang=')) return rendered;
  if (/^[a-z0-9+#._-]{1,24}$/u.test(lang)) {
    return rendered.replace('<pre>', `<pre data-lang="${lang}">`);
  }
  return rendered;
};

export function renderMarkdown(source: string, baseUrl?: string): string {
  if (!baseUrl) return md.render(source);

  const env = {};
  const tokens = md.parse(source, env);
  for (const block of tokens) {
    for (const token of block.children ?? []) {
      if (token.type !== 'link_open' && token.type !== 'image') continue;
      const attribute = token.type === 'image' ? 'src' : 'href';
      const url = token.attrGet(attribute);
      if (url !== null && !/^[a-z][a-z\d+.-]*:/iu.test(url) && URL.canParse(url, baseUrl)) {
        token.attrSet(attribute, new URL(url, baseUrl).href);
      }
    }
  }
  return md.renderer.render(tokens, md.options, env);
}

export function renderMomentMarkdown(source: string) {
  const env = {};
  const tokens = md.parse(source, env);
  const images: { src: string; alt: string }[] = [];
  const body: typeof tokens = [];
  const blank = (token: (typeof tokens)[number]) =>
    token.type === 'softbreak' || token.type === 'hardbreak' || (token.type === 'text' && !token.content.trim());

  for (let index = 0; index < tokens.length; index++) {
    const block = tokens[index]!;
    if (block.children?.some((token) => token.type === 'image')) {
      const children: typeof tokens = [];
      const open: number[] = [];
      for (const token of block.children) {
        if (token.type === 'image') {
          const src = token.attrGet('src');
          if (src && URL.canParse(src, 'https://melos.invalid')) {
            const url = new URL(src, 'https://melos.invalid');
            if (url.protocol === 'http:' || url.protocol === 'https:') {
              images.push({ src, alt: md.renderer.renderInlineAsText(token.children ?? [], md.options, env) });
            }
          }
          continue;
        }
        if (token.nesting === 1) open.push(children.length);
        if (token.nesting === -1) {
          const start = open.pop();
          if (start !== undefined && children.slice(start + 1).every(blank)) {
            children.splice(start);
            continue;
          }
        }
        children.push(token);
      }
      if (children.every(blank) && body.at(-1)?.type === 'paragraph_open' && tokens[index + 1]?.type === 'paragraph_close') {
        body.pop();
        index++;
        continue;
      }
      block.children = children;
    }
    body.push(block);
  }
  return { html: md.renderer.render(body, md.options, env).trim(), images };
}

/**
 * 渲染 Markdown 并提取 h2-h4 目录锚点，用于文章目录（TOC）。
 * 仍强制 html:false，防止原始 HTML 与 XSS 注入。
 */
export function renderMarkdownWithToc(source: string): {
  html: string;
  toc: TocItem[];
  hasDiagrams: boolean;
  hasPlantuml: boolean;
} {
  const tokens = md.parse(source, {});
  const features = detectDiagramFeatures(tokens);
  const toc: TocItem[] = [];
  let seq = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === 'heading_open') {
      const level = Number(token.tag.slice(1));
      if (level >= 2 && level <= 4) {
        const inline = tokens[i + 1];
        const text = (inline?.children ?? [])
          .filter((c) => c.type === 'text' || c.type === 'code_inline')
          .map((c) => c.content)
          .join('')
          .trim();
        if (text) {
          seq += 1;
          const id = `heading-${seq}`;
          token.attrSet('id', id);
          toc.push({ id, level, text });
        }
      }
    }
  }

  let html = md.renderer.render(tokens, md.options, {});
  html = html.replace(
    /<(h[2-4]) id="(heading-\d+)">([\s\S]*?)<\/\1>/gu,
    '<$1 id="$2">$3<a class="heading-anchor" href="#$2" data-copy-anchor="#$2" aria-label="复制章节链接" title="复制章节链接">#</a></$1>',
  );

  return {
    html,
    toc,
    hasDiagrams: features.hasDiagrams,
    hasPlantuml: features.hasPlantuml,
  };
}

/** 统计中英文混合文章有效字数（中文按字、英文/数字按词）。 */
export function wordCount(source: string): number {
  const plain = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#*_>`~\-[\]()]/g, ' ');
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  return cjk + latin;
}

/** 估算中英文混合文章阅读分钟数（至少 1 分钟）。 */
export function readingMinutes(source: string): number {
  const plain = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#*_>`~\-[\]()]/g, ' ');
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  const minutes = Math.ceil(cjk / 350 + latin / 220);
  return Math.max(1, minutes);
}

export function excerpt(source: string, max = 120): string {
  const plain = source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img(?=\s)(?:[^<>"']|"[^"]*"|'[^']*')*>/giu, '')
    .replace(/[#*_>`~\-[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

export function markdownReferences(source: string): { type: 'image' | 'link'; url: string }[] {
  return md.parse(source, {}).flatMap((block) => (block.children ?? []).flatMap((node) => {
    if (node.type !== 'image' && node.type !== 'link_open') return [];
    const url = node.attrGet(node.type === 'image' ? 'src' : 'href');
    return url ? [{ type: node.type === 'image' ? 'image' : 'link', url }] : [];
  }));
}
