export {};

const root = document.querySelector('[data-search-page]');
const input = root?.querySelector('input[name="q"]');
const form = root?.querySelector('[data-page-search-form]');
const liveStatus = root?.querySelector('[data-page-search-status]');
const error = root?.querySelector('[data-page-search-error]');

if (root && input instanceof HTMLInputElement && form instanceof HTMLFormElement && liveStatus && error instanceof HTMLElement) {
  const readQuery = () => input.value.trim().slice(0, 100);
  const searchUrl = (value) => {
    const url = new URL(form.action);
    if (value) url.searchParams.set('q', value);
    return url;
  };
  let renderedQuery = readQuery();
  let controller;
  let timer;
  let historyTimer;
  let composing = false;
  const historyKey = 'melos:search-history';
  const historyPanel = root.querySelector('[data-search-history]');
  const historyList = root.querySelector('[data-search-history-list]');
  let recent = [];
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || '[]');
    if (Array.isArray(saved)) recent = saved.filter((term) => typeof term === 'string' && term.trim() && term.length <= 100).slice(0, 12);
  } catch {
    // Storage can be unavailable in private browsing or under browser policies.
  }

  const renderHistory = () => {
    historyPanel.hidden = recent.length === 0;
    historyList.replaceChildren(...recent.map((term) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = searchUrl(term).href;
      link.textContent = term;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `删除搜索记录：${term}`);
      remove.addEventListener('click', () => {
        const index = recent.indexOf(term);
        saveHistory(recent.filter((entry) => entry !== term));
        (historyList.children[Math.min(index, recent.length - 1)]?.querySelector('button') || input).focus();
      });
      item.append(link, remove);
      return item;
    }));
  };

  const saveHistory = (entries) => {
    recent = entries;
    try { localStorage.setItem(historyKey, JSON.stringify(entries)); } catch {}
    renderHistory();
  };

  const remember = (value) => {
    if (!value) return;
    saveHistory([value, ...recent.filter((term) => term.toLowerCase() !== value.toLowerCase())].slice(0, 12));
  };

  root.querySelector('[data-clear-search-history]').addEventListener('click', () => {
    saveHistory([]);
    input.focus();
  });
  if (renderedQuery && !new URL(location.href).searchParams.has('p')) remember(renderedQuery);
  else renderHistory();
  form.addEventListener('submit', () => window.clearTimeout(historyTimer));

  const shuffle = root.querySelector('[data-shuffle-posts]');
  const shuffleStatus = root.querySelector('[data-shuffle-status]');
  if (shuffle instanceof HTMLButtonElement && shuffleStatus) {
    shuffle.disabled = false;
    shuffle.addEventListener('click', async () => {
      const current = root.querySelector('[data-search-recommendations]');
      if (!current) return;
      const nextUrl = searchUrl('');
      nextUrl.searchParams.set('view', 'recommendations');
      nextUrl.searchParams.set('exclude', [...current.children].map((item) => item.dataset.recommendedPost).join(','));
      shuffle.disabled = true;
      shuffleStatus.textContent = '';
      try {
        const response = await fetch(nextUrl);
        if (!response.ok) throw new Error('Recommendations request failed');
        const fragment = new DOMParser().parseFromString(await response.text(), 'text/html');
        const next = fragment.querySelector('[data-search-recommendations]');
        if (!next?.children.length) throw new Error('Recommendations missing');
        current.replaceWith(next);
        shuffleStatus.textContent = '已更换推荐文章';
      } catch {
        shuffleStatus.textContent = '暂时无法更换推荐，请重试';
      } finally {
        shuffle.disabled = false;
      }
    });
  }

  const update = async (value, signal) => {
    const url = searchUrl(value);
    const fragmentUrl = new URL(url);
    fragmentUrl.searchParams.set('view', 'results');
    try {
      const response = await fetch(fragmentUrl, { signal });
      if (!response.ok) throw new Error('Search request failed');
      const fragment = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = fragment.querySelector('[data-search-results]');
      const current = root.querySelector('[data-search-results]');
      if (!(next instanceof HTMLElement) || !current) throw new Error('Search results missing');
      if (signal.aborted || composing || readQuery() !== value) return;
      current.replaceWith(next);
      renderedQuery = value;
      historyTimer = window.setTimeout(() => {
        remember(value);
        document.dispatchEvent(new CustomEvent('melos:search', { detail: value }));
      }, 700);
      history.replaceState(history.state, '', url);
      liveStatus.textContent = `找到 ${next.dataset.searchResults} 条结果`;
    } catch {
      if (!signal.aborted && readQuery() === value) {
        error.hidden = false;
        liveStatus.textContent = '即时搜索暂时不可用';
      }
    }
  };

  const queueSearch = () => {
    window.clearTimeout(timer);
    window.clearTimeout(historyTimer);
    controller?.abort();
    error.hidden = true;
    const value = readQuery();
    const current = root.querySelector('[data-search-results]');
    if (!value) {
      if (current instanceof HTMLElement) current.hidden = true;
      renderedQuery = '';
      liveStatus.textContent = '';
      history.replaceState(history.state, '', searchUrl(''));
      return;
    }
    if (current instanceof HTMLElement) current.hidden = value !== renderedQuery;
    if (value === renderedQuery) {
      liveStatus.textContent = `找到 ${current?.dataset.searchResults ?? 0} 条结果`;
      return;
    }
    liveStatus.textContent = '正在搜索';
    const request = new AbortController();
    controller = request;
    timer = window.setTimeout(() => void update(value, request.signal), 220);
  };

  input.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing)) queueSearch();
  });
  input.addEventListener('compositionstart', () => {
    composing = true;
    window.clearTimeout(timer);
    window.clearTimeout(historyTimer);
    controller?.abort();
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    queueSearch();
  });
}
