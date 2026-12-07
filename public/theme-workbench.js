(() => {
  const editor = document.querySelector('#theme-source');
  const lines = document.querySelector('#theme-line-numbers');
  const status = document.querySelector('#theme-source-status');
  if (!editor || !lines) return;
  const size = () => { lines.style.height = `${editor.clientHeight}px`; };
  const sync = () => {
    lines.textContent = Array.from({ length: editor.value.split('\n').length }, (_, index) => String(index + 1)).join('\n');
    lines.scrollTop = editor.scrollTop;
    if (status) status.hidden = editor.value === editor.defaultValue;
    size();
  };
  editor.addEventListener('input', sync);
  editor.addEventListener('scroll', () => { lines.scrollTop = editor.scrollTop; });
  new ResizeObserver(size).observe(editor);
  sync();
})();
