document.querySelectorAll('[data-footer-friends]').forEach((section) => {
  const track = section.querySelector('[data-friend-scroll]');
  const controls = section.querySelector('[data-friend-scroll-controls]');
  const back = section.querySelector('[data-friend-scroll-back]');
  const next = section.querySelector('[data-friend-scroll-next]');
  const pause = section.querySelector('[data-friend-scroll-pause]');
  const list = track?.querySelector('[data-friend-scroll-list]');
  if (!track || !controls || !back || !next || !pause || !list) return;

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pauseLabel = pause.getAttribute('aria-label');
  let copy;
  let frame = 0;
  let lastTime = 0;
  let position = 0;
  let inView = !('IntersectionObserver' in window);
  let hovering = false;
  let focused = false;
  let manuallyPaused = false;
  let interacting = false;
  let interactionTimer;

  function watchAvatars(row) {
    row.querySelectorAll('img').forEach((image) => {
      const hide = () => { image.hidden = true; };
      image.addEventListener('error', hide, { once: true });
      if (image.complete && !image.naturalWidth) hide();
    });
  }

  function updateEdges() {
    const overflow = track.scrollWidth - track.clientWidth;
    back.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= overflow - 1;
  }

  function updateControls() {
    const overflow = track.scrollWidth - track.clientWidth;
    const scrollable = overflow > 1;
    controls.hidden = !scrollable;
    track.tabIndex = scrollable ? 0 : -1;
    updateEdges();
    pause.hidden = !copy;
    pause.setAttribute('aria-label', manuallyPaused ? pauseLabel.replace('暂停', '继续') : pauseLabel);
    pause.firstElementChild.textContent = manuallyPaused ? '▶' : 'Ⅱ';
  }

  function advance(time) {
    const distance = copy.offsetLeft - list.offsetLeft;
    if (distance > 0 && lastTime) {
      const elapsed = Math.min(time - lastTime, 50);
      position = (position + elapsed * 0.028) % distance;
      track.scrollLeft = position;
    }
    lastTime = time;
    frame = requestAnimationFrame(advance);
  }

  function syncAnimation() {
    const shouldMove = copy && inView && !hovering && !focused && !manuallyPaused && !interacting;
    if (shouldMove && !frame) {
      position = track.scrollLeft;
      lastTime = 0;
      frame = requestAnimationFrame(advance);
    } else if (!shouldMove && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function refresh() {
    const loop = section.dataset.autoScroll !== 'false' && list.offsetWidth > track.clientWidth + 1 && !motion.matches;
    if (loop && !copy) {
      copy = list.cloneNode(true);
      copy.removeAttribute('data-friend-scroll-list');
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('a').forEach((link) => { link.tabIndex = -1; });
      list.after(copy);
      watchAvatars(copy);
    } else if (!loop && copy) {
      copy.remove();
      copy = undefined;
    }
    updateControls();
    syncAnimation();
  }

  function holdForInteraction() {
    interacting = true;
    syncAnimation();
    clearTimeout(interactionTimer);
    interactionTimer = setTimeout(() => {
      interacting = false;
      syncAnimation();
    }, 1200);
  }

  const scrollPage = (direction) => {
    holdForInteraction();
    track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: motion.matches ? 'auto' : 'smooth' });
  };

  track.addEventListener('scroll', updateEdges, { passive: true });
  track.addEventListener('touchstart', holdForInteraction, { passive: true });
  track.addEventListener('touchmove', holdForInteraction, { passive: true });
  track.addEventListener('wheel', holdForInteraction, { passive: true });
  section.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') {
      hovering = true;
      syncAnimation();
    }
  });
  section.addEventListener('pointerleave', () => { hovering = false; syncAnimation(); });
  section.addEventListener('focusin', () => { focused = true; syncAnimation(); });
  section.addEventListener('focusout', (event) => {
    focused = event.relatedTarget instanceof Node && section.contains(event.relatedTarget);
    syncAnimation();
  });
  back.addEventListener('click', () => scrollPage(-1));
  next.addEventListener('click', () => scrollPage(1));
  pause.addEventListener('click', () => {
    manuallyPaused = !manuallyPaused;
    updateControls();
    syncAnimation();
  });

  motion.addEventListener('change', refresh);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(refresh);
    observer.observe(track);
    observer.observe(list);
  } else {
    window.addEventListener('resize', refresh, { passive: true });
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncAnimation();
    });
    observer.observe(track);
  }
  watchAvatars(list);
  refresh();
});
