import type { BatchPreview } from '../services/batch-markdown-import';

type Status = 'reading' | 'ready' | 'conflict' | 'failed' | 'skipped' | 'created';
type Row = {
  file: File;
  view: HTMLElement;
  status: Status;
  preview?: BatchPreview;
  serverTaken: string[];
  phaseError?: string;
  excluded?: boolean;
};
type Saved = { status: 'created'; id: string } | { status: 'skipped'; existing: NonNullable<BatchPreview['existing']> };

const labels: Record<Status, string> = {
  reading: '解析中', ready: '可导入', conflict: '待处理', failed: '失败', skipped: '已跳过', created: '已存草稿',
};
const pathPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const panel = document.querySelector<HTMLElement>('#batch-import');
if (panel) activate(panel);

function activate(panel: HTMLElement) {
  const field = <T extends HTMLElement>(name: string) => panel.querySelector<T>(`[data-batch-${name}]`)!;
  const status = field('status');
  const results = field('results');
  const list = field('rows');
  const save = field<HTMLButtonElement>('save');
  const all = field<HTMLInputElement>('all');
  const filter = field<HTMLSelectElement>('filter');
  const drafts = field<HTMLAnchorElement>('drafts');
  const empty = field('empty');
  const files = field<HTMLInputElement>('files');
  const folder = field<HTMLInputElement>('folder');
  const chooseFiles = panel.querySelector<HTMLButtonElement>('[data-pick-files]')!;
  const chooseFolder = panel.querySelector<HTMLButtonElement>('[data-pick-folder]')!;
  const drop = field('drop');
  const template = document.querySelector<HTMLTemplateElement>('#batch-import-row')!;
  let rows: Row[] = [];
  let busy = false;
  let ignored = 0;
  const controls = (row: Row) => ({
    check: row.view.querySelector<HTMLInputElement>('[data-row-check]')!,
    slug: row.view.querySelector<HTMLInputElement>('[data-row-slug]')!,
    aliases: row.view.querySelector<HTMLInputElement>('[data-row-aliases]')!,
    date: row.view.querySelector<HTMLInputElement>('[data-row-date]')!,
  });
  const aliasList = (value: string) => [...new Set(value.split(/[,，]/u).map((alias) => alias.trim()).filter(Boolean))];

  function setStatus(row: Row, state: Status, message = '') {
    row.status = state;
    const badge = row.view.querySelector<HTMLElement>('[data-row-state]')!;
    badge.textContent = labels[state];
    badge.dataset.kind = state;
    const reason = row.view.querySelector<HTMLElement>('[data-row-message]')!;
    reason.textContent = message;
    reason.hidden = !message;
    const { check, slug, aliases, date } = controls(row);
    check.disabled = busy || state !== 'ready';
    const locked = busy || state === 'created' || state === 'skipped';
    const ignore = row.view.querySelector<HTMLButtonElement>('[data-row-ignore]')!;
    ignore.querySelector('[data-button-label]')!.textContent = row.excluded ? '加入导入' : '跳过此篇';
    ignore.querySelector('use')!.setAttribute('href', row.excluded ? '/admin-icons.svg#add' : '/admin-icons.svg#skip');
    ignore.disabled = busy || state === 'created' || (state === 'skipped' && !row.excluded);
    const retry = row.view.querySelector<HTMLButtonElement>('[data-row-retry]')!;
    retry.hidden = !row.phaseError || Boolean(row.excluded);
    retry.disabled = busy;
    for (const input of [slug, aliases, date]) input.disabled = locked;
  }

  function showLink(row: Row, item: { id: string; trashed: boolean }) {
    const a = row.view.querySelector<HTMLAnchorElement>('[data-row-edit]')!;
    a.href = item.trashed ? `${document.body.dataset.adminBase}/content?type=post&tab=trash` : `${document.body.dataset.adminBase}/edit?type=post&id=${encodeURIComponent(item.id)}`;
    a.querySelector('[data-button-label]')!.textContent = item.trashed ? '查看回收站' : '打开文章';
    a.hidden = false;
  }

  function showRows() {
    let visible = 0;
    for (const row of rows) {
      const state = row.status;
      row.view.hidden = !(filter.value === 'all' || filter.value === state ||
        (filter.value === 'review' && (state === 'conflict' || state === 'failed')) ||
        (filter.value === 'finished' && (state === 'created' || state === 'skipped')));
      if (!row.view.hidden) visible++;
    }
    empty.hidden = visible > 0;
  }

  function refresh() {
    const paths = new Map<string, number>();
    const values = (row: Row) => {
      const { slug, aliases } = controls(row);
      return [...new Set([slug.value.trim(), ...aliasList(aliases.value)].filter(Boolean))];
    };
    for (const row of rows) {
      if (!row.preview || row.status === 'skipped') continue;
      for (const path of values(row)) paths.set(path, (paths.get(path) ?? 0) + 1);
    }
    for (const row of rows) {
      if (!row.preview || row.status === 'created' || row.status === 'skipped') continue;
      const { slug, aliases, check } = controls(row);
      const own = values(row);
      const occupied = own.filter((path) => (paths.get(path) ?? 0) > 1 || row.serverTaken.includes(path));
      const invalid = !pathPattern.test(slug.value.trim()) ||
        aliasList(aliases.value).length > 20 || own.some((path) => path.length > 100 || !pathPattern.test(path));
      const reason = row.phaseError || (invalid ? '请修正 slug 或别名。' : occupied.length ? `地址冲突：${occupied.join('、')}` : '');
      if (reason) {
        setStatus(row, 'conflict', reason);
        // 保留冲突前的勾选意图，但冲突项不能提交。
      } else {
        setStatus(row, 'ready');
        if (check.dataset.auto === 'true') { check.checked = true; delete check.dataset.auto; }
      }
    }
    const ready = rows.filter((row) => row.status === 'ready');
    const selected = ready.filter((row) => controls(row).check.checked).length;
    all.checked = ready.length > 0 && selected === ready.length;
    all.indeterminate = selected > 0 && selected < ready.length;
    all.disabled = busy || !ready.length;
    save.disabled = busy || !selected;
    save.querySelector('[data-button-label]')!.textContent = selected ? `保存 ${selected} 篇为草稿` : '保存为草稿';
    drafts.hidden = !rows.some((row) => row.status === 'created');
    const count = (state: Status) => rows.filter((row) => row.status === state).length;
    if (!busy && rows.length) {
      status.textContent = `共 ${rows.length} 篇，已选 ${selected} 篇，已保存 ${count('created')} 篇，跳过 ${count('skipped')} 篇，需处理 ${count('failed') + count('conflict')} 篇。${ignored ? `忽略 ${ignored} 个非 Markdown 文件。` : ''}`;
    }
    showRows();
  }

  function newRow(file: File): Row {
    const el = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const row: Row = { file, view: el, status: 'reading', serverTaken: [] };
    const name = file.webkitRelativePath || file.name;
    el.querySelector('[data-row-name]')!.textContent = name;
    const { check, slug, aliases, date } = controls(row);
    check.setAttribute('aria-label', `选择 ${file.name}`);
    check.dataset.auto = 'true';
    check.addEventListener('change', refresh);
    el.querySelector('[data-row-ignore]')!.addEventListener('click', () => {
      row.excluded = !row.excluded;
      if (row.excluded) {
        check.checked = false;
        setStatus(row, 'skipped', '此篇已从当前批次移除。');
      } else {
        check.dataset.auto = 'true';
        setStatus(row, 'ready');
      }
      refresh();
    });
    el.querySelector('[data-row-retry]')!.addEventListener('click', () => {
      row.phaseError = undefined;
      check.dataset.auto = 'true';
      refresh();
    });
    for (const input of [slug, aliases, date]) input.addEventListener('input', () => {
      row.phaseError = undefined;
      refresh();
    });
    setStatus(row, 'reading');
    return row;
  }

  async function send(row: Row, mode: 'batch' | 'save-draft') {
    const params = new URLSearchParams({ filename: row.file.name, mode });
    if (mode === 'save-draft') {
      const { slug, aliases, date } = controls(row);
      params.set('slug', slug.value.trim());
      params.set('aliases', aliases.value.trim());
      params.set('date', date.value.trim());
    }
    const response = await fetch(`${document.body.dataset.adminBase}/import-preview?${params}`, {
      method: 'POST', headers: { 'X-Melos-CSRF': panel.dataset.csrf ?? '', 'Content-Type': 'application/octet-stream' }, body: row.file,
    });
    if (response.redirected) throw new Error('后台会话已过期，请重新登录。');
    const data = await response.json();
    if (Array.isArray(data.takenPaths) && response.status === 409) row.serverTaken = data.takenPaths;
    if (!response.ok) throw new Error(data.error || '请求失败，请重试。');
    return data;
  }

  function toggleBusy(value: boolean) {
    busy = value;
    chooseFiles.disabled = value;
    chooseFolder.disabled = value;
    drop.setAttribute('aria-busy', String(value));
    for (const row of rows) {
      const message = row.view.querySelector('[data-row-message]')?.textContent ?? '';
      setStatus(row, row.status, message);
    }
    refresh();
  }

  async function load(selection: File[]) {
    if (busy) return;
    const markdown = selection.filter(({ name }) => /\.md$/i.test(name));
    if (!markdown.length || markdown.length > 200) {
      status.textContent = markdown.length ? '每次最多预览 200 篇，请缩小选择范围。' : '没有找到 .md 文件。';
      return;
    }
    ignored = selection.length - markdown.length;
    rows = markdown.map(newRow);
    list.replaceChildren(...rows.map(({ view }) => view));
    results.hidden = false;
    filter.value = 'all';
    toggleBusy(true);
    const fingerprints = new Set<string>();
    for (const [index, row] of rows.entries()) {
      status.textContent = `正在解析 ${index + 1} / ${rows.length} 篇…`;
      try {
        if (row.file.size > 1024 * 1024) throw new Error('Markdown 文件超过 1 MB。');
        const preview = await send(row, 'batch') as BatchPreview;
        row.preview = preview;
        row.serverTaken = preview.takenPaths;
        row.view.querySelector('[data-row-title]')!.textContent = preview.title;
        if (preview.existing) {
          setStatus(row, 'skipped', '这份 Markdown 已导入。');
          showLink(row, preview.existing);
        } else if (fingerprints.has(preview.fingerprint)) {
          setStatus(row, 'skipped', '本批次已包含相同内容。');
        } else {
          const { slug, aliases, date } = controls(row);
          slug.value = preview.slug;
          aliases.value = preview.aliases.join(', ');
          date.value = preview.date;
          row.view.querySelector('[data-row-summary]')!.textContent = preview.summary;
          const warnings = row.view.querySelector('[data-row-warnings]')!;
          for (const message of preview.warnings) {
            const item = document.createElement('li');
            item.textContent = message;
            warnings.append(item);
          }
          row.view.querySelector<HTMLElement>('[data-row-details]')!.hidden = false;
          setStatus(row, 'ready');
        }
        fingerprints.add(preview.fingerprint);
      } catch (e) {
        setStatus(row, 'failed', (e as Error).message);
      }
    }
    toggleBusy(false);
  }

  async function saveSelected() {
    if (busy) return;
    const selection = rows.filter((row) => row.status === 'ready' && controls(row).check.checked);
    if (!selection.length) return;
    toggleBusy(true);
    for (const [index, row] of selection.entries()) {
      status.textContent = `正在保存 ${index + 1} / ${selection.length} 篇草稿…`;
      try {
        const response = await send(row, 'save-draft') as Saved;
        if (response.status === 'created') {
          setStatus(row, 'created');
          showLink(row, { id: response.id, trashed: false });
        } else {
          setStatus(row, 'skipped', '这份 Markdown 已导入。');
          showLink(row, response.existing);
        }
        controls(row).check.checked = false;
      } catch (e) {
        row.phaseError = (e as Error).message;
        controls(row).check.checked = false;
      }
    }
    toggleBusy(false);
  }

  chooseFiles.addEventListener('click', () => files.click());
  chooseFolder.hidden = !('webkitdirectory' in folder);
  if (!chooseFolder.hidden) folder.setAttribute('webkitdirectory', '');
  chooseFolder.addEventListener('click', () => folder.click());
  for (const picker of [files, folder]) picker.addEventListener('change', () => {
    void load(Array.from(picker.files ?? []));
    picker.value = '';
  });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); if (!busy) drop.dataset.dragging = 'true'; });
  drop.addEventListener('dragleave', () => { delete drop.dataset.dragging; });
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    delete drop.dataset.dragging;
    const selected = Array.from(e.dataTransfer?.files ?? []);
    void load(selected);
  });
  all.addEventListener('change', () => {
    for (const row of rows) if (row.status === 'ready') controls(row).check.checked = all.checked;
    refresh();
  });
  filter.addEventListener('change', showRows);
  save.addEventListener('click', () => { void saveSelected(); });
  window.addEventListener('beforeunload', (event) => { if (busy) event.preventDefault(); });
}
