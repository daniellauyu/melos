import type Token from 'markdown-it/lib/token.mjs';

export type DiagramKind = 'mermaid' | 'flow' | 'plantuml' | 'markmap' | 'math';

const DIAGRAM_LANG_MAP: Record<string, DiagramKind> = {
  mermaid: 'mermaid',
  flow: 'flow',
  flowchart: 'flow',
  plantuml: 'plantuml',
  puml: 'plantuml',
  uml: 'plantuml',
  markmap: 'markmap',
  mindmap: 'markmap',
  math: 'math',
  latex: 'math',
  katex: 'math',
  tex: 'math',
};

export function diagramKindOf(info: string): DiagramKind | undefined {
  const lang = info.trim().split(/\s+/u)[0]?.toLowerCase() ?? '';
  return Object.hasOwn(DIAGRAM_LANG_MAP, lang) ? DIAGRAM_LANG_MAP[lang] : undefined;
}

export interface DiagramFeatures {
  hasDiagrams: boolean;
  hasPlantuml: boolean;
}

function isStandaloneSvgImage(tokens: Token[], index: number): boolean {
  const open = tokens[index];
  const inline = tokens[index + 1];
  const close = tokens[index + 2];
  if (open?.type !== 'paragraph_open' || inline?.type !== 'inline' || close?.type !== 'paragraph_close') {
    return false;
  }
  const children = (inline.children ?? []).filter(
    (c) => !(c.type === 'text' && !c.content.trim()) && c.type !== 'softbreak' && c.type !== 'hardbreak',
  );
  if (children.length !== 1 || children[0]!.type !== 'image') return false;
  const src = children[0]!.attrGet('src') ?? '';
  return /\.svg(?:[?#]|$)/iu.test(src);
}

/**
 * 扫描 markdown-it token 流，判断是否需要按需加载前端图表/公式渲染器。
 * 纯文字文章返回 hasDiagrams: false，不引入任何额外脚本或样式。
 */
export function detectDiagramFeatures(tokens: Token[]): DiagramFeatures {
  let hasDiagrams = false;
  let hasPlantuml = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.type === 'math_block') {
      hasDiagrams = true;
      continue;
    }
    if (tok.type === 'fence') {
      const kind = diagramKindOf(tok.info);
      if (kind) {
        hasDiagrams = true;
        if (kind === 'plantuml') hasPlantuml = true;
      }
      continue;
    }
    if (tok.type === 'inline' && tok.children?.some((c) => c.type === 'math_inline')) {
      hasDiagrams = true;
      continue;
    }
    if (isStandaloneSvgImage(tokens, i)) {
      hasDiagrams = true;
    }
  }

  return { hasDiagrams, hasPlantuml };
}
