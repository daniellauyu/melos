(() => {
  for (const root of document.querySelectorAll('[data-home-carousel]')) {
    const track = root.querySelector('.cover-track');
    const controls = root.querySelector('[data-carousel-controls]');
    if (!track || !controls) continue;

    const slides = [...track.children];
    const dots = [...controls.querySelectorAll('[data-carousel-dot]')];
    const indicator = controls.querySelector('[data-carousel-indicator]');
    const prev = controls.querySelector('[data-carousel-prev]');
    const next = controls.querySelector('[data-carousel-next]');
    const counter = controls.querySelector('[data-carousel-current]');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let hovered = false;
    let active = 0;
    let pending;
    let stretch;

    const slideLeft = (index) => slides[index].offsetLeft - slides[0].offsetLeft;
    const visibleIndex = () => slides.reduce((best, _, index) =>
      Math.abs(slideLeft(index) - track.scrollLeft) < Math.abs(slideLeft(best) - track.scrollLeft) ? index : best, 0);

    function sync(index, animate = true) {
      const previous = active;
      active = index;
      slides.forEach((slide, i) => { slide.inert = i !== index; });
      dots.forEach((dot, i) => {
        if (i === index) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
      if (counter) counter.textContent = String(index + 1);
      if (!indicator) return;

      const left = dots[index].offsetLeft + 5;
      const from = indicator.offsetLeft;
      indicator.style.left = `${left}px`;
      stretch?.cancel();
      if (!animate || reduce.matches || root.dataset.variant !== 'droplet' || Math.abs(previous - index) !== 1) return;
      stretch = indicator.animate([
        { left: `${from}px`, width: '16px' },
        { left: `${Math.min(from, left)}px`, width: `${16 + Math.abs(from - left)}px`, offset: .48 },
        { left: `${left}px`, width: '16px' },
      ], { duration: 380, easing: 'ease-in-out' });
    }

    function go(index, instant = false) {
      pending = index;
      sync(index);
      track.scrollTo({ left: slideLeft(index), behavior: instant || reduce.matches ? 'instant' : 'smooth' });
    }

    function move(direction) {
      const index = active + direction;
      const wrap = index < 0 || index >= slides.length;
      go((index + slides.length) % slides.length, wrap);
    }

    prev?.addEventListener('click', () => move(-1));
    next?.addEventListener('click', () => move(1));
    dots.forEach((dot, index) => dot.addEventListener('click', () => {
      if (index !== active) go(index);
    }));

    track.addEventListener('scroll', () => {
      if (pending !== undefined) {
        if (Math.abs(track.scrollLeft - slideLeft(pending)) < 2) pending = undefined;
        else return;
      }
      const visible = visibleIndex();
      if (visible !== active) sync(visible);
    }, { passive: true });
    track.addEventListener('scrollend', () => {
      pending = undefined;
      const visible = visibleIndex();
      if (visible !== active) sync(visible);
    });
    track.addEventListener('pointerdown', () => { pending = undefined; });
    track.addEventListener('wheel', () => { pending = undefined; }, { passive: true });
    root.addEventListener('pointerenter', (event) => { hovered = event.pointerType === 'mouse'; });
    root.addEventListener('pointerleave', () => { hovered = false; });

    const interval = Number(root.dataset.interval);
    if (interval > 0) setInterval(() => {
      if (!reduce.matches && !hovered && !document.hidden && !root.contains(document.activeElement)) move(1);
    }, Math.max(interval, 3) * 1000);
    root.dataset.carouselReady = '';
    controls.hidden = false;
    sync(visibleIndex(), false);
  }
})();
