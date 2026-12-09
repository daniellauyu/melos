import MarkdownIt from 'markdown-it';
import { highlightCode } from './highlight';

export interface TocItem {
  id: string;
  level: number;
  text: string;
}

// html:false 禁止原始 HTML 与脚本，防止 XSS；仅允许 Markdown 语法。
const md = new MarkdownIt({ html: false, linkify: false, typographer: false, highlight: highlightCode });

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]!;
  token.attrSet('rel', 'noopener nofollow ugc');
  return self.renderToken(tokens, idx, options);
};

const defaultFence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  const rendered = defaultFence ? defaultFence(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
  if (rendered.includes('data-lang=')) return rendered;
  const lang = token.info.trim().split(/\s+/u)[0]?.toLowerCase() ?? '';
  if (/^[a-z0-9+#._-]{1,24}$/u.test(lang)) {
    return rendered.replace('<pre>', `<pre data-lang="${lang}">`);
  }
  return rendered;
};

export function renderMarkdown(source: string): string {
  return md.render(source);
}

/**
 * 渲染 Markdown 并提取 h2-h4 目录锚点，用于文章目录（TOC）。
 * 仍强制 html:false，防止原始 HTML 与 XSS 注入。
 */
export function renderMarkdownWithToc(source: string): { html: string; toc: TocItem[] } {
  const tokens = md.parse(source, {});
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
