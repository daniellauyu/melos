(() => {
  const editor = document.querySelector('[data-friend-editor]');
  const editorForm = editor?.querySelector('[data-friend-editor-form]');
  function showEditor(values, keepError = false) {
    if (!editor || !editorForm) return;
    editorForm.reset();
    for (const [key, value] of Object.entries(values)) {
      const field = editorForm.elements.namedItem(key);
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) {
        field.value = value || (key === 'placement' ? 'page' : '');
      }
    }
    const heading = editor.querySelector('h2');
    if (heading) heading.textContent = values.id ? '编辑友情链接' : '添加友情链接';
    const message = editor.querySelector('[data-editor-error]');
    if (message) message.hidden = !keepError;
    editor.showModal();
    editorForm.querySelector('input[name="title"]')?.focus();
  }
  document.querySelectorAll('[data-friend-edit]').forEach((button) => {
    button.addEventListener('click', () => showEditor(JSON.parse(button.dataset.friendEdit ?? '{}')));
  });
  editor?.querySelector('[data-friend-cancel]')?.addEventListener('click', () => editor.close());
  if (editor?.dataset.entered) showEditor(JSON.parse(editor.dataset.entered), true);

  function bindRecordDialog(trigger, selector) {
    const dialog = document.querySelector(selector);
    if (!dialog) return;
    const form = dialog.querySelector('form[method=post]');
    const record = dialog.querySelector('[data-dialog-record]');
    document.querySelectorAll(`[${trigger}]`).forEach((button) => {
      button.addEventListener('click', () => {
        const { id, etag, status, title, url } = JSON.parse(button.getAttribute(trigger));
        form.elements.namedItem('id').value = id;
        form.elements.namedItem('etag').value = etag;
        const select = form.elements.namedItem('status');
        if (select) select.value = status;
        record.textContent = `${title} · ${url}`;
        dialog.showModal();
      });
    });
  }
  bindRecordDialog('data-friend-status', '[data-status-dialog]');
  bindRecordDialog('data-friend-delete', '[data-delete-dialog]');
  document.querySelectorAll('[data-close-friend-dialog]').forEach((button) => {
    button.addEventListener('click', () => button.closest('dialog').close());
  });

  const scan = document.querySelector('[data-scan-dialog]');
  if (!scan) return;
  const current = scan.querySelector('[data-scan-current]');
  const currentUrl = scan.querySelector('[data-scan-url]');
  const progress = scan.querySelector('[data-scan-progress]');
  const count = scan.querySelector('[data-scan-count]');
  const endpoint = `${document.body.dataset.adminBase}/links/progress?mode=${scan.dataset.scanDialog}`;
  async function checkScan(retries = 0) {
    if (!scan.open) return;
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (!response.ok) throw new Error('Unable to read progress');
      const result = await response.json();
      if (!result) {
        current.textContent = '当前没有可查看的巡检进度。';
        progress.hidden = true;
        return;
      }
      const { running, completed, total, issues, skipped, current: site, error } = result;
      current.textContent = site ? `正在检查 ${site.title}`
        : error ?? (running ? '正在准备检查…' : total ? '检查完成' : '没有需要检查的友链。');
      currentUrl.hidden = !site;
      currentUrl.textContent = site?.url ?? '';
      progress.max = total || 1;
      if (total || !running) progress.value = completed;
      count.textContent = total ? `${completed} / ${total} · ${issues} 项需关注${skipped ? ` · ${skipped} 项已跳过` : ''}` : '';
      if (running) window.setTimeout(() => { void checkScan(); }, 800);
    } catch {
      current.textContent = '暂时无法读取巡检进度。';
      if (retries < 2) window.setTimeout(() => { void checkScan(retries + 1); }, 1500);
    }
  }
  scan.showModal();
  const pageUrl = new URL(window.location.href);
  pageUrl.searchParams.delete('scan');
  window.history.replaceState(null, '', pageUrl);
  void checkScan();
})();
