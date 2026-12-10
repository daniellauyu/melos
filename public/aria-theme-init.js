// 同步初始化 Aria 前台日间/夜间/跟随系统模式，消除首屏闪烁（严格遵守 CSP script-src 'self'）。
(function () {
  var STORAGE_KEY = 'melos_aria_mode';
  var LEGACY_KEY = 'melos_joe_mode';
  var root = document.documentElement;
  var saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
    var legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy !== null) {
      if (saved === null && (legacy === 'auto' || legacy === 'light' || legacy === 'dark')) {
        saved = legacy;
        localStorage.setItem(STORAGE_KEY, saved);
      }
      localStorage.removeItem(LEGACY_KEY);
    }
  } catch (_) {}

  var defaultMode = root.getAttribute('data-color-mode') || 'auto';
  var pref =
    saved === 'auto' || saved === 'light' || saved === 'dark'
      ? saved
      : defaultMode === 'light' || defaultMode === 'dark'
        ? defaultMode
        : 'auto';

  var systemDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var effective = pref === 'dark' || (pref === 'auto' && systemDark) ? 'dark' : 'light';

  root.setAttribute('data-mode-pref', pref);
  if (effective === 'dark') {
    root.setAttribute('data-mode', 'dark');
  } else {
    root.removeAttribute('data-mode');
  }
  root.style.colorScheme = effective;

  var favicon = document.querySelector('link[rel="icon"][data-favicon-dark]');
  if (favicon) {
    var icon = effective === 'dark' ? favicon.dataset.faviconDark : favicon.dataset.faviconLight;
    if (icon && favicon.getAttribute('href') !== icon) favicon.setAttribute('href', icon);
  }
})();
