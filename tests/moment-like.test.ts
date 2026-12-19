import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

it('动态列表点赞使用卡片详情路径上报', async () => {
  const clicks: Array<(event: { target: Button }) => void> = [];
  const events: Blob[] = [];
  const noop = () => {};
  class Button {
    dataset = {};
    classList = { toggle: noop, add: noop, remove: noop };
    getAttribute(key: string) { return key === 'data-like-moment' ? 'moment_01' : 'false'; }
    setAttribute = noop;
    querySelector = () => null;
    closest(selector: string) {
      if (selector === '[data-like-moment]') return this;
      if (selector === '[data-analytics-card="moment"]') return { dataset: { analyticsPath: '/moments/moment_01' } };
      return null;
    }
  }
  const location = { pathname: '/journals.html' };
  runInNewContext(readFileSync('public/reader-enhance.js', 'utf8'), {
    location, window: { location, addEventListener: noop },
    document: {
      hidden: true, body: { getAttribute: () => '1' }, documentElement: {},
      querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
      addEventListener(name: string, fn: typeof clicks[number]) { if (name === 'click') clicks.push(fn); },
    },
    navigator: { sendBeacon(url: string, body: Blob) { if (url === '/api/track') events.push(body); } },
    fetch: async () => ({ ok: true, json: async () => ({ added: true, count: 1, liked: true }) }),
    Element: Button, HTMLButtonElement: Button, HTMLDialogElement: class {}, HTMLAnchorElement: class {}, Blob, URL,
    setTimeout: noop, clearTimeout: noop, setInterval: noop,
  });
  const target = new Button();
  clicks.forEach(click => click({ target }));
  await new Promise(resolve => setImmediate(resolve));
  expect(events).toHaveLength(1);
  expect(JSON.parse(await events[0]!.text())).toMatchObject({
    name: 'moment_like', path: '/moments/moment_01', label: 'moment_01',
  });
});
