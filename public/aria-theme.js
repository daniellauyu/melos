// Melos Aria 主题交互：日间/夜间/跟随系统三态菜单、阅读进度条、代码块复制/折叠、人生倒计时、外链与目录高亮。
(function () {
  var STORAGE_KEY = 'melos_aria_mode';
  var LEGACY_KEY = 'melos_joe_mode';
  var root = document.documentElement;
  var body = document.body;
  var favicon = document.querySelector('link[rel="icon"][data-favicon-dark]');
  var systemQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readSavedPref() {
    try {
      var val = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
      if (val === 'auto' || val === 'light' || val === 'dark') return val;
    } catch (_) {}
    return null;
  }

  function defaultPref() {
    var attr = (body && body.getAttribute('data-color-mode')) || root.getAttribute('data-color-mode') || 'auto';
    return attr === 'light' || attr === 'dark' ? attr : 'auto';
  }

  function resolveEffective(pref) {
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    return systemQuery && systemQuery.matches ? 'dark' : 'light';
  }

  function modeLabel(pref, effective) {
    if (pref === 'auto') {
      return '外观模式：跟随系统（当前' + (effective === 'dark' ? '夜间' : '日间') + '）';
    }
    return pref === 'dark' ? '外观模式：夜间模式' : '外观模式：日间模式';
  }

  var currentPref = readSavedPref() || defaultPref();

  function applyPref(pref) {
    currentPref = pref === 'light' || pref === 'dark' ? pref : 'auto';
    var effective = resolveEffective(currentPref);

    root.setAttribute('data-mode-pref', currentPref);
    if (effective === 'dark') {
      root.setAttribute('data-mode', 'dark');
    } else {
      root.removeAttribute('data-mode');
    }
    root.style.colorScheme = effective;

    if (favicon) {
      var icon = effective === 'dark' ? favicon.dataset.faviconDark : favicon.dataset.faviconLight;
      if (icon && favicon.getAttribute('href') !== icon) favicon.setAttribute('href', icon);
    }

    var label = modeLabel(currentPref, effective);
    document.querySelectorAll('[data-aria-mode-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    });
    document.querySelectorAll('[data-aria-mode-option]').forEach(function (opt) {
      var active = opt.getAttribute('data-aria-mode-option') === currentPref;
      opt.classList.toggle('is-active', active);
      opt.setAttribute('aria-checked', String(active));
    });
  }

  function closeAllModeMenus(restoreFocus) {
    document.querySelectorAll('[data-aria-mode-picker]').forEach(function (picker) {
      var menu = picker.querySelector('[data-aria-mode-menu]');
      var trigger = picker.querySelector('[data-aria-mode-toggle]');
      var wasOpen = Boolean(menu && !menu.hidden);
      if (menu) menu.hidden = true;
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreFocus && wasOpen && trigger instanceof HTMLElement) trigger.focus();
      }
      picker.classList.remove('is-open');
    });
  }

  function openModeMenu(picker) {
    closeAllModeMenus(false);
    var menu = picker.querySelector('[data-aria-mode-menu]');
    var trigger = picker.querySelector('[data-aria-mode-toggle]');
    if (!menu || !trigger) return;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    picker.classList.add('is-open');
  }

  applyPref(currentPref);

  if (systemQuery && typeof systemQuery.addEventListener === 'function') {
    systemQuery.addEventListener('change', function () {
      if (currentPref === 'auto') applyPref('auto');
    });
  }

  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY || event.key === LEGACY_KEY) {
      applyPref(readSavedPref() || defaultPref());
    }
  });

  document.addEventListener('keydown', function (e) {
    var openPicker = document.querySelector('[data-aria-mode-picker].is-open');
    if (!openPicker) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAllModeMenus(true);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      var items = Array.prototype.slice.call(openPicker.querySelectorAll('[data-aria-mode-option]'));
      if (!items.length) return;
      e.preventDefault();
      var idx = items.indexOf(document.activeElement);
      var nextIdx = 0;
      if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      else if (e.key === 'ArrowDown') nextIdx = idx >= 0 ? (idx + 1) % items.length : 0;
      else if (e.key === 'ArrowUp') nextIdx = idx >= 0 ? (idx - 1 + items.length) % items.length : items.length - 1;
      if (items[nextIdx] instanceof HTMLElement) items[nextIdx].focus();
    }
  });

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var optBtn = target.closest('[data-aria-mode-option]');
    if (optBtn) {
      var next = optBtn.getAttribute('data-aria-mode-option') || 'auto';
      applyPref(next);
      try {
        localStorage.setItem(STORAGE_KEY, currentPref);
        localStorage.removeItem(LEGACY_KEY);
      } catch (_) {}
      closeAllModeMenus(true);
      return;
    }

    var toggleBtn = target.closest('[data-aria-mode-toggle]');
    if (toggleBtn) {
      var picker = toggleBtn.closest('[data-aria-mode-picker]');
      if (picker) {
        if (picker.classList.contains('is-open')) {
          closeAllModeMenus(false);
        } else {
          openModeMenu(picker);
        }
      }
      return;
    }

    if (!target.closest('[data-aria-mode-picker]')) {
      closeAllModeMenus(false);
    }

    if (target.closest('[data-aria-back-top]')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    var copyBtn = target.closest('.aria-copy-code');
    if (copyBtn instanceof HTMLButtonElement) {
      var pre = copyBtn.closest('pre');
      var code = pre ? pre.querySelector('code') : null;
      var text = code ? code.textContent || '' : '';
      if (text && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          copyBtn.textContent = '已复制';
          setTimeout(function () {
            copyBtn.textContent = '复制';
          }, 1600);
        }).catch(function () {});
      }
      return;
    }

    var expandBtn = target.closest('.aria-expand-code');
    if (expandBtn instanceof HTMLButtonElement) {
      var block = expandBtn.closest('pre');
      if (block) {
        block.classList.remove('is-collapsed');
        block.style.maxHeight = '';
        expandBtn.remove();
      }
    }
  });

  // 按站点配置决定是否注入代码块复制按钮
  if (!body || body.getAttribute('data-code-copy') !== '0') {
    document.querySelectorAll('.prose pre').forEach(function (pre) {
      if (pre.querySelector('.aria-copy-code')) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aria-copy-code';
      btn.textContent = '复制';
      pre.appendChild(btn);
    });
  }

  // 按配置自动折叠超长代码块
  var collapseMax = Number(body ? body.getAttribute('data-cb-collapse') || '0' : '0');
  if (collapseMax > 0) {
    document.querySelectorAll('.prose pre').forEach(function (pre) {
      if (pre.scrollHeight > collapseMax + 40) {
        pre.classList.add('is-collapsed');
        pre.style.maxHeight = collapseMax + 'px';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'aria-expand-code';
        btn.textContent = '展开全部代码';
        pre.appendChild(btn);
      }
    });
  }

  // 按站点配置决定正文外链是否新标签打开
  if (body && body.getAttribute('data-link-blank') === '1') {
    document.querySelectorAll('.prose a[href^="http://"], .prose a[href^="https://"]').forEach(function (a) {
      a.setAttribute('target', '_blank');
    });
  }

  // 顶部阅读进度条与返回顶部按钮
  var progressBar = document.getElementById('aria-progress-bar');
  var backTop = document.querySelector('[data-aria-back-top]');
  var updateScroll = function () {
    var scrollTop = window.scrollY || 0;
    if (backTop) {
      if (scrollTop > 240) backTop.classList.remove('is-hidden');
      else backTop.classList.add('is-hidden');
    }
    if (progressBar) {
      var total = document.documentElement.scrollHeight - window.innerHeight;
      var pct = total > 0 ? Math.min(100, Math.max(0, (scrollTop / total) * 100)) : 0;
      progressBar.style.width = pct.toFixed(1) + '%';
    }
  };
  if (progressBar || backTop) {
    window.addEventListener('scroll', updateScroll, { passive: true });
    updateScroll();
  }

  // 人生倒计时卡片
  var lifeList = document.getElementById('aria-life-list');
  if (lifeList) {
    var now = new Date();
    var dayPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
    var weekDay = (now.getDay() + 6) % 7;
    var weekPct = ((weekDay + dayPct / 100) / 7) * 100;
    var daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    var monthPct = ((now.getDate() - 1 + dayPct / 100) / daysInMonth) * 100;
    var yearStart = new Date(now.getFullYear(), 0, 1).getTime();
    var yearEnd = new Date(now.getFullYear() + 1, 0, 1).getTime();
    var yearPct = ((now.getTime() - yearStart) / (yearEnd - yearStart)) * 100;
    var rows = [
      { label: '今日已过', pct: dayPct },
      { label: '本周已过', pct: weekPct },
      { label: '本月已过', pct: monthPct },
      { label: '今年已过', pct: yearPct },
    ];
    rows.forEach(function (r) {
      var wrap = document.createElement('div');
      var head = document.createElement('div');
      head.className = 'life-item-head';
      var s1 = document.createElement('span');
      s1.textContent = r.label;
      var s2 = document.createElement('span');
      s2.textContent = r.pct.toFixed(0) + '%';
      head.appendChild(s1);
      head.appendChild(s2);
      var bar = document.createElement('div');
      bar.className = 'life-bar';
      var fill = document.createElement('div');
      fill.className = 'life-bar-fill';
      fill.style.width = Math.min(100, Math.max(2, r.pct)).toFixed(1) + '%';
      bar.appendChild(fill);
      wrap.appendChild(head);
      wrap.appendChild(bar);
      lifeList.appendChild(wrap);
    });
  }

  // 页脚实时建站运行时间（天 / 时 / 分 / 秒，优先按站点配置时区计算）
  var runtimeEl = document.querySelector('[data-aria-runtime]');
  if (runtimeEl) {
    var startRaw = runtimeEl.getAttribute('data-aria-runtime') || '';
    var tz = runtimeEl.getAttribute('data-aria-timezone') || '';
    var startUtcMs = Date.parse(startRaw + 'T00:00:00Z');
    var getSiteNowUtcMs = function () {
      if (tz && typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
        try {
          var parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }).formatToParts(new Date());
          var get = function (type) {
            var p = parts.find(function (item) { return item.type === type; });
            return Number(p ? p.value : 0);
          };
          return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
        } catch {
          // 回退本地时间
        }
      }
      var local = new Date();
      return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds());
    };
    if (!isNaN(startUtcMs)) {
      var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
      var renderRuntime = function () {
        var diff = Math.max(0, Math.floor((getSiteNowUtcMs() - startUtcMs) / 1000));
        var days = Math.floor(diff / 86400);
        var hours = Math.floor((diff % 86400) / 3600);
        var mins = Math.floor((diff % 3600) / 60);
        var secs = diff % 60;
        var parts = [
          [String(days), ' 天 '],
          [pad2(hours), ' 时 '],
          [pad2(mins), ' 分 '],
          [pad2(secs), ' 秒'],
        ];
        runtimeEl.textContent = '';
        parts.forEach(function (pair) {
          var strong = document.createElement('strong');
          strong.textContent = pair[0];
          runtimeEl.appendChild(strong);
          runtimeEl.appendChild(document.createTextNode(pair[1]));
        });
      };
      renderRuntime();
      setInterval(renderRuntime, 1000);
    }
  }

  // 目录 TOC 当前章节高亮
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.toc-link'));
  if (tocLinks.length > 0 && 'IntersectionObserver' in window) {
    var map = new Map();
    tocLinks.forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (href.startsWith('#')) {
        var heading = document.getElementById(href.slice(1));
        if (heading) map.set(heading, a);
      }
    });
    if (map.size > 0) {
      var observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              tocLinks.forEach(function (l) {
                l.classList.remove('active');
              });
              var active = map.get(entry.target);
              if (active) active.classList.add('active');
            }
          });
        },
        { rootMargin: '-76px 0px -70% 0px', threshold: 0 },
      );
      map.forEach(function (_a, heading) {
        observer.observe(heading);
      });
    }
  }
})();
