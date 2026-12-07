(() => {
  for (const root of document.querySelectorAll('[data-home-carousel]')) {
    const track = root.querySelector('ul');
    const slides = [...track.children];
    const controls = root.querySelector('[data-carousel-controls]');
    if (!controls) continue;
    const prev = controls.querySelector('[data-carousel-prev]');
    const next = controls.querySelector('[data-carousel-next]');
    const pause = controls.querySelector('[data-carousel-pause]');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let paused = reduce.matches;
    let hover = false;
    const move = (direction) => {
      const current = slides.reduce((best, slide, index) =>
        Math.abs(slide.offsetLeft - slides[0].offsetLeft - track.scrollLeft) <
          Math.abs(slides[best].offsetLeft - slides[0].offsetLeft - track.scrollLeft) ? index : best, 0);
      const target = slides[(current + direction + slides.length) % slides.length];
      track.scrollTo({ left: target.offsetLeft - slides[0].offsetLeft, behavior: reduce.matches ? 'instant' : 'smooth' });
    };
    const label = () => {
      if (!pause) return;
      pause.textContent = paused ? '继续轮播' : '暂停轮播';
      pause.setAttribute('aria-pressed', String(paused));
    };
    prev.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    pause?.addEventListener('click', () => { paused = !paused; label(); });
    root.addEventListener('pointerenter', () => { hover = true; });
    root.addEventListener('pointerleave', () => { hover = false; });
    reduce.addEventListener('change', (event) => { if (event.matches) { paused = true; label(); } });
    const interval = Number(root.dataset.interval);
    if (interval > 0) setInterval(() => {
      if (!paused && !hover && !document.hidden && !root.contains(document.activeElement)) move(1);
    }, Math.max(interval, 3) * 1000);
    label();
    controls.hidden = false;
  }
})();
