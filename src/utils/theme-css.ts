import { parse } from 'postcss';

export function validateThemeCss(css: string): void {
  if (css.length > 20_000) throw new Error('CSS 超过 20,000 字符。');
  try {
    parse(css, { from: undefined });
  } catch (error) {
    if (error instanceof Error && error.name === 'CssSyntaxError') {
      const { line, column, reason } = error as Error & { line: number; column: number; reason: string };
      throw new Error(`CSS 第 ${line} 行、第 ${column} 列：${reason}`);
    }
    throw error;
  }
}
