const callback = document.querySelector('[data-cli-callback]');
if (callback instanceof HTMLAnchorElement) window.location.replace(callback.href);
