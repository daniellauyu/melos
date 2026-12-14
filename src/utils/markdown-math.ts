import type MarkdownIt from 'markdown-it';

function isSpaceChar(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isDigitChar(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * 为 markdown-it 注册公式识别插件：
 * - 行内 `$...$` / `$$...$$`：开头 `$` 后不能是空白，结尾 `$` 前不能是空白且后不能跟数字，不跨反引号，
 *   碰到第一个不合法的 `$` 立即放弃（防止「花了 $5 和 $10，$x$」误判），字面 `$` 用 `\$`。
 * - 块级 `$$...$$`（单行或多行）：在 Markdown 解析阶段直接捕获原文，防止 `_`、`*`、`\` 被吞掉。
 * - 仅做 HTML 转义并输出 `.melos-math` 容器，由前端按需加载 KaTeX 渲染。
 */
export function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const start = state.pos;
    const max = state.posMax;
    if (state.src.charCodeAt(start) !== 0x24 /* $ */) return false;

    const delim = start + 1 < max && state.src.charCodeAt(start + 1) === 0x24 ? 2 : 1;
    const bodyStart = start + delim;
    if (bodyStart >= max || isSpaceChar(state.src.charCodeAt(bodyStart))) return false;

    for (let pos = bodyStart; pos < max; pos++) {
      const ch = state.src.charCodeAt(pos);
      if (ch === 0x5c /* \ */) {
        pos += 1;
        continue;
      }
      if (ch === 0x60 /* ` */) {
        return false;
      }
      if (ch === 0x24 /* $ */) {
        if (delim === 2) {
          if (pos + 1 < max && state.src.charCodeAt(pos + 1) === 0x24 && pos > bodyStart) {
            const content = state.src.slice(bodyStart, pos).trim();
            if (!content) return false;
            if (!silent) {
              const token = state.push('math_inline', 'span', 0);
              token.markup = '$$';
              token.content = content;
              token.meta = { display: true };
            }
            state.pos = pos + 2;
            return true;
          }
          return false;
        }
        if (
          pos === bodyStart ||
          isSpaceChar(state.src.charCodeAt(pos - 1)) ||
          (pos + 1 < max && isDigitChar(state.src.charCodeAt(pos + 1)))
        ) {
          return false;
        }
        if (!silent) {
          const token = state.push('math_inline', 'span', 0);
          token.markup = '$';
          token.content = state.src.slice(bodyStart, pos);
          token.meta = { display: false };
        }
        state.pos = pos + 1;
        return true;
      }
    }
    return false;
  });

  md.block.ruler.before('fence', 'math_block', (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine]! + state.tShift[startLine]!;
    const maxPos = state.eMarks[startLine]!;
    if (state.sCount[startLine]! - state.blkIndent > 3) return false;
    if (startPos + 2 > maxPos || state.src.slice(startPos, startPos + 2) !== '$$') return false;

    const firstRest = state.src.slice(startPos + 2, maxPos).trim();
    if (firstRest.length >= 2 && firstRest.endsWith('$$')) {
      if (silent) return true;
      const content = firstRest.slice(0, -2).trim();
      const token = state.push('math_block', 'div', 0);
      token.block = true;
      token.markup = '$$';
      token.content = content;
      token.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }

    if (silent) return true;

    const lines: string[] = [];
    if (firstRest.length > 0) lines.push(state.src.slice(startPos + 2, maxPos));

    let nextLine = startLine + 1;
    while (nextLine < endLine) {
      const lineStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
      const lineEnd = state.eMarks[nextLine]!;
      const rawLine = state.src.slice(lineStart, lineEnd);
      const trimmed = rawLine.trim();
      if (trimmed.endsWith('$$')) {
        const beforeClose = trimmed.slice(0, -2);
        if (beforeClose.length > 0) {
          const idx = rawLine.lastIndexOf('$$');
          lines.push(rawLine.slice(0, idx));
        }
        nextLine += 1;
        break;
      }
      lines.push(state.src.slice(state.bMarks[nextLine]!, lineEnd));
      nextLine += 1;
    }

    const token = state.push('math_block', 'div', 0);
    token.block = true;
    token.markup = '$$';
    token.content = lines.join('\n').trim();
    token.map = [startLine, nextLine];
    state.line = nextLine;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

  md.renderer.rules.math_inline = (tokens, idx) => {
    const token = tokens[idx]!;
    const display = Boolean((token.meta as { display?: boolean } | null)?.display);
    const cls = display ? 'melos-math melos-math-display' : 'melos-math';
    return `<span class="${cls}">${md.utils.escapeHtml(token.content)}</span>`;
  };

  md.renderer.rules.math_block = (tokens, idx) => {
    const token = tokens[idx]!;
    return `<div class="melos-math melos-math-display">${md.utils.escapeHtml(token.content)}</div>\n`;
  };
}
