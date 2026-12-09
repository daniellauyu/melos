// Melos 后台凭证管理和命令行指引交互脚本（严格遵守 CSP script-src 'self'）。
(function () {
  // 1. 浏览器登录授权完成后自动回调本机 CLI
  var callback = document.querySelector('[data-cli-callback]');
  if (callback instanceof HTMLAnchorElement) {
    window.location.replace(callback.href);
    return;
  }

  // 2. 弹窗控制（创建个人 Token / 设备码授权）
  function openDialog(id) {
    var dlg = document.getElementById(id);
    if (!(dlg instanceof HTMLDialogElement)) return;
    if (!dlg.open) dlg.showModal();
    var first = dlg.querySelector('input:not([type="hidden"]), select');
    if (first instanceof HTMLElement) first.focus();
  }

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var openBtn = target.closest('[data-cli-open-dialog]');
    if (openBtn) {
      var dlgId = openBtn.getAttribute('data-cli-open-dialog');
      if (dlgId) openDialog(dlgId);
      return;
    }

    var closeBtn = target.closest('[data-cli-close-dialog]');
    if (closeBtn) {
      var dlg = closeBtn.closest('dialog');
      if (dlg instanceof HTMLDialogElement && dlg.open) dlg.close();
      return;
    }

    // 3. 分段选项卡（安装方式 / MCP 客户端）
    var tabBtn = target.closest('[data-cli-tabs] [role="tab"]');
    if (tabBtn) {
      var groupEl = tabBtn.closest('[data-cli-tabs]');
      var group = groupEl ? groupEl.getAttribute('data-cli-tabs') : '';
      var key = tabBtn.getAttribute('data-k');
      if (group && key) {
        groupEl.querySelectorAll('[role="tab"]').forEach(function (btn) {
          btn.setAttribute('aria-selected', String(btn.getAttribute('data-k') === key));
        });
        document.querySelectorAll('[data-cli-pane="' + group + '"]').forEach(function (pane) {
          if (pane instanceof HTMLElement) {
            pane.hidden = pane.getAttribute('data-k') !== key;
          }
        });
      }
      return;
    }

    // 点击弹窗遮罩关闭
    if (target instanceof HTMLDialogElement && target.classList.contains('cli-dialog') && target.open) {
      var rect = target.getBoundingClientRect();
      var inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) target.close();
    }
  });

  // 4. 权限单选段提示同步（read / publish / manage）
  document.addEventListener('change', function (e) {
    var target = e.target;
    if (!(target instanceof HTMLInputElement) || target.type !== 'radio') return;
    var seg = target.closest('[data-scope-seg]');
    if (!seg) return;
    var hintId = seg.getAttribute('data-scope-hint');
    var hintEl = hintId ? document.getElementById(hintId) : null;
    var label = target.closest('label');
    var text = label ? label.getAttribute('data-hint') : '';
    if (hintEl && text) hintEl.textContent = text;
  });

  // 若服务端校验失败需要重新打开指定弹窗
  var autoOpen = document.querySelector('[data-cli-auto-open]');
  if (autoOpen) {
    var targetId = autoOpen.getAttribute('data-cli-auto-open');
    if (targetId) openDialog(targetId);
  }

  // 5. 左侧分区导航滚动高亮（仿 Berth 吸顶目录）
  var navLinks = Array.prototype.slice.call(document.querySelectorAll('[data-cli-nav] a[href^="#"]'));
  if (navLinks.length > 0) {
    var sections = navLinks.map(function (a) {
      var id = (a.getAttribute('href') || '').slice(1);
      return id ? document.getElementById(id) : null;
    });
    var updateSpy = function () {
      var active = sections[0];
      sections.forEach(function (sec) {
        if (sec && sec.getBoundingClientRect().top <= 136) active = sec;
      });
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8) {
        for (var i = sections.length - 1; i >= 0; i--) {
          if (sections[i]) {
            active = sections[i];
            break;
          }
        }
      }
      navLinks.forEach(function (a) {
        var on = Boolean(active && a.getAttribute('href') === '#' + active.id);
        a.classList.toggle('is-active', on);
      });
    };
    window.addEventListener('scroll', updateSpy, { passive: true });
    updateSpy();
  }
})();
