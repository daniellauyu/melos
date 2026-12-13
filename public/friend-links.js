(() => {
  const dialog = document.getElementById('friend-dialog');
  const form = document.querySelector('[data-friend-form]');
  const status = document.querySelector('[data-friend-status]');
  const toast = document.querySelector('[data-friend-toast]');
  if (!toast) return;

  let toastTimer;
  function notify(message) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.dataset.visible = '';
    toastTimer = window.setTimeout(() => {
      delete toast.dataset.visible;
      toast.textContent = '';
    }, 6500);
  }
  if (dialog) {
    document.querySelectorAll('[data-open-friend-dialog]').forEach((button) => {
      button.addEventListener('click', () => dialog.showModal());
    });
  }
  const pause = document.querySelector('[data-friend-hero-pause]');
  if (pause) {
    const hero = pause.closest('.friend-hero');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let paused = false;
    const sync = () => {
      pause.hidden = motion.matches;
      pause.textContent = paused ? '继续动画' : '暂停动画';
      hero.toggleAttribute('data-animate', !motion.matches && !paused && !document.hidden);
    };
    pause.addEventListener('click', () => { paused = !paused; sync(); });
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
  }
  document.querySelectorAll('[data-copy-friend]').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copyFriend);
        notify(`已复制${button.dataset.copyLabel}`);
      } catch {
        notify('复制失败，请选中文字复制。');
      }
    });
  });
  function watchAvatars(root) {
    root.querySelectorAll('[data-friend-avatar], .hero-avatar img').forEach((image) => {
      const show = () => { image.dataset.visible = ''; };
      const hide = () => {
        image.hidden = true;
        const tile = image.closest('.hero-avatar');
        const symbol = tile?.querySelector('[data-tile-symbol]');
        if (symbol) {
          symbol.textContent = symbol.dataset.tileSymbol;
          tile.classList.add('hero-avatar-symbol');
        }
      };
      if (image.complete) {
        if (image.naturalWidth) show();
        else hide();
      } else {
        image.addEventListener('load', show, { once: true });
        image.addEventListener('error', hide, { once: true });
      }
    });
  }
  watchAvatars(document);
  if (!dialog || !form || !status) return;

  const random = document.querySelector('[data-random-friend]');
  let listings = document.querySelector('[data-friend-listings]');

  async function refreshListings() {
    if (!listings) return;
    const response = await fetch(location.pathname, { cache: 'no-store' });
    if (!response.ok) throw new Error('Friend list unavailable');
    const next = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('[data-friend-listings]');
    if (next) {
      listings.replaceWith(next);
      listings = next;
      watchAvatars(next);
      if (random) random.hidden = next.dataset.canRandom !== '1';
    }
  }

  const checkButton = form.querySelector('[data-check-friend]');
  const checkStatus = form.querySelector('[data-check-status]');
  const submit = form.querySelector('button[type=submit]');
  const blogUrl = form.elements.namedItem('url');
  const placement = form.elements.namedItem('placement');
  const backlink = form.elements.namedItem('backlink');
  const checkFields = [blogUrl, placement, backlink];
  const checkBody = () => new URLSearchParams(checkFields.map(({ name, value }) => [name, value]));
  const pageHint = form.querySelector('[data-page-friend-hint]');
  const homeHint = form.querySelector('[data-home-friend-hint]');
  const homepagePattern = new RegExp(form.dataset.homepagePattern, 'iu');
  const homepageMessage = '请输入域名首页（如 https://example.com），域名后只可带一个 /。';
  let pageBacklink = backlink.value;

  function syncBacklink() {
    const isHome = placement.value === 'home';
    if (isHome) {
      if (!backlink.readOnly) pageBacklink = backlink.value;
      backlink.value = blogUrl.value;
    } else if (backlink.readOnly) {
      backlink.value = pageBacklink;
    }
    backlink.readOnly = isHome;
    backlink.required = !isHome;
    backlink.placeholder = isHome ? '随博客地址自动填写' : 'https://example.com/links';
    backlink.setAttribute('aria-describedby', isHome ? homeHint.id : pageHint.id);
    pageHint.hidden = isHome;
    homeHint.hidden = !isHome;
    blogUrl.setCustomValidity(isHome && blogUrl.value && !homepagePattern.test(blogUrl.value) ? homepageMessage : '');
  }

  blogUrl.addEventListener('input', syncBacklink);
  placement.addEventListener('change', syncBacklink);
  window.addEventListener('pageshow', syncBacklink);
  syncBacklink();

  async function send(url, body) {
    const response = await fetch(url, { method: 'POST', headers: { Accept: 'application/json' }, body });
    return response.json();
  }
  checkFields.forEach((field) => field.addEventListener('input', () => { checkStatus.textContent = ''; }));
  checkButton.addEventListener('click', async () => {
    syncBacklink();
    if (!checkFields.every((field) => field.reportValidity())) return;
    const body = checkBody();
    const url = new URL(form.action);
    url.searchParams.set('check', '1');
    checkButton.disabled = submit.disabled = true;
    checkStatus.textContent = '正在检查反链…';
    let message;
    try {
      const result = await send(url, body);
      message = result.message;
    } catch {
      message = '暂时无法检查反链，仍可提交申请。';
    } finally {
      if (body.toString() === checkBody().toString()) checkStatus.textContent = message;
      checkButton.disabled = submit.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    checkButton.disabled = submit.disabled = true;
    status.textContent = '正在检查本站反链…';
    try {
      const result = await send(form.action, new URLSearchParams(new FormData(form)));
      if (['approved', 'pending', 'duplicate'].includes(result.status)) {
        form.reset();
        pageBacklink = '';
        syncBacklink();
        status.textContent = checkStatus.textContent = '';
        dialog.close();
        notify(result.message);
        if (result.status === 'approved') {
          try {
            await refreshListings();
          } catch {
            notify('友链已发布，刷新页面即可查看。');
          }
        }
      } else {
        status.textContent = result.message;
      }
    } catch {
      status.textContent = '暂时无法提交，请稍后重试。';
    } finally {
      checkButton.disabled = submit.disabled = false;
    }
  });
})();
