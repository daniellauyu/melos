// 同步初始化后台日间/夜间主题，避免首屏闪烁（严格遵守 CSP script-src 'self'）。
(function () {
  var key = 'melos-admin-theme';
  var pref = 'system';
  var root = document.documentElement;
  var layoutKey = 'melos-admin-layout';
  var layoutOptions = {
    adminNavStyle: ['surface', 'contrast'],
    adminAccent: ['blue', 'terracotta', 'rose', 'amber', 'teal', 'green', 'indigo', 'violet'],
    adminNav: ['side', 'top'],
    adminWidth: ['fluid', 'fixed'],
    adminHeader: ['fixed', 'scroll'],
    adminHeaderHide: ['off', 'on'],
    adminSidebarPosition: ['fixed', 'scroll'],
  };
  var layout = {};

  function applyLayout(values) {
    Object.keys(layoutOptions).forEach(function (name) {
      var options = layoutOptions[name];
      layout[name] = options.includes(values?.[name]) ? values[name] : options[0];
      root.dataset[name] = layout[name];
    });
  }

  function loadLayout() {
    var values;
    try { values = JSON.parse(localStorage.getItem(layoutKey)); } catch (_) {}
    applyLayout(values);
  }

  loadLayout();
  window.melosAdminLayout = {
    key: layoutKey,
    load: loadLayout,
    update: function (changes) {
      applyLayout(changes === null ? null : Object.assign({}, layout, changes));
      try {
        localStorage.setItem(layoutKey, JSON.stringify(layout));
        return true;
      } catch (_) {
        return false;
      }
    },
  };
  try {
    if (localStorage.getItem('melos-admin-sidebar') === 'collapsed') {
      root.dataset.adminSidebar = 'collapsed';
    }
    var stored = localStorage.getItem(key);
    if (stored === 'light' || stored === 'dark' || stored === 'system') pref = stored;
  } catch (_) {}
  var dark =
    pref === 'dark' ||
    (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-pref', pref);
  root.style.colorScheme = theme;
  document.getElementById('admin-favicon')?.setAttribute('href', '/melos-brand/offbeat-' + (theme === 'dark' ? 'night' : 'day') + '-mark.svg');
})();
