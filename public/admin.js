// 后台辅助脚本：日间/夜间模式切换、移动端侧栏抽屉、显示/隐藏密码、生成强密码、复制 Token、取色器同步。
(function () {
  if (window.__melosAdminScriptLoaded) return;
  window.__melosAdminScriptLoaded = true;

  var THEME_KEY = 'melos-admin-theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readThemePref() {
    try {
      var stored = localStorage.getItem(THEME_KEY);
      if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    } catch (_) {}
    return 'system';
  }

  function applyTheme(pref, persist) {
    var normalized = pref === 'light' || pref === 'dark' || pref === 'system' ? pref : 'system';
    var resolved = normalized === 'system' ? (media && media.matches ? 'dark' : 'light') : normalized;
    var root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-pref', normalized);
    root.style.colorScheme = resolved;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, normalized);
      } catch (_) {}
    }
    syncThemeControls(normalized, resolved);
  }

  function syncThemeControls(pref, resolved) {
    var choiceBtns = document.querySelectorAll('[data-theme-choice]');
    choiceBtns.forEach(function (btn) {
      var val = btn.getAttribute('data-theme-choice');
      var active = val === pref;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    var toggleBtns = document.querySelectorAll('[data-theme-toggle]');
    toggleBtns.forEach(function (btn) {
      var nextLabel = resolved === 'dark' ? '切换至日间模式' : '切换至夜间模式';
      btn.setAttribute('title', nextLabel);
      btn.setAttribute('aria-label', nextLabel);
      btn.setAttribute('data-current-theme', resolved);
    });
  }

  var drawerViewport = window.matchMedia('(max-width: 900px)');
  var drawerTrigger = null;

  function syncSidebarControls() {
    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;
    var drawer = drawerViewport.matches;
    var expanded = drawer ? sidebar.classList.contains('open') : document.documentElement.dataset.adminSidebar !== 'collapsed';
    sidebar.inert = drawer && !expanded;
    document.querySelectorAll('[data-toggle-sidebar]').forEach(function (button) {
      var label = expanded ? (drawer ? '关闭导航菜单' : '折叠导航菜单') : '展开导航菜单';
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
    });
  }

  function setSidebarOpen(open, restoreFocus) {
    var sidebar = document.getElementById('admin-sidebar');
    var backdrop = document.getElementById('admin-sidebar-backdrop');
    if (sidebar) sidebar.classList.toggle('open', open);
    if (backdrop) {
      backdrop.hidden = !open;
      backdrop.classList.toggle('open', open);
    }
    document.body.classList.toggle('sidebar-drawer-open', open);
    syncSidebarControls();
    if (open) sidebar?.querySelector('a')?.focus();
    if (restoreFocus) drawerTrigger?.focus();
  }

  // 初始化主题控件状态
  applyTheme(readThemePref(), false);
  syncSidebarControls();
  drawerViewport.addEventListener('change', function () { setSidebarOpen(false); });

  if (media && media.addEventListener) {
    media.addEventListener('change', function () {
      if (readThemePref() === 'system') applyTheme('system', false);
    });
  }

  window.addEventListener('storage', function (e) {
    if (e.key === THEME_KEY) applyTheme(readThemePref(), false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('sidebar-drawer-open')) setSidebarOpen(false, true);
  });

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var themeChoice = target.closest('[data-theme-choice]');
    if (themeChoice) {
      var choice = themeChoice.getAttribute('data-theme-choice') || 'system';
      applyTheme(choice, true);
      return;
    }

    var themeToggle = target.closest('[data-theme-toggle]');
    if (themeToggle) {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      applyTheme(cur === 'dark' ? 'light' : 'dark', true);
      return;
    }

    var sidebarToggle = target.closest('[data-toggle-sidebar]');
    if (sidebarToggle) {
      if (drawerViewport.matches) {
        var sidebar = document.getElementById('admin-sidebar');
        var open = Boolean(sidebar?.classList.contains('open'));
        if (!open) drawerTrigger = sidebarToggle;
        setSidebarOpen(!open, open);
      } else {
        var root = document.documentElement;
        var collapsed = root.dataset.adminSidebar === 'collapsed';
        if (collapsed) delete root.dataset.adminSidebar;
        else root.dataset.adminSidebar = 'collapsed';
        try {
          localStorage.setItem('melos-admin-sidebar', collapsed ? 'expanded' : 'collapsed');
        } catch (_) {}
        syncSidebarControls();
      }
      return;
    }

    if (target.closest('#admin-sidebar-backdrop')) {
      setSidebarOpen(false, true);
      return;
    }

    var toggleEl = target.closest('[data-toggle]');
    if (toggleEl) {
      var toggle = toggleEl.getAttribute('data-toggle');
      var input = toggle ? document.getElementById(toggle) : null;
      if (input && input instanceof HTMLInputElement) {
        var reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        toggleEl.textContent = reveal ? '隐藏' : '显示';
      }
      return;
    }

    var genEl = target.closest('[data-generate="password"]');
    if (genEl) {
      var pw = document.getElementById('password');
      var userEl = document.getElementById('username');
      var username = userEl instanceof HTMLInputElement ? userEl.value : '';
      var generated = generate(username);
      if (pw instanceof HTMLInputElement) {
        pw.type = 'text';
        pw.value = generated;
        var toggleBtn = document.querySelector('[data-toggle="password"]');
        if (toggleBtn) toggleBtn.textContent = '隐藏';
      }
      var confirm = document.getElementById('confirm');
      if (confirm instanceof HTMLInputElement) confirm.value = generated;
      return;
    }

    var copyEl = target.closest('[data-copy]');
    if (copyEl) {
      var copyId = copyEl.getAttribute('data-copy');
      var el = copyId ? document.getElementById(copyId) : null;
      var text = el ? (el.textContent || '').trim() : '';
      if (text && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          var prev = copyEl.textContent;
          copyEl.textContent = '已复制';
          setTimeout(function () {
            copyEl.textContent = prev;
          }, 1600);
        });
      }
    }
  });

  // 取色器与十六进制输入框双向同步
  document.addEventListener('input', function (e) {
    var target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    var pickerFor = target.getAttribute('data-color-picker');
    if (pickerFor) {
      var textInput = document.getElementById(pickerFor);
      if (textInput instanceof HTMLInputElement) textInput.value = target.value;
      return;
    }
    if (/^#[0-9a-fA-F]{6}$/.test(target.value) && target.id) {
      var picker = document.querySelector('[data-color-picker="' + target.id + '"]');
      if (picker instanceof HTMLInputElement) picker.value = target.value;
    }
  });

  function generate(username) {
    var upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    var lower = 'abcdefghijkmnopqrstuvwxyz';
    var digit = '23456789';
    var symbol = '!@#$%^&*-_=+?';
    var all = upper + lower + digit + symbol;
    var rnd = new Uint32Array(64);
    for (var attempt = 0; attempt < 50; attempt++) {
      crypto.getRandomValues(rnd);
      var pick = function (set, i) {
        return set[rnd[i] % set.length];
      };
      var chars = [pick(upper, 0), pick(lower, 1), pick(digit, 2), pick(symbol, 3)];
      for (var i = 4; i < 20; i++) chars.push(pick(all, i));
      for (var k = chars.length - 1; k > 0; k--) {
        var j = rnd[k + 20] % (k + 1);
        var tmp = chars[k];
        chars[k] = chars[j];
        chars[j] = tmp;
      }
      var pw = chars.join('');
      if (isStrong(pw, username)) return pw;
    }
    return '';
  }

  function isStrong(pw, username) {
    if (pw.length < 12 || pw.length > 128) return false;
    var classes =
      (/[a-z]/.test(pw) ? 1 : 0) +
      (/[A-Z]/.test(pw) ? 1 : 0) +
      (/[0-9]/.test(pw) ? 1 : 0) +
      (/[^a-zA-Z0-9]/.test(pw) ? 1 : 0);
    if (classes < 3) return false;
    if (username && pw.toLowerCase().indexOf(username.toLowerCase()) !== -1) return false;
    if (/(.)\1\1/.test(pw)) return false;
    return true;
  }
})();
