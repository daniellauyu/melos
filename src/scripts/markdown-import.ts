import type { ImportedMarkdown } from '../services/markdown-import';

export function enableMarkdownImport(
  editor: HTMLFormElement,
  apply: (preview: ImportedMarkdown) => void,
  hasEdits: () => boolean,
) {
  const dialog = document.querySelector<HTMLDialogElement>('#markdown-import');
  const open = document.querySelector<HTMLButtonElement>('#open-markdown-import');
  if (!dialog || !open) return;
  const fileInput = dialog.querySelector<HTMLInputElement>('#markdown-import-file')!;
  const drop = dialog.querySelector<HTMLElement>('[data-import-drop]')!;
  const status = dialog.querySelector<HTMLElement>('[data-import-status]')!;
  const summary = dialog.querySelector<HTMLElement>('[data-import-summary]')!;
  const warnings = dialog.querySelector<HTMLUListElement>('[data-import-warnings]')!;
  const previewPane = dialog.querySelector<HTMLElement>('[data-import-preview]')!;
  const aliases = dialog.querySelector<HTMLInputElement>('#markdown-import-aliases');
  const publishedAt = dialog.querySelector<HTMLInputElement>('#markdown-import-date');
  const body = dialog.querySelector<HTMLTextAreaElement>('#markdown-import-body')!;
  const applyButton = dialog.querySelector<HTMLButtonElement>('[data-import-apply]')!;
  let active: AbortController | undefined;
  let preview: ImportedMarkdown | undefined;

  open.disabled = false;
  open.addEventListener('click', () => dialog.showModal());
  dialog.querySelector('[data-import-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    active?.abort();
    fileInput.value = '';
    status.textContent = '';
    previewPane.hidden = true;
    preview = undefined;
    applyButton.querySelector('[data-button-label]')!.textContent = '填入编辑器';
  });

  async function load(file: File) {
    active?.abort();
    active = new AbortController();
    const { signal } = active;
    preview = undefined;
    previewPane.hidden = true;
    if (!/\.md$/i.test(file.name) || file.size > 1024 * 1024) {
      status.textContent = '请选择不超过 1 MB 的 .md 文件。';
      return;
    }
    status.textContent = '正在解析文件…';
    const field = (name: string) => (editor.elements.namedItem(name) as HTMLInputElement).value;
    const params = new URLSearchParams({ filename: file.name, id: field('id') });
    try {
      const response = await fetch(`${document.body.dataset.adminBase}/import-preview?${params}`, {
        method: 'POST', headers: { 'X-Melos-CSRF': field('csrf'), 'Content-Type': 'application/octet-stream' }, body: file, signal,
      });
      if (response.redirected) throw new Error('后台会话已过期，请重新登录。');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (signal.aborted) return;
      const parsed = data as ImportedMarkdown;
      preview = parsed;
      summary.textContent =
        [parsed.title, parsed.categories.join('、'), parsed.tags.join('、')].filter(Boolean).join(' · ');
      warnings.replaceChildren();
      if (editor.dataset.existing === 'true') {
        parsed.warnings.push('此文章的发布日期、历史别名和评论偏好保持原值。');
      }
      for (const warning of parsed.warnings) {
        const item = document.createElement('li');
        item.textContent = warning;
        warnings.append(item);
      }
      if (aliases) aliases.value = parsed.aliases.join(', ');
      if (publishedAt) publishedAt.value = parsed.publishedAt;
      body.value = parsed.body;
      applyButton.querySelector('[data-button-label]')!.textContent = hasEdits() ? '替换编辑器中的内容' : '填入编辑器';
      status.textContent = '解析完成，可以先检查下方内容。';
      previewPane.hidden = false;
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof Error ? error.message : '文件解析失败。';
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void load(file);
  });
  drop.addEventListener('dragover', (event) => event.preventDefault());
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    const files = event.dataTransfer?.files;
    if (files?.length === 1) void load(files[0]!);
    else status.textContent = '每次请选择一个文件。';
  });
  applyButton.addEventListener('click', () => {
    if (!preview) return;
    const input = preview;
    if (aliases) input.aliases = aliases.value.split(/[,，]/).map((value) => value.trim()).filter(Boolean);
    if (publishedAt) input.publishedAt = publishedAt.value.trim();
    apply(input);
    dialog.close();
  });
}
