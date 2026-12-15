// 后台辅助脚本：日间/夜间模式切换、移动端侧栏抽屉、显示/隐藏密码、生成强密码、复制 Token、取色器同步。
(function () {
  if (window.__melosAdminScriptLoaded) return;
  window.__melosAdminScriptLoaded = true;

  var permalinkForm = document.querySelector('[data-permalink-settings]');
  if (permalinkForm) {
    var permalinkPreviews = permalinkForm.querySelectorAll('small[data-permalink-pattern], small[data-permalink-preview]');
    var updatePermalinkPreviews = function () {
      var origin = permalinkForm.dataset.permalinkOrigin;
      permalinkPreviews.forEach(function (preview) {
        var pattern = preview.dataset.permalinkPattern;
        if (preview.dataset.permalinkPreview) {
          var select = permalinkForm.elements.namedItem(preview.dataset.permalinkPreview);
          pattern = select.selectedOptions[0].dataset.permalinkPattern;
        }
        preview.textContent = origin + pattern.replace(/\{(archives|categories|tags|links|photos|journals|suffix)\}/g, function (_, field) {
          return permalinkForm.elements.namedItem(field).value.trim();
        });
      });
    };
    permalinkForm.addEventListener('input', updatePermalinkPreviews);
    permalinkForm.addEventListener('change', updatePermalinkPreviews);
    updatePermalinkPreviews();
  }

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
    document.getElementById('admin-favicon')?.setAttribute('href', '/melos-brand/offbeat-' + (resolved === 'dark' ? 'night' : 'day') + '-mark.svg');
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, normalized);
      } catch (_) {}
    }
    document.querySelectorAll('[data-display-mode="admin"]').forEach(function (picker) {
      syncDisplayMode(picker, normalized);
    });
  }

  function syncDisplayMode(picker, mode) {
    picker.querySelectorAll('[data-display-mode-current]').forEach(function (item) {
      item.hidden = item.dataset.displayModeCurrent !== mode;
    });
    var summary = picker.querySelector('summary');
    picker.querySelectorAll('[data-display-mode-option]').forEach(function (button) {
      var selected = button.dataset.displayModeOption === mode;
      button.setAttribute('aria-pressed', String(selected));
      if (selected && summary) summary.setAttribute('aria-label', summary.dataset.displayModeLabel + '（' + button.textContent.trim() + '）');
    });
  }

  function closeDisplayMode(menu, restoreFocus) {
    menu.open = false;
    if (restoreFocus) menu.querySelector('summary').focus();
  }

  function syncPasswordButton(button, visible) {
    button.querySelector('[data-button-label]').textContent = visible ? '隐藏' : '显示';
    button.querySelector('use').setAttribute('href', '/admin-icons.svg#' + (visible ? 'hide' : 'view'));
  }

  var drawerViewport = window.matchMedia('(max-width: 900px)');
  var drawerTrigger = null;
  var root = document.documentElement;
  var appearance = document.getElementById('admin-appearance');
  var layout = window.melosAdminLayout;

  function syncLayoutControls() {
    var topNav = root.dataset.adminNav === 'top';
    var fixedHeader = root.dataset.adminHeader === 'fixed';
    appearance?.querySelectorAll('[data-admin-layout]').forEach(function (field) {
      var name = field.dataset.adminLayout;
      var value = root.dataset[name];
      if (field.type === 'radio') field.checked = field.value === value;
      else if (field.type === 'checkbox') field.checked = field.dataset.on === value;
      else field.value = value;
      field.disabled = (name === 'adminSidebarPosition' && topNav) || (name === 'adminHeaderHide' && !fixedHeader);
    });
    delete root.dataset.adminHeaderHidden;
    syncSidebarControls();
    if (topNav && !drawerViewport.matches) {
      var nav = document.querySelector('.ks-nav');
      var active = nav?.querySelector('[aria-current="page"]');
      if (active) {
        nav.scrollLeft += active.getBoundingClientRect().left - nav.getBoundingClientRect().left
          - (nav.clientWidth - active.offsetWidth) / 2;
      }
    }
  }

  function saveLayout(changes, message) {
    var stored = layout.update(changes);
    syncLayoutControls();
    var status = document.getElementById('admin-appearance-status');
    if (status) status.textContent = stored ? message : '当前浏览器无法保存设置，刷新后将恢复已保存的偏好。';
  }

  if (appearance && layout) {
    appearance.addEventListener('change', function (e) {
      var field = e.target;
      var name = field.dataset.adminLayout;
      if (!name) return;
      var value = field.type === 'checkbox' ? (field.checked ? field.dataset.on : field.dataset.off) : field.value;
      saveLayout({ [name]: value }, '已保存到当前浏览器');
    });
    appearance.addEventListener('click', function (e) {
      if (e.target === appearance) {
        var rect = appearance.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) appearance.close();
      }
    });

    var previousScroll = Math.max(0, window.scrollY);
    var scrollAnchor = previousScroll;
    var scrollingDown = false;
    window.addEventListener('scroll', function () {
      var top = Math.max(0, window.scrollY);
      if (top === previousScroll) return;
      var down = top > previousScroll;
      if (down !== scrollingDown) scrollAnchor = previousScroll;
      previousScroll = top;
      scrollingDown = down;
      if (top < 24 || (top <= scrollAnchor - 10)) delete root.dataset.adminHeaderHidden;
      else if (top > 72 && top >= scrollAnchor + 12 && !appearance.open) root.dataset.adminHeaderHidden = 'true';
    }, { passive: true });
  }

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
  document.querySelectorAll('[data-display-mode="site"]').forEach(function (picker) {
    var field = picker.querySelector('[data-display-mode-value]');
    syncDisplayMode(picker, field.value === 'auto' ? 'system' : field.value);
    picker.dataset.modeReady = '';
  });
  syncLayoutControls();
  drawerViewport.addEventListener('change', function () {
    setSidebarOpen(false);
    syncLayoutControls();
  });

  if (media && media.addEventListener) {
    media.addEventListener('change', function () {
      if (root.dataset.themePref === 'system') applyTheme('system', false);
    });
  }

  window.addEventListener('storage', function (e) {
    if (e.key === THEME_KEY) applyTheme(readThemePref(), false);
    if (layout && e.key === layout.key) {
      layout.load();
      syncLayoutControls();
    }
  });

  document.addEventListener('keydown', function (e) {
    var menu = e.target instanceof Element ? e.target.closest('[data-display-mode-menu][open]') : null;
    if (menu && e.key === 'Escape') {
      e.preventDefault();
      closeDisplayMode(menu, true);
      return;
    }
    if (e.key === 'Escape' && document.body.classList.contains('sidebar-drawer-open')) setSidebarOpen(false, true);
  });

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var activeMenu = target.closest('[data-display-mode-menu]');
    document.querySelectorAll('[data-display-mode-menu][open]').forEach(function (menu) {
      if (menu !== activeMenu) closeDisplayMode(menu, false);
    });

    var option = target.closest('[data-display-mode-option]');
    if (option) {
      var picker = option.closest('[data-display-mode]');
      var mode = option.dataset.displayModeOption;
      var field = picker.querySelector('[data-display-mode-value]');
      if (field) {
        field.value = option.dataset.value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        syncDisplayMode(picker, mode);
      } else {
        applyTheme(mode, true);
      }
      if (activeMenu) closeDisplayMode(activeMenu, true);
      return;
    }

    if (appearance && target.closest('[data-admin-appearance-open]')) {
      delete root.dataset.adminHeaderHidden;
      appearance.showModal();
      return;
    }

    if (appearance && layout && target.closest('[data-admin-appearance-reset]')) {
      applyTheme('system', true);
      saveLayout(null, '已恢复默认设置');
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
        syncPasswordButton(toggleEl, reveal);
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
        if (toggleBtn) syncPasswordButton(toggleBtn, true);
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
          var label = copyEl.querySelector('[data-button-label]');
          var icon = copyEl.querySelector('use');
          if (label) label.textContent = '已复制';
          if (icon) icon.setAttribute('href', '/admin-icons.svg#check');
          setTimeout(function () {
            if (label) label.textContent = '复制';
            if (icon) icon.setAttribute('href', '/admin-icons.svg#copy');
          }, 1600);
        }).catch(function () {});
      }
    }
  });

  var accentPresets = document.querySelectorAll('[data-accent-presets] button');
  var accentLight = document.getElementById('accentLight');
  var accentDark = document.getElementById('accentDark');
  function syncAccentPresets() {
    if (!accentLight || !accentDark) return;
    accentPresets.forEach(function (preset) {
      var matches = preset.dataset.accentLight === accentLight.value.toLowerCase()
        && preset.dataset.accentDark === accentDark.value.toLowerCase();
      preset.setAttribute('aria-pressed', String(matches));
    });
  }
  if (accentLight instanceof HTMLInputElement && accentDark instanceof HTMLInputElement) {
    accentPresets.forEach(function (preset) {
      preset.addEventListener('click', function () {
        accentLight.value = preset.dataset.accentLight;
        accentDark.value = preset.dataset.accentDark;
        accentLight.dispatchEvent(new Event('input', { bubbles: true }));
        accentDark.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    syncAccentPresets();
  }

  // 取色器与十六进制输入框双向同步
  document.addEventListener('input', function (e) {
    var target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    var pickerFor = target.getAttribute('data-color-picker');
    if (pickerFor) {
      var textInput = document.getElementById(pickerFor);
      if (textInput instanceof HTMLInputElement) textInput.value = target.value;
    } else if (/^#[0-9a-fA-F]{6}$/.test(target.value) && target.id) {
      var picker = document.querySelector('[data-color-picker="' + target.id + '"]');
      if (picker instanceof HTMLInputElement) picker.value = target.value;
    }
    if (target === accentLight || target === accentDark || pickerFor === 'accentLight' || pickerFor === 'accentDark') {
      syncAccentPresets();
    }
  });

  // 内容列表多选与批量操作栏联动
  var bulkAll = document.querySelector('[data-bulk-all]');
  var bulkBar = document.querySelector('[data-bulk-bar]');
  var bulkCount = document.querySelector('[data-bulk-count]');
  var bulkItems = Array.prototype.slice.call(document.querySelectorAll('[data-bulk-item]'));
  function syncBulkState() {
    if (!bulkBar || !bulkItems.length) return;
    var checked = bulkItems.filter(function (el) { return el.checked; }).length;
    if (bulkCount) bulkCount.textContent = String(checked);
    bulkBar.hidden = checked === 0;
    if (bulkAll) {
      bulkAll.checked = checked > 0 && checked === bulkItems.length;
      bulkAll.indeterminate = checked > 0 && checked < bulkItems.length;
    }
  }
  if (bulkAll && bulkItems.length) {
    bulkAll.addEventListener('change', function () {
      bulkItems.forEach(function (el) { el.checked = bulkAll.checked; });
      syncBulkState();
    });
    bulkItems.forEach(function (el) {
      el.addEventListener('change', syncBulkState);
    });
    syncBulkState();
  }

  // 文章编辑器分类目录快捷勾选同步
  document.querySelectorAll('[data-cat-picker]').forEach(function (picker) {
    var inputId = picker.getAttribute('data-cat-picker');
    var input = inputId ? document.getElementById(inputId) : null;
    if (!(input instanceof HTMLInputElement)) return;
    var parseList = function (raw) {
      return raw.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
    };
    var syncChecks = function () {
      var active = new Set(parseList(input.value));
      picker.querySelectorAll('input[type="checkbox"]').forEach(function (box) {
        box.checked = active.has(box.value);
      });
    };
    picker.addEventListener('change', function (e) {
      var box = e.target;
      if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox') return;
      var list = parseList(input.value);
      if (box.checked) {
        if (!list.includes(box.value)) list.push(box.value);
      } else {
        list = list.filter(function (name) { return name !== box.value; });
      }
      input.value = list.join(', ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('input', syncChecks);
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

// Keep the fixed Logo address in sync with the blog URL being edited.
const siteLogoLink = document.querySelector('[data-site-logo-link]');
const blogUrlInput = document.querySelector('#url');
if (siteLogoLink && blogUrlInput) {
  blogUrlInput.addEventListener('input', () => {
    try {
      const target = new URL('/logo', blogUrlInput.value);
      if (!['https:', 'http:'].includes(target.protocol)) return;
      siteLogoLink.textContent = target.href;
      siteLogoLink.href = target.href;
    } catch {
      siteLogoLink.textContent = '/logo';
      siteLogoLink.href = '/logo';
    }
  });
}


// Shared IP actions for the admin tables.
(function () {
  var menu = null;
  var trigger = null;

  function closeMenu(restoreFocus) {
    if (!trigger) return;
    var previous = trigger;
    trigger = null;
    menu.hidden = true;
    previous.setAttribute('aria-expanded', 'false');
    if (restoreFocus) previous.focus();
  }

  function addAction(label, icon, handler, danger) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'ip-ctx-item' + (danger ? ' is-danger' : '');
    button.innerHTML = '<svg class="admin-action-icon" aria-hidden="true"><use href="/admin-icons.svg#' + icon + '"></use></svg>';
    button.append(label);
    button.addEventListener('click', handler);
    menu.appendChild(button);
    return button;
  }

  function positionMenu() {
    if (!trigger) return;
    var anchor = trigger.getBoundingClientRect();
    if (anchor.bottom <= 0 || anchor.top >= window.innerHeight ||
        anchor.right <= 0 || anchor.left >= window.innerWidth) {
      closeMenu(false);
      return;
    }
    var maxLeft = window.innerWidth - menu.offsetWidth - 8;
    var maxTop = window.innerHeight - menu.offsetHeight - 8;
    var left = anchor.right + 6;
    var top = anchor.top;
    if (left > maxLeft) left = anchor.left - menu.offsetWidth - 6;
    if (left < 8) {
      left = anchor.left;
      top = anchor.bottom + 6;
      if (top > maxTop) top = anchor.top - menu.offsetHeight - 6;
    }
    menu.style.left = Math.max(8, Math.min(left, maxLeft)) + 'px';
    menu.style.top = Math.max(8, Math.min(top, maxTop)) + 'px';
  }

  function ensureMenu() {
    if (menu) return menu;
    menu = document.createElement('div');
    menu.id = 'admin-ip-actions';
    menu.className = 'ip-ctx-menu';
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'IP 地址操作');
    menu.hidden = true;

    var head = document.createElement('div');
    head.className = 'ip-ctx-head';
    menu.appendChild(head);

    var feedback = document.createElement('div');
    feedback.className = 'ip-ctx-feedback';
    feedback.setAttribute('role', 'status');

    addAction('复制 IP 地址', 'copy', async function () {
      var ip = trigger && trigger.dataset.banIp;
      if (!ip) return;
      try {
        await navigator.clipboard.writeText(ip);
        if (trigger && trigger.dataset.banIp === ip) feedback.textContent = '已复制';
      } catch {
        if (trigger && trigger.dataset.banIp === ip) feedback.textContent = '复制失败，可手动选择上方地址';
      }
      positionMenu();
    });
    addAction('拉黑此 IP（直接返回 403）', 'hide', function () {
      var ip = trigger && trigger.dataset.banIp;
      closeMenu(true);
      var csrf = document.body.dataset.adminCsrf;
      if (!ip || !csrf) return;
      var base = (document.body.dataset.adminBase || '/admin').replace(/\/$/, '');
      var form = document.createElement('form');
      form.method = 'post';
      form.action = base + '/traffic-policy';
      var fields = {
        csrf: csrf,
        action: 'block-ip',
        ip: ip,
        returnTo: '/admin' + location.pathname.slice(base.length) + location.search,
      };
      Object.keys(fields).forEach(function (key) {
        var input = document.createElement('input');
        input.type = 'hidden';
        input.name = key;
        input.value = fields[key];
        form.appendChild(input);
      });
      document.body.appendChild(form);
      form.submit();
    }, true);
    addAction('关闭', 'close', function () { closeMenu(true); });
    menu.appendChild(feedback);
    document.body.appendChild(menu);
    return menu;
  }

  document.addEventListener('click', function (event) {
    if (!(event.target instanceof Element)) return;
    if (menu && menu.contains(event.target)) return;
    var next = event.target.closest('button[data-ban-ip]');
    if (next === trigger) {
      closeMenu(true);
      return;
    }
    closeMenu(false);
    if (!next || !next.dataset.banIp) return;
    var el = ensureMenu();
    trigger = next;
    trigger.setAttribute('aria-expanded', 'true');
    el.querySelector('.ip-ctx-head').textContent = trigger.dataset.banIp;
    el.querySelector('.ip-ctx-feedback').textContent = '';
    el.hidden = false;
    positionMenu();
    if (trigger) el.querySelector('button').focus({ preventScroll: true });
  });
  document.addEventListener('keydown', function (event) {
    if (trigger && event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    }
  });
  window.addEventListener('scroll', positionMenu, true);
  window.addEventListener('resize', positionMenu);
})();
