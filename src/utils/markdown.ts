import MarkdownIt from 'markdown-it';

// html:false 禁止原始 HTML 与脚本，防止 XSS；仅允许 Markdown 语法。
const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]!;
  token.attrSet('rel', 'noopener nofollow ugc');
  return self.renderToken(tokens, idx, options);
};

export function renderMarkdown(source: string): string {
  return md.render(source);
}

export function excerpt(source: string, max = 120): string {
  const plain = source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[#*_>`~\-[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}
