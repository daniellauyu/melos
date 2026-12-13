(() => {
  const panel = document.querySelector('#runtime-log');
  const toggle = document.querySelector('#log-refresh-toggle');
  if (!panel || !toggle) return;
  let timer;
  let inFlight = false;
  const refresh = async () => {
    if (inFlight || document.hidden) return;
    inFlight = true;
    try {
      const response = await fetch(`${document.body.dataset.adminBase}/logs.txt?limit=${encodeURIComponent(panel.dataset.limit)}&level=${encodeURIComponent(panel.dataset.level)}`, { cache: 'no-store' });
      if (response.ok && !response.redirected) panel.textContent = (await response.text()) || '暂无记录。';
    } catch {
      // Preserve the last available log view.
    } finally {
      inFlight = false;
    }
  };
  toggle.addEventListener('click', () => {
    if (timer) { clearInterval(timer); timer = undefined; }
    else { void refresh(); timer = setInterval(refresh, 5000); }
    toggle.querySelector('[data-button-label]').textContent = timer ? '暂停自动刷新' : '开启自动刷新';
    toggle.querySelector('use').setAttribute('href', timer ? '/admin-icons.svg#pause' : '/admin-icons.svg#play');
    toggle.setAttribute('aria-pressed', String(Boolean(timer)));
  });
})();
