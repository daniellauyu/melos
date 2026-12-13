(function () {
  // ---------- 2. 顶栏 & Cmd/Ctrl+K 站内快捷搜索 ----------
  var searchDialog = document.getElementById('melos-search-dialog');
  if (searchDialog instanceof HTMLDialogElement) {
    var searchInput = searchDialog.querySelector('[data-search-input]');
    var searchList = searchDialog.querySelector('[data-search-results]');
    var searchStatus = searchDialog.querySelector('[data-search-status]');
    var searchAllLink = searchDialog.querySelector('[data-search-all]');
    var searchClose = searchDialog.querySelector('[data-search-close]');
    var cachedItems = null;
    var activeIdx = -1;
    var loading = false;
    var retry = searchDialog.querySelector('[data-search-retry]');
    function trackSearch() {
      document.dispatchEvent(new CustomEvent('melos:search', { detail: searchInput.value.trim() }));
    }

    var kindLabel = { post: '文章', moment: '动态', page: '页面' };

    var loadIndex = async function () {
      if (cachedItems) return cachedItems;
      if (loading) return null;
      loading = true;
      if (retry) retry.hidden = true;
      if (searchStatus) searchStatus.textContent = '正在加载索引…';
      try {
        var res = await fetch('/browse/search.json');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var data = await res.json();
        if (!Array.isArray(data.items)) throw new Error('invalid index');
        cachedItems = data.items;
        return cachedItems;
      } catch (_) {
        if (searchStatus) searchStatus.textContent = '索引加载失败，请重试';
        if (retry) retry.hidden = false;
        return null;
      } finally {
        loading = false;
      }
    };

    var updateSelection = function () {
      if (!searchList) return;
      var links = searchList.querySelectorAll('a');
      links.forEach(function (a, i) {
        a.classList.toggle('is-active', i === activeIdx);
        if (i === activeIdx) a.scrollIntoView({ block: 'nearest' });
      });
    };

    var renderSearch = function (query) {
      if (!searchList || !cachedItems) return;
      var q = query.trim();
      var needle = q.toLowerCase();
      if (searchAllLink instanceof HTMLAnchorElement) {
        searchAllLink.href = q ? '/search?q=' + encodeURIComponent(q) : '/search';
      }
      var list = cachedItems || [];
      var matches = !needle
        ? list.slice(0, 8)
        : list.filter(function (item) {
            return (
              (item.title && item.title.toLowerCase().indexOf(needle) !== -1) ||
              (item.description && item.description.toLowerCase().indexOf(needle) !== -1) ||
              (item.tags && item.tags.some(function (t) { return t.toLowerCase().indexOf(needle) !== -1; })) ||
              (item.categories && item.categories.some(function (c) { return c.toLowerCase().indexOf(needle) !== -1; }))
            );
          });

      searchList.textContent = '';
      activeIdx = matches.length ? 0 : -1;
      if (searchStatus) {
        searchStatus.textContent = !needle
          ? '最新内容（共索引 ' + list.length + ' 篇，输入关键词即时筛选）'
          : matches.length
            ? '找到 ' + matches.length + ' 条匹配结果' + (matches.length > 12 ? '，显示前 12 条' : '')
            : '没有找到包含「' + q + '」的内容';
      }
      matches.slice(0, 12).forEach(function (item, idx) {
        var li = document.createElement('li');
        var a = document.createElement('a');
        a.href = item.href;
        if (idx === 0) a.className = 'is-active';
        var top = document.createElement('div');
        top.className = 'search-item-head';
        var titleEl = document.createElement('strong');
        titleEl.textContent = item.title;
        var badge = document.createElement('span');
        badge.className = 'search-item-kind';
        badge.textContent = kindLabel[item.kind] || '内容';
        top.appendChild(titleEl);
        top.appendChild(badge);
        a.appendChild(top);
        if (item.description) {
          var desc = document.createElement('p');
          desc.textContent = item.description;
          a.appendChild(desc);
        }
        li.appendChild(a);
        searchList.appendChild(li);
      });
    };

    var openSearch = function () {
      if (!searchDialog.open) searchDialog.showModal();
      loadIndex().then(function (items) {
        if (!items) return;
        renderSearch(searchInput instanceof HTMLInputElement ? searchInput.value : '');
      });
      if (searchInput instanceof HTMLInputElement) {
        searchInput.focus();
        searchInput.select();
      }
    };

    retry?.addEventListener('click', openSearch);

    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-search-open]')) {
        openSearch();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        var tag = document.activeElement ? document.activeElement.tagName : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || (document.activeElement && document.activeElement.isContentEditable)) {
          if (!searchDialog.contains(document.activeElement)) return;
        }
        e.preventDefault();
        if (searchDialog.open) searchDialog.close();
        else openSearch();
      }
    });

    if (searchInput instanceof HTMLInputElement) {
      searchInput.addEventListener('input', function () {
        renderSearch(searchInput.value);
      });
      searchList?.addEventListener('click', function (event) {
        if (event.target instanceof Element && event.target.closest('a')) trackSearch();
      });
      searchInput.addEventListener('keydown', function (e) {
        if (e.isComposing || e.keyCode === 229 || !searchList) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          searchDialog.close();
          return;
        }
        var links = searchList.querySelectorAll('a');
        if (!links.length) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeIdx = (activeIdx + 1) % links.length;
          updateSelection();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeIdx = (activeIdx - 1 + links.length) % links.length;
          updateSelection();
        } else if (e.key === 'Enter' && activeIdx >= 0 && links[activeIdx]) {
          e.preventDefault();
          trackSearch();
          window.location.href = links[activeIdx].href;
        }
      });
    }
    if (searchClose) searchClose.addEventListener('click', function () { searchDialog.close(); });
    searchDialog.addEventListener('click', function (e) {
      if (e.target === searchDialog) searchDialog.close();
    });
  }
})();
