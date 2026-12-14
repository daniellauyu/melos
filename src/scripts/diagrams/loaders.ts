export const VENDOR_BASE = '/md-vendor/';

const loadedScripts = new Map<string, Promise<void>>();
const loadedStyles = new Set<string>();

export function isDarkMode(): boolean {
  const htmlMode = document.documentElement.getAttribute('data-mode');
  if (htmlMode === 'dark') return true;
  if (htmlMode === 'light') return false;
  const bodyMode = document.body?.getAttribute('data-color-mode');
  if (bodyMode === 'dark') return true;
  if (bodyMode === 'light') return false;
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

export function loadScript(src: string): Promise<void> {
  const existing = loadedScripts.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`脚本加载失败：${src}`));
    document.head.appendChild(s);
  });
  loadedScripts.set(src, promise);
  return promise;
}

export function loadStyle(href: string): void {
  if (loadedStyles.has(href)) return;
  loadedStyles.add(href);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

export function loadModule<T = unknown>(src: string): Promise<T> {
  return import(/* @vite-ignore */ src) as Promise<T>;
}

/** 串行逐项执行：Mermaid 与 PlantUML 引擎存在共享状态，禁止 Promise.all 并发调用。 */
export function runSerial<T>(
  list: T[],
  fn: (item: T, index: number) => Promise<void>,
  onError: (item: T, err: unknown) => void,
): Promise<void> {
  return list.reduce(
    (chain, item, index) =>
      chain.then(() => fn(item, index)).catch((err) => {
        onError(item, err);
      }),
    Promise.resolve(),
  );
}

export function copyText(text: string): Promise<void> {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  if (ok) return Promise.resolve();
  return navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('无法访问剪贴板'));
}
