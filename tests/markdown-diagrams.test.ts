import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderMarkdownWithToc } from '../src/utils/markdown';
import { buildMarkmapTree } from '../src/utils/markdown-markmap';
import { diagramKindOf } from '../src/utils/markdown-diagrams';

describe('markdown math plugin', () => {
  it('captures inline and block math without corrupting underscores or asterisks', () => {
    const html = renderMarkdown('行内公式 $a_1 + b_2 * c_3 = \\frac{x}{y}$ 结束。\n\n$$\n\\sum_{i=1}^{n} x_i^2\n$$');
    expect(html).toContain('<span class="melos-math">a_1 + b_2 * c_3 = \\frac{x}{y}</span>');
    expect(html).toContain('<div class="melos-math melos-math-display">\\sum_{i=1}^{n} x_i^2</div>');
    expect(html).not.toContain('<em>');
  });

  it('does not misclassify currency amounts like $5 and $10 as math', () => {
    const html = renderMarkdown('今天花了 $5 和 $10 买咖啡，随后计算 $x_1 + y_1$。');
    expect(html).toContain('今天花了 $5 和 $10 买咖啡');
    expect(html).toContain('<span class="melos-math">x_1 + y_1</span>');
  });

  it('respects escaped dollar signs and inline code backticks', () => {
    const html = renderMarkdown('字面量 \\$100 与代码 `$a + b$` 不应触发公式。');
    expect(html).not.toContain('melos-math');
    expect(html).toContain('<code>$a + b$</code>');
  });
});

describe('markdown markmap converter', () => {
  it('converts headings and nested lists into tree JSON while escaping raw HTML', () => {
    const tree = buildMarkmapTree([
      '# Melos 架构',
      '## 存储层',
      '- **纯 Markdown**',
      '  - 原子写入',
      '  - <script>alert(1)</script>',
      '## 前端渲染',
      '- `KaTeX` 公式',
    ].join('\n'));

    expect(tree.content).toBe('Melos 架构');
    expect(tree.children).toHaveLength(2);
    expect(tree.children![0]!.content).toBe('存储层');
    expect(tree.children![0]!.children![0]!.content).toBe('<strong>纯 Markdown</strong>');
    expect(tree.children![0]!.children![0]!.children![1]!.content).toContain('&lt;script&gt;');
  });

  it('renders markmap/mindmap fences as data-markmap containers', () => {
    const { html, hasDiagrams, hasPlantuml } = renderMarkdownWithToc('```MindMap\n# 根\n- 分支 A\n- 分支 B\n```');
    expect(hasDiagrams).toBe(true);
    expect(hasPlantuml).toBe(false);
    expect(html).toContain('class="melos-markmap"');
    expect(html).toContain('data-markmap=');
    expect(html).toContain('data-src=');
  });
});

describe('diagram fence detection and lazy-loading flags', () => {
  it('recognizes all supported diagram and math fence languages case-insensitively', () => {
    expect(diagramKindOf('Mermaid')).toBe('mermaid');
    expect(diagramKindOf('FLOW')).toBe('flow');
    expect(diagramKindOf('FlowChart')).toBe('flow');
    expect(diagramKindOf('PUML')).toBe('plantuml');
    expect(diagramKindOf('UML')).toBe('plantuml');
    expect(diagramKindOf('MarkMap')).toBe('markmap');
    expect(diagramKindOf('LaTeX')).toBe('math');
    expect(diagramKindOf('TeX')).toBe('math');
    expect(diagramKindOf('typescript')).toBeUndefined();
  });

  it('returns hasDiagrams=false for plain text posts so zero diagram scripts load', () => {
    const plain = renderMarkdownWithToc('# 标题\n\n普通段落与 ```ts\nconst x = 1;\n```');
    expect(plain.hasDiagrams).toBe(false);
    expect(plain.hasPlantuml).toBe(false);
  });

  it('sets hasPlantuml=true only when PlantUML blocks exist', () => {
    const withPuml = renderMarkdownWithToc('```puml\nAlice -> Bob: Hello\n```');
    expect(withPuml.hasDiagrams).toBe(true);
    expect(withPuml.hasPlantuml).toBe(true);
    expect(withPuml.html).toContain('data-melos-diagram="plantuml"');
  });

  it('移动端双指缩放以双指中点为锚点计算缩放与平移，并限制缩放边界', async () => {
    const { computePinchTransform } = await import('../src/scripts/diagrams/viewport');
    const start = { dist: 100, midX: 200, midY: 150, scale: 1, x: 50, y: 30 };

    expect(computePinchTransform(start, 200, 200, 150)).toEqual({ s: 2, x: -100, y: -90 });
    expect(computePinchTransform(start, 100, 220, 140)).toEqual({ s: 1, x: 70, y: 20 });
    expect(computePinchTransform(start, 10_000, 200, 150).s).toBe(16);
    expect(computePinchTransform(start, 1, 200, 150).s).toBe(0.05);
    expect(computePinchTransform({ ...start, dist: 0 }, 100, 200, 150)).toEqual({ s: 1, x: 50, y: 30 });
  });
});
