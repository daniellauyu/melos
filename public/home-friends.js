document.querySelectorAll('.home-friends').forEach((section) => {
  section.querySelectorAll('[data-friend-avatar]').forEach((image) => {
    const show = () => { image.dataset.visible = ''; };
    if (image.complete && image.naturalWidth) show();
    else image.addEventListener('load', show, { once: true });
  });
  if (section.dataset.autoScroll !== 'true') return;
  const list = section.querySelector('.friend-cards');
  const button = section.querySelector('button');
  if (!list || !button) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const mouse = matchMedia('(hover: hover)');
  let paused = false;
  let touching = false;
  let timer;
  const refresh = () => {
    window.clearInterval(timer);
    const columns = Number(getComputedStyle(list).getPropertyValue('--columns'));
    const sliding = !motion.matches && list.scrollWidth > list.clientWidth + 1;
    button.hidden = !sliding;
    if (!sliding || paused) return;
    timer = window.setInterval(() => {
      if (document.hidden || touching || section.matches(':focus-within') || (mouse.matches && section.matches(':hover'))) return;
      const rect = list.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight) return;
      const step = (rect.width + 12) / columns;
      const next = Math.round(list.scrollLeft / step) + 1;
      list.scrollTo({ left: next * step > list.scrollWidth - list.clientWidth + 1 ? 0 : next * step, behavior: 'smooth' });
    }, 4500);
  };
  button.addEventListener('click', () => {
    paused = !paused;
    button.textContent = paused ? '继续滚动' : '暂停滚动';
    refresh();
  });
  list.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  for (const type of ['touchend', 'touchcancel']) {
    list.addEventListener(type, ({ touches }) => { touching = touches.length > 0; }, { passive: true });
  }
  motion.addEventListener('change', refresh);
  if ('ResizeObserver' in window) new ResizeObserver(refresh).observe(list);
  else window.addEventListener('resize', refresh, { passive: true });
  refresh();
});
