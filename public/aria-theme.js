// Melos Aria 主题交互：亮暗模式、阅读进度条、代码块复制/折叠、人生倒计时、外链与目录高亮。
(function () {
  var STORAGE_KEY = 'melos_aria_mode';
  var LEGACY_KEY = 'melos_joe_mode';
  var root = document.documentElement;
  var body = document.body;
  var favicon = document.querySelector('link[rel="icon"][data-favicon-dark]');

  function applyMode(mode) {
    if (mode === 'dark') {
      root.setAttribute('data-mode', 'dark');
    } else {
      root.removeAttribute('data-mode');
    }
    if (favicon) {
      var icon = mode === 'dark' ? favicon.dataset.faviconDark : favicon.dataset.faviconLight;
      if (favicon.getAttribute('href') !== icon) favicon.setAttribute('href', icon);
    }
    var btns = document.querySelectorAll('[data-aria-mode-toggle]');
    btns.forEach(function (btn) {
      btn.setAttribute('aria-label', mode === 'dark' ? '切换浅色模式' : '切换暗黑模式');
      btn.setAttribute('title', mode === 'dark' ? '切换浅色模式' : '切换暗黑模式');
    });
  }

  var saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
  } catch (e) {}
  var defaultMode = body ? body.getAttribute('data-color-mode') : 'auto';
  if (saved === 'dark' || saved === 'light') {
    applyMode(saved);
  } else if (defaultMode === 'dark' || defaultMode === 'light') {
    applyMode(defaultMode);
  } else if (window.matchMedia) {
    var systemMode = window.matchMedia('(prefers-color-scheme: dark)');
    applyMode(systemMode.matches ? 'dark' : 'light');
    systemMode.addEventListener('change', function (event) {
      if (!saved) applyMode(event.matches ? 'dark' : 'light');
    });
  }

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    if (target.closest('[data-aria-mode-toggle]')) {
      var next = root.getAttribute('data-mode') === 'dark' ? 'light' : 'dark';
      applyMode(next);
      saved = next;
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch (err) {}
      return;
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
