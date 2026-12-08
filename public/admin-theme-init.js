// 同步初始化后台日间/夜间主题，避免首屏闪烁（严格遵守 CSP script-src 'self'）。
(function () {
  var key = 'melos-admin-theme';
  var pref = 'system';
  try {
    if (localStorage.getItem('melos-admin-sidebar') === 'collapsed') {
      document.documentElement.dataset.adminSidebar = 'collapsed';
    }
    var stored = localStorage.getItem(key);
    if (stored === 'light' || stored === 'dark' || stored === 'system') pref = stored;
  } catch (_) {}
  var dark =
    pref === 'dark' ||
    (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-pref', pref);
  root.style.colorScheme = theme;
})();
