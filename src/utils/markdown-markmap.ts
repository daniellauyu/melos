import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';

export interface MarkmapNode {
  content: string;
  children?: MarkmapNode[];
}

// 独立轻量解析器：仅用于渲染思维导图节点行内样式（加粗、斜体、删除线、代码、链接），强制 html:false 防 XSS。
const mmMd = new MarkdownIt({ html: false, linkify: true, typographer: false });
mmMd.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  tokens[idx]!.attrSet('rel', 'noopener nofollow ugc');
  return self.renderToken(tokens, idx, options);
};

function renderInline(token: Token | undefined): string {
  if (!token || !token.children?.length) return token ? mmMd.utils.escapeHtml(token.content).trim() : '';
  return mmMd.renderer.renderInline(token.children, mmMd.options, {}).trim();
}

function appendChild(parent: MarkmapNode, child: MarkmapNode): void {
  if (!parent.children) parent.children = [];
  parent.children.push(child);
}

function parseList(tokens: Token[], startIdx: number): { nodes: MarkmapNode[]; nextIdx: number } {
  const closeType = tokens[startIdx]!.type === 'ordered_list_open' ? 'ordered_list_close' : 'bullet_list_close';
  const nodes: MarkmapNode[] = [];
  let i = startIdx + 1;

  while (i < tokens.length && tokens[i]!.type !== closeType) {
    if (tokens[i]!.type !== 'list_item_open') {
      i += 1;
      continue;
    }
    const item: MarkmapNode = { content: '' };
    i += 1;
    while (i < tokens.length && tokens[i]!.type !== 'list_item_close') {
      const tok = tokens[i]!;
      if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
        const sub = parseList(tokens, i);
        for (const child of sub.nodes) appendChild(item, child);
        i = sub.nextIdx;
        continue;
      }
      if (tok.type === 'paragraph_open') {
        const html = renderInline(tokens[i + 1]);
        if (!item.content) item.content = html;
        else if (html) appendChild(item, { content: html });
        i += 3;
        continue;
      }
      if (tok.type === 'inline') {
        const html = renderInline(tok);
        if (!item.content) item.content = html;
        else if (html) appendChild(item, { content: html });
      }
      i += 1;
    }
    nodes.push(item);
    i += 1; // skip list_item_close
  }

  return { nodes, nextIdx: i + 1 };
}

/**
 * 将 Markdown（标题层级 + 嵌套列表）转换为 markmap-view 可直接消费的树形 JSON。
 * 若只有一个顶层节点则它就是根；多个顶层节点时补空根实现「一根多枝」。
 */
export function buildMarkmapTree(source: string): MarkmapNode {
  const tokens = mmMd.parse(source, {});
  const root: MarkmapNode = { content: '' };
  const stack: { level: number; node: MarkmapNode }[] = [{ level: 0, node: root }];
  const top = () => stack[stack.length - 1]!.node;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.type === 'heading_open') {
      const level = Number(tok.tag.slice(1)) || 1;
      while (stack.length > 1 && stack[stack.length - 1]!.level >= level) {
        stack.pop();
      }
      const node: MarkmapNode = { content: renderInline(tokens[i + 1]) };
      appendChild(top(), node);
      stack.push({ level, node });
      i += 2;
      continue;
    }
    if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
      const sub = parseList(tokens, i);
      for (const child of sub.nodes) appendChild(top(), child);
      i = sub.nextIdx - 1;
      continue;
    }
    if (tok.type === 'paragraph_open') {
      const html = renderInline(tokens[i + 1]);
      if (html) appendChild(top(), { content: html });
      i += 2;
    }
  }

  if (root.children?.length === 1) return root.children[0]!;
  return root;
}

export function renderMarkmapContainer(source: string): string {
  const trimmed = source.replace(/\n+$/u, '');
  const tree = JSON.stringify(buildMarkmapTree(trimmed));
  return `<div class="melos-markmap" data-markmap="${mmMd.utils.escapeHtml(tree)}" data-src="${mmMd.utils.escapeHtml(trimmed)}"></div>\n`;
}
