import type { MenuGroup, MenuIconId } from '../schema/menus';

type Item = MenuGroup['items'][number];
type Target = { id: string; label: string; kind: 'page' | 'post' | 'moment'; available: boolean };
const kindLabel = { page: '页面', post: '文章', moment: '动态' };
const iconChoices: [MenuIconId, string][] = [
  ['auto', '自动匹配'],
  ['home', '首页'],
  ['article', '文章'],
  ['moment', '动态'],
  ['archive', '归档'],
  ['category', '分类'],
  ['tag', '标签'],
  ['search', '搜索'],
  ['link', '友链'],
  ['photo', '相册'],
  ['about', '关于'],
  ['message', '留言'],
  ['flame', '热门 / AI'],
  ['apps', '更多 / 工具'],
  ['book', '专栏 / 笔记'],
  ['code', '代码 / 项目'],
  ['compass', '发现'],
  ['star', '收藏 / 精选'],
  ['none', '不显示图标'],
];

const form = document.querySelector<HTMLFormElement>('#menu-editor');
if (form) enableEditor(form);

function enableEditor(form: HTMLFormElement) {
  const payload = form.querySelector<HTMLInputElement>('[name="items"]')!;
  const rows = form.querySelector<HTMLElement>('[data-menu-rows]')!;
  const status = form.querySelector<HTMLElement>('[data-menu-status]')!;
  const add = form.querySelector<HTMLButtonElement>('[data-menu-add]')!;
  const save = form.querySelector<HTMLButtonElement>('[data-menu-save]')!;
  const targets = JSON.parse(payload.dataset.targets ?? '[]') as Target[];
  const unavailable = new Set<string>(JSON.parse(payload.dataset.unavailable ?? '[]'));
  let items: Item[];
  try {
    items = JSON.parse(payload.value);
    if (!Array.isArray(items) || items.length > 80 || items.some((item) => typeof item?.id !== 'string' ||
      typeof item.label !== 'string' || !item.target || !['group', 'link', 'content'].includes(item.target.type))) {
      throw new Error();
    }
  } catch {
    status.textContent = '无法恢复这份编辑内容。请刷新后重新打开菜单。';
    return;
  }
  let dragged: Item | undefined;
  const expanded = new Set<string>();
  const name = form.querySelector<HTMLInputElement>('[name="name"]')!;
  const savedName = name.value;
  const savedItems = JSON.stringify(items);
  let submitting = false;

  window.addEventListener('beforeunload', (event) => {
    if (!submitting && (name.value !== savedName || payload.value !== savedItems)) {
      event.preventDefault();
    }
  });

  const siblings = (parent: Item['parent']) => items.filter((item) => item.parent === parent);
  const ancestors = (item: Item) => {
    const ids = new Set([item.id]);
    let parent = item.parent;
    while (parent && !ids.has(parent)) {
      ids.add(parent);
      parent = items.find(({ id }) => id === parent)?.parent ?? null;
    }
    return ids;
  };
  const canParent = (item: Item, parent: Item) => {
    const chain = ancestors(parent);
    if (chain.has(item.id)) return false;
    const depth = ancestors(item).size;
    const height = Math.max(1, ...items.map((child) => {
      const path = ancestors(child);
      return path.has(item.id) ? path.size - depth + 1 : 0;
    }));
    return chain.size + height <= 3;
  };
  const sync = () => { payload.value = JSON.stringify(items); };

  const focus = (id: string, name: string) =>
    rows.querySelector<HTMLElement>(`[data-menu-id="${CSS.escape(id)}"] [data-control="${name}"]`)?.focus();

  function move(item: Item, anchor: Item, after = false) {
    if (item === anchor) return;
    const parent = items.find(({ id }) => id === anchor.parent);
    if (parent && !canParent(item, parent)) return;
    items.splice(items.indexOf(item), 1);
    item.parent = anchor.parent;
    items.splice(items.indexOf(anchor) + Number(after), 0, item);
    render();
    status.textContent = `已移动${item.label || '未命名项目'}。`;
  }

  function render() {
    rows.replaceChildren();
    sync();
    add.disabled = items.length >= 80;
    const visited = new Set<string>();
    const walk = (parent: Item['parent'], depth: number) => {
      for (const item of siblings(parent)) {
        if (visited.has(item.id)) continue;
        visited.add(item.id);
        renderRow(item, depth);
        walk(item.id, depth + 1);
      }
    };
    walk(null, 1);
    for (const item of items) if (!visited.has(item.id)) renderRow(item, 1);
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '还没有菜单项目。';
      rows.append(empty);
    }
  }

  function renderRow(item: Item, depth: number) {
    const row = document.createElement('details');
    row.className = 'menu-item-editor';
    row.dataset.menuId = item.id;
    row.dataset.depth = String(depth);
    row.open = expanded.has(item.id);
    row.addEventListener('toggle', () => {
      if (row.open) expanded.add(item.id);
      else expanded.delete(item.id);
    });
    const summary = document.createElement('summary');
    const legend = document.createElement('span');
    legend.textContent = item.label || '未命名项目';
    summary.append(legend);
    row.append(summary);

    const controls = document.createElement('div');
    controls.className = 'menu-item-fields';
    row.append(controls);
    const label = document.createElement('input');
    label.type = 'text';
    label.required = true;
    label.maxLength = 60;
    label.value = item.label;
    label.dataset.control = 'label';
    field(controls, '显示名称', label);
    label.addEventListener('input', () => {
      item.label = label.value;
      legend.textContent = item.label || '未命名项目';
      sync();
    });
    label.addEventListener('change', () => {
      for (const select of rows.querySelectorAll<HTMLSelectElement>('[data-control="parent"]')) {
        const option = Array.from(select.options).find(({ value }) => value === item.id);
        if (option) option.textContent = legend.textContent;
      }
    });

    const icon = selector(iconChoices, item.icon ?? 'auto');
    icon.dataset.control = 'icon';
    field(controls, '图标', icon);
    icon.addEventListener('change', () => {
      const value = icon.value as MenuIconId;
      if (value === 'auto') delete item.icon;
      else item.icon = value;
      sync();
    });

    const type = selector([['link', '手填链接'], ['content', '已有内容'], ['group', '纯分组']], item.target.type);
    type.dataset.control = 'type';
    field(controls, '目标类型', type);
    type.addEventListener('change', () => {
      item.target = type.value === 'group' ? { type: 'group' }
        : type.value === 'content' ? { type: 'content', value: '' } : { type: 'link', value: '' };
      unavailable.delete(item.id);
      render();
      focus(item.id, 'type');
    });

    const parentChoices: [string, string][] = [['', '顶级导航']];
    for (const entry of items) {
      if (canParent(item, entry) || item.parent === entry.id) parentChoices.push([entry.id, entry.label || '未命名项目']);
    }
    const parent = selector(parentChoices, item.parent ?? '');
    parent.dataset.control = 'parent';
    field(controls, '父级', parent);
    parent.addEventListener('change', () => {
      item.parent = parent.value || null;
      render();
      focus(item.id, 'parent');
    });

    if (item.target.type === 'link') {
      const link = document.createElement('input');
      link.type = 'text';
      link.required = true;
      link.maxLength = 500;
      link.placeholder = '/posts 或 https://example.com';
      link.value = item.target.value;
      field(controls, '链接', link);
      link.addEventListener('input', () => {
        item.target = { type: 'link', value: link.value };
        unavailable.delete(item.id);
        row.querySelector('.menu-item-unavailable')?.remove();
        sync();
      });
    } else if (item.target.type === 'content') {
      const choices: [string, string][] = [['', '选择文章、页面或动态']];
      for (const target of targets) {
        choices.push([target.id, `${kindLabel[target.kind]} · ${target.label || target.id}${target.available ? '' : '（不可用）'}`]);
      }
      if (item.target.value && !targets.some((target) => target.id === (item.target.type === 'content' && item.target.value))) {
        choices.push([item.target.value, '原内容已移除']);
      }
      const content = selector(choices, item.target.value);
      content.required = true;
      field(controls, '关联内容', content);
      content.addEventListener('change', () => {
        item.target = { type: 'content', value: content.value };
        unavailable.delete(item.id);
        row.querySelector('.menu-item-unavailable')?.remove();
        sync();
      });
    }

    if (unavailable.has(item.id)) {
      const warning = document.createElement('p');
      warning.className = 'hint menu-item-unavailable';
      warning.textContent = '目标当前无法公开访问。';
      row.append(warning);
    }

    const actions = document.createElement('div');
    actions.className = 'menu-item-actions';
    row.append(actions);
    const handle = actionButton(actions, '拖动排序', 'grip', () => {});
    handle.draggable = true;
    handle.tabIndex = -1;
    handle.setAttribute('aria-hidden', 'true');
    handle.classList.add('menu-drag-handle');
    handle.addEventListener('dragstart', (event) => {
      dragged = item;
      event.dataTransfer?.setData('text/plain', item.id);
    });
    handle.addEventListener('dragend', () => { dragged = undefined; });
    row.addEventListener('dragover', (event) => {
      if (dragged && dragged !== item) event.preventDefault();
    });
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      if (dragged) {
        const box = row.getBoundingClientRect();
        move(dragged, item, event.clientY > box.top + box.height / 2);
      }
      dragged = undefined;
    });
    const peers = siblings(item.parent);
    const index = peers.indexOf(item);
    for (const [text, direction] of [['上移', -1], ['下移', 1]] as const) {
      const peer = peers[index + direction];
      const button = actionButton(actions, text, direction === -1 ? 'up' : 'down', () => {
        if (peer) move(item, peer, direction === 1);
        focus(item.id, 'label');
      });
      button.disabled = !peer;
      button.setAttribute('aria-label', `${text}${item.label || '未命名项目'}`);
    }
    const remove = actionButton(actions, '移除', 'trash', () => {
      items = items.filter((entry) => entry !== item);
      for (const child of siblings(item.id)) child.parent = item.parent;
      render();
      status.textContent = `已移除${item.label || '未命名项目'}。保存后应用更改。`;
      add.focus();
    });
    remove.setAttribute('aria-label', `移除${item.label || '未命名项目'}`);
    rows.append(row);
  }

  add.addEventListener('click', () => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    items.push({ id, parent: null, label: '', target: { type: 'link', value: '' } });
    expanded.add(id);
    render();
    focus(id, 'label');
  });
  form.addEventListener('submit', (event) => {
    const invalid = form.querySelector<HTMLElement>(':invalid');
    if (invalid) {
      event.preventDefault();
      invalid.closest('details')?.setAttribute('open', '');
      form.reportValidity();
      return;
    }
    submitting = true;
    sync();
  });
  form.addEventListener('invalid', (event) => {
    if (event.target instanceof HTMLElement) event.target.closest('details')?.setAttribute('open', '');
  }, true);
  window.addEventListener('pageshow', () => { submitting = false; });
  render();
  save.disabled = false;
}

function field(parent: HTMLElement, caption: string, control: HTMLElement) {
  const label = document.createElement('label');
  const text = document.createElement('span');
  text.textContent = caption;
  label.append(text, control);
  parent.append(label);
}

function selector(choices: [string, string][], selected: string) {
  const select = document.createElement('select');
  for (const [value, label] of choices) select.add(new Option(label, value));
  select.value = selected;
  return select;
}

function actionButton(parent: HTMLElement, label: string, icon: 'grip' | 'up' | 'down' | 'trash', run: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('class', 'admin-action-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.65');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(namespace, 'use');
  use.setAttribute('href', `/admin-icons.svg#${icon}`);
  svg.append(use);
  button.append(svg, document.createTextNode(label));
  button.addEventListener('click', run);
  parent.append(button);
  return button;
}
