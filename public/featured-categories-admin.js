// 后台「首页推荐分类 / 专题介绍」多行卡片编辑器（严格遵守 CSP script-src 'self'）。
(function () {
  var root = document.querySelector('[data-fc-editor]');
  if (!root) return;
  var list = root.querySelector('[data-fc-list]');
  var addBtn = root.querySelector('[data-fc-add]');
  var tmpl = document.getElementById('fc-row-template');
  var emptyHint = root.querySelector('[data-fc-empty]');
  if (!list || !addBtn || !(tmpl instanceof HTMLTemplateElement)) return;

  function syncState() {
    var rows = list.querySelectorAll('[data-fc-row]');
    if (emptyHint) emptyHint.hidden = rows.length > 0;
    addBtn.disabled = rows.length >= 12;
  }

  var defaultBanner = root.getAttribute('data-default-banner') || '/melos-brand/cover-placeholder.svg';

  function updateThumb(row) {
    var input = row.querySelector('input[name="fc_banner"]');
    var img = row.querySelector('[data-fc-thumb]');
    if (!(input instanceof HTMLInputElement) || !(img instanceof HTMLImageElement)) return;
    var val = input.value.trim();
    img.src = /^https?:\/\//i.test(val) ? val : defaultBanner;
    img.hidden = false;
  }

  addBtn.addEventListener('click', function () {
    if (list.querySelectorAll('[data-fc-row]').length >= 12) return;
    var frag = tmpl.content.cloneNode(true);
    list.appendChild(frag);
    syncState();
    var rows = list.querySelectorAll('[data-fc-row]');
    var last = rows[rows.length - 1];
    var focusEl = last ? last.querySelector('input[name="fc_name"]') : null;
    if (focusEl instanceof HTMLElement) focusEl.focus();
  });

  list.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    var btn = target.closest('[data-fc-action]');
    if (!btn) return;
    var row = btn.closest('[data-fc-row]');
    if (!row) return;
    var action = btn.getAttribute('data-fc-action');
    if (action === 'remove') {
      row.remove();
      syncState();
    } else if (action === 'up' && row.previousElementSibling) {
      list.insertBefore(row, row.previousElementSibling);
    } else if (action === 'down' && row.nextElementSibling) {
      list.insertBefore(row.nextElementSibling, row);
    }
  });

  list.addEventListener('input', function (e) {
    var target = e.target;
    if (!(target instanceof HTMLInputElement) || target.name !== 'fc_banner') return;
    var row = target.closest('[data-fc-row]');
    if (row) updateThumb(row);
  });

  list.querySelectorAll('[data-fc-row]').forEach(updateThumb);
  syncState();
})();
