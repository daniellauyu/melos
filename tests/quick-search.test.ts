import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

class Control extends EventTarget {
  value = '测试';
  hidden = false;
  open = false;
  children: Control[] = [];
  classList = { toggle: vi.fn() };
  focus() {}
  select() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  appendChild(child: Control) { this.children.push(child); }
  scrollIntoView() {}
  querySelectorAll() { return this.children.map(child => child.children[0]); }
}

it('快搜保留加载错误、允许重试、展示准确总数，输入法确认时不跳转', async () => {
  const dialog = new Control();
  const input = new Control();
  const list = new Control();
  const retry = new Control();
  const status = { textContent: '' };
  const nodes = new Map<string, unknown>([
    ['[data-search-input]', input], ['[data-search-results]', list],
    ['[data-search-status]', status], ['[data-search-retry]', retry],
  ]);
  Object.assign(dialog, { querySelector: (key: string) => nodes.get(key) });
  const document = Object.assign(new EventTarget(), { getElementById: () => dialog, createElement: () => new Control() });
  const items = Array.from({ length: 17 }, (_, i) => ({ title: '测试' + i, href: '/' + i }));
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true, json: async () => ({ items }) });
  const window = { location: { href: '/' } };
  runInNewContext(readFileSync('public/quick-search.js', 'utf8'), {
    document, window, fetch, CustomEvent, HTMLDialogElement: Control, HTMLInputElement: Control, HTMLAnchorElement: Control,
  });
  const key = (value: string, composing = false) => Object.assign(new Event('keydown'), { key: value, isComposing: composing });
  document.dispatchEvent(Object.assign(key('k'), { ctrlKey: true }));
  await expect.poll(() => status.textContent).toContain('加载失败');
  expect(retry.hidden).toBe(false);
  retry.dispatchEvent(new Event('click'));
  await expect.poll(() => list.children.length).toBe(12);
  expect(status.textContent).toContain('17 条');
  input.dispatchEvent(key('Enter', true));
  expect(window.location.href).toBe('/');
  input.dispatchEvent(key('ArrowDown'));
  input.dispatchEvent(key('Enter'));
  expect(window.location.href).toBe('/1');
  input.dispatchEvent(key('Escape', true));
  expect(dialog.open).toBe(true);
  input.dispatchEvent(key('Escape'));
  expect(dialog.open).toBe(false);
});
