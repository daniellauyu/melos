// 博客写作活跃度与访问热度热力图交互：悬停方格更新当日详情（严格遵守 CSP script-src 'self'）。
(function () {
  if (window.__melosHeatmapLoaded) return;
  window.__melosHeatmapLoaded = true;

  document.addEventListener('pointerover', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;
    var cell = target.closest('[data-hm-cell]');
    if (!cell) return;
    var root = cell.closest('[data-heatmap]');
    var detail = root ? root.querySelector('[data-hm-detail]') : null;
    if (!root || !detail) return;
    var tip = cell.dataset.tip;
    if (tip) detail.textContent = tip;
  });
})();
