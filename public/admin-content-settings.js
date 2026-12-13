(() => {
  const dialog = document.getElementById('content-settings-dialog');
  const form = document.getElementById('content-settings-form');
  if (!(dialog instanceof HTMLDialogElement) || !(form instanceof HTMLFormElement)) return;

  const subtitle = dialog.querySelector('[data-cs-subtitle]');
  const catPicker = form.querySelector('[data-cs-cat-picker]');
  const catInput = form.elements.namedItem('categories');
  const coverInput = form.elements.namedItem('cover');
  const coverBox = form.querySelector('[data-cs-cover-box]');
  const coverImg = form.querySelector('[data-cs-cover-img]');
  const seoDetails = form.querySelector('[data-cs-seo-details]');
  let lastTrigger = null;

  const splitList = (raw) =>
    String(raw || '')
      .split(/[,，]/u)
      .map((s) => s.trim())
      .filter(Boolean);

  const syncChipsFromInput = () => {
    if (!catPicker || !(catInput instanceof HTMLInputElement)) return;
    const selected = new Set(splitList(catInput.value));
    catPicker.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      if (box instanceof HTMLInputElement) box.checked = selected.has(box.value);
    });
  };

  const syncCoverPreview = () => {
    if (!(coverInput instanceof HTMLInputElement) || !(coverBox instanceof HTMLElement) || !(coverImg instanceof HTMLImageElement)) return;
    const val = coverInput.value.trim();
    if (/^https?:\/\//iu.test(val)) {
      coverImg.src = val;
      coverBox.hidden = false;
    } else {
      coverImg.removeAttribute('src');
      coverBox.hidden = true;
    }
  };

  const setField = (name, value) => {
    const el = form.elements.namedItem(name);
    if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      el.checked = Boolean(value);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      el.value = value ?? '';
    }
  };

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const trigger = target.closest('[data-content-settings]');
    if (trigger instanceof HTMLElement) {
      let data;
      try {
        data = JSON.parse(trigger.dataset.contentSettings || '{}');
      } catch {
        return;
      }
      lastTrigger = trigger;
      if (subtitle) subtitle.textContent = data.title || '';
      for (const key of [
        'id', 'etag', 'status', 'publishedAt', 'slug', 'description',
        'categories', 'tags', 'cover', 'comments', 'pinned',
        'toc', 'banner', 'copyright',
        'seoTitle', 'seoDescription', 'seoKeywords', 'seoOgImage', 'seoCanonical', 'seoNoindex',
      ]) {
        setField(key, data[key]);
      }
      if (seoDetails instanceof HTMLDetailsElement) {
        seoDetails.open = Boolean(
          data.seoTitle || data.seoDescription || data.seoKeywords || data.seoOgImage || data.seoCanonical || data.seoNoindex,
        );
      }
      syncChipsFromInput();
      syncCoverPreview();
      dialog.showModal();
      return;
    }

    if (target.closest('[data-cs-close]')) {
      dialog.close();
    }
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener('close', () => {
    if (lastTrigger instanceof HTMLElement) lastTrigger.focus();
  });

  if (catPicker && catInput instanceof HTMLInputElement) {
    catPicker.addEventListener('change', (event) => {
      const box = event.target;
      if (!(box instanceof HTMLInputElement)) return;
      const items = splitList(catInput.value);
      const next = box.checked
        ? [...new Set([...items, box.value])]
        : items.filter((item) => item !== box.value);
      catInput.value = next.join(', ');
    });
    catInput.addEventListener('input', syncChipsFromInput);
  }

  if (coverInput instanceof HTMLInputElement) {
    coverInput.addEventListener('input', syncCoverPreview);
  }
})();
