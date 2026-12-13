import type { PostMetadata } from '../schema/post-settings';

export function initPostSettings(form: HTMLFormElement, markDirty: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#post-settings');
  if (!dialog) return;

  const tabButtons = [...dialog.querySelectorAll<HTMLButtonElement>('[data-settings-tab]')];
  const confirm = dialog.querySelector<HTMLButtonElement>('[data-confirm-publish]')!;
  const save = dialog.querySelector<HTMLButtonElement>('[data-save-settings]')!;
  function setTab(tab: string) {
    dialog!.dataset.tab = tab;
    for (const button of tabButtons) button.setAttribute('aria-pressed', String(button.dataset.settingsTab === tab));
  }
  function open(mode: string, tab = 'general') {
    confirm.hidden = mode !== 'publish';
    save.hidden = mode === 'publish';
    setTab(tab);
    if (!dialog!.open) dialog!.showModal();
  }
  tabButtons.forEach((button) => button.addEventListener('click', () => setTab(button.dataset.settingsTab!)));
  document.querySelectorAll<HTMLButtonElement>('[data-post-settings]').forEach((button) => {
    button.addEventListener('click', () => open(button.dataset.postSettings!));
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') {
      event.preventDefault();
    }
  });
  dialog.querySelectorAll('[data-close-post-settings]').forEach((button) => button.addEventListener('click', () => dialog.close()));

  const title = document.querySelector<HTMLInputElement>('#title')!;
  const writingTitle = document.querySelector<HTMLInputElement>('#post-writing-title')!;
  writingTitle.addEventListener('input', () => {
    title.value = writingTitle.value;
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  writingTitle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  title.addEventListener('input', () => { writingTitle.value = title.value; });

  const slug = document.querySelector<HTMLInputElement>('#slug')!;
  const permalink = dialog.querySelector<HTMLOutputElement>('[data-post-permalink]')!;
  const updateLink = () => {
    const base = permalink.dataset.postPermalink!;
    permalink.value = slug.value ? base.replace('melos-preview-slug', () => encodeURIComponent(slug.value)) : '';
  };
  title.addEventListener('input', updateLink);
  slug.addEventListener('input', updateLink);
  document.getElementById('slug-regen-btn')?.addEventListener('click', updateLink);
  updateLink();

  const input = dialog.querySelector<HTMLInputElement>('#new-post-tag')!;
  const tags = dialog.querySelector<HTMLInputElement>('#tags')!;
  const chips = dialog.querySelector<HTMLElement>('#post-tag-chips')!;
  const list = () => [...new Set(tags.value.split(/[,，]/u).map((tag) => tag.trim()).filter(Boolean))];
  function setTags(next: string[]) {
    tags.value = next.join(', ');
    tags.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function renderChips() {
    chips.replaceChildren();
    for (const tag of list()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary sm';
      button.textContent = `${tag} ×`;
      button.setAttribute('aria-label', `移除标签 ${tag}`);
      button.addEventListener('click', () => {
        setTags(list().filter((entry) => entry !== tag));
        input.focus();
      });
      chips.append(button);
    }
  }
  const suggestions = dialog.querySelector<HTMLElement>('#post-tag-matches')!;
  const known = Array.from(dialog.querySelectorAll<HTMLOptionElement>('#known-post-tags option'), (option) => option.value);
  function renderSuggestions() {
    const query = input.value.trim().toLocaleLowerCase();
    const selected = new Set(list());
    const matches = query ? known.filter((tag) => !selected.has(tag) && tag.toLocaleLowerCase().includes(query)).slice(0, 20) : [];
    suggestions.replaceChildren();
    for (const tag of matches) {
      const button = document.createElement('button');
      button.className = 'secondary sm';
      button.type = 'button';
      button.textContent = tag;
      button.addEventListener('click', () => {
        addTag(tag);
        input.focus();
      });
      suggestions.append(button);
    }
  }
  function addTag(text = input.value) {
    const value = text.trim();
    if (!value) return;
    setTags([...list(), ...value.split(/[,，]/u).map((tag) => tag.trim()).filter(Boolean)]);
    input.value = '';
    renderSuggestions();
  }
  input.addEventListener('input', renderSuggestions);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' && suggestions.firstElementChild instanceof HTMLButtonElement) {
      event.preventDefault();
      suggestions.firstElementChild.focus();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addTag();
  });
  dialog.querySelector('[data-add-post-tag]')?.addEventListener('click', () => { addTag(); input.focus(); });
  tags.addEventListener('input', () => { renderChips(); renderSuggestions(); });
  renderChips();

  const metadata = dialog.querySelector<HTMLElement>('[data-metadata-rows]')!;
  const template = dialog.querySelector<HTMLTemplateElement>('[data-metadata-template]')!;
  function addField(key = '', description = '', value = '', focus = true) {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const [keyField, valueField, descriptionField] = fragment.querySelectorAll('input');
    keyField!.value = key;
    descriptionField!.value = description;
    valueField!.value = value;
    metadata.append(fragment);
    if (focus) (key ? valueField : keyField)?.focus();
    markDirty();
  }
  dialog.querySelector('[data-add-meta]')?.addEventListener('click', () => addField());
  metadata.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest('[data-remove-meta]')?.closest('.post-meta-row');
    if (!row) return;
    row.remove();
    dialog.querySelector<HTMLButtonElement>('[data-add-meta]')?.focus();
    markDirty();
  });
  dialog.querySelector('[data-metadata-editor]')?.addEventListener('input', markDirty);
  const presets = dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-post-meta-key]');


  form.addEventListener('submit', (event) => {
    const publishing = event.submitter === confirm;
    if (publishing && (!dialog!.open || confirm.hidden)) {
      event.preventDefault();
      return;
    }
    addTag();
    const invalid = [...form.elements].find((field) =>
      field instanceof HTMLInputElement && field.willValidate && !field.validity.valid);
    if (invalid instanceof HTMLInputElement) {
      event.preventDefault();
      const pane = invalid.closest<HTMLElement>('[data-pane]');
      open(publishing ? 'publish' : 'edit', pane?.dataset.pane ?? 'general');
      invalid.reportValidity();
    }
  });

  if (dialog.dataset.reopen) open(dialog.dataset.reopen, dialog.dataset.tab);
  return (entries: PostMetadata) => {
    metadata.replaceChildren();
    const imported = new Map(entries.map((entry) => [entry.key, entry]));
    for (const preset of presets) {
      const entry = imported.get(preset.dataset.postMetaKey!);
      const value = entry?.value ?? '';
      if (preset instanceof HTMLSelectElement && value && !Array.from(preset.options).some((option) => option.value === value)) {
        preset.add(new Option(`已保存 · ${value}`, value));
      }
      preset.value = value;
      const description = preset.closest('.post-meta-preset')?.querySelector<HTMLInputElement>('[data-preset-description]');
      if (description) description.value = entry?.description ?? description.dataset.presetDescription ?? '';
      if (entry) imported.delete(entry.key);
    }
    for (const { key, description, value } of imported.values()) addField(key, description, value, false);
  };
}
