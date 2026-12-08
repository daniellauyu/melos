import { diffLines } from 'diff';
import { validateThemeCss } from '../utils/theme-css';

const editor = document.querySelector<HTMLTextAreaElement>('#theme-source');
const lines = document.querySelector<HTMLElement>('#theme-line-numbers');
const status = document.querySelector<HTMLElement>('#theme-source-status');
const saved = document.querySelector<HTMLTextAreaElement>('#theme-saved-css');
const previous = document.querySelector<HTMLTextAreaElement>('#theme-previous-css');
const diagnostic = document.querySelector<HTMLElement>('#theme-css-diagnostic');
const diff = document.querySelector<HTMLDetailsElement>('#theme-css-diff');
const result = document.querySelector<HTMLElement>('#theme-css-diff-result');

if (editor && lines) {
  const size = () => { lines.style.height = `${editor.clientHeight}px`; };
  const syncLines = () => {
    lines.textContent = editor.value.split('\n').map((_, i) => String(i + 1)).join('\n');
    lines.scrollTop = editor.scrollTop;
  };
  editor.addEventListener('input', syncLines);
  editor.addEventListener('scroll', () => { lines.scrollTop = editor.scrollTop; });
  new ResizeObserver(size).observe(editor);
  syncLines();
}

if (editor && status && saved && diagnostic && diff && result) {
  const syncChanges = () => {
    const changed = editor.value !== saved.value;
    status.hidden = !changed;
    try {
      validateThemeCss(editor.value);
      diagnostic.hidden = true;
    } catch (error) {
      diagnostic.textContent = (error as Error).message;
      diagnostic.hidden = false;
    }
    if (!diff.open) return;
    const baseline = changed ? saved.value : previous?.value ?? saved.value;
    const changes = diffLines(baseline, editor.value, { timeout: 100 });
    result.replaceChildren();
    if (!changes || !changes.some((part) => part.added || part.removed)) {
      result.textContent = changes ? '暂无差异。' : '差异较大，无法完整显示。';
      return;
    }
    for (const part of changes) {
      const span = document.createElement('span');
      span.className = part.added ? 'added' : part.removed ? 'removed' : '';
      const prefix = part.added ? '+ ' : part.removed ? '− ' : '  ';
      span.textContent = part.value.replace(/\n$/, '').split('\n').map((line) => prefix + line).join('\n') + '\n';
      result.append(span);
    }
  };
  let timer = 0;
  editor.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(syncChanges, 160);
  });
  diff.addEventListener('toggle', syncChanges);
  syncChanges();
}
