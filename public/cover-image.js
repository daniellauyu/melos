(() => {
  function recover(image) {
    if (!(image instanceof HTMLImageElement) || !image.dataset.coverFallback) return;
    const fallback = image.dataset.coverDefault || image.dataset.coverFallback;
    if (image.dataset.coverDefault) delete image.dataset.coverDefault;
    else delete image.dataset.coverFallback;
    image.alt = '';
    image.src = fallback;
  }

  document.addEventListener('error', (event) => recover(event.target), true);
  for (const image of document.querySelectorAll('img[data-cover-fallback]')) {
    if (image.complete && !image.naturalWidth) recover(image);
  }
})();
