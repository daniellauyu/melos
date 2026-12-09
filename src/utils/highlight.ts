import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import shell from 'shiki/langs/bash.mjs';
import css from 'shiki/langs/css.mjs';
import go from 'shiki/langs/go.mjs';
import html from 'shiki/langs/html.mjs';
import javascript from 'shiki/langs/javascript.mjs';
import json from 'shiki/langs/json.mjs';
import markdown from 'shiki/langs/markdown.mjs';
import python from 'shiki/langs/python.mjs';
import rust from 'shiki/langs/rust.mjs';
import sql from 'shiki/langs/sql.mjs';
import typescript from 'shiki/langs/typescript.mjs';
import yaml from 'shiki/langs/yaml.mjs';
import light from 'shiki/themes/github-light.mjs';
import dark from 'shiki/themes/github-dark.mjs';

const highlighter = await createHighlighterCore({
  engine: createJavaScriptRegexEngine({ forgiving: true }),
  langs: [shell, css, go, html, javascript, json, markdown, python, rust, sql, typescript, yaml],
  themes: [light, dark],
});
const languages = new Set(highlighter.getLoadedLanguages());

export function highlightCode(code: string, language: string): string {
  const lang = language.toLowerCase();
  if (!languages.has(lang) || code.length > 20_000) return '';
  try {
    const html = highlighter.codeToHtml(code, {
      lang,
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: 'light-dark()',
    });
    return html.replace('<pre ', `<pre data-lang="${lang}" `);
  } catch {
    return '';
  }
}
