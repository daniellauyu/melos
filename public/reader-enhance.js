// 前台阅读增强：正文图片灯箱、Cmd/Ctrl+K 快捷搜索、移动端目录抽屉、标题锚点复制、点赞与分享链接（严格遵守 CSP script-src 'self'）。
(function () {
  if (window.__melosReaderEnhanceLoaded) return;
  window.__melosReaderEnhanceLoaded = true;

  // ---------- 0. 轻量全站前台埋点上报（仅在启用访问统计模块时生效，零 PII） ----------
  var analyticsEnabled = document.body && document.body.getAttribute('data-analytics') === '1';
  var track = function (name, label) {
    if (!analyticsEnabled) return;
    var payload = JSON.stringify({
      name: name,
      path: (window.location.pathname || '/').replace(/\/$/, '') || '/',
      label: label ? String(label).trim().slice(0, 60) : '',
    });
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/track', new Blob([payload], { type: 'application/json' }));
        return;
      }
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(function () {});
    } catch (_) {}
  };

  // ---------- 1. 正文 & 相册图片灯箱 ----------
  var lightbox = document.getElementById('melos-lightbox');
  if (lightbox instanceof HTMLDialogElement) {
    var lbImg = lightbox.querySelector('[data-lb-img]');
    var lbCaption = lightbox.querySelector('[data-lb-caption]');
    var lbCounter = lightbox.querySelector('[data-lb-counter]');
    var lbPrev = lightbox.querySelector('[data-lb-prev]');
    var lbNext = lightbox.querySelector('[data-lb-next]');
    var lbClose = lightbox.querySelector('[data-lb-close]');
    var gallery = [];
    var index = 0;

    var renderLightbox = function () {
      var item = gallery[index];
      if (!item || !(lbImg instanceof HTMLImageElement)) return;
      lbImg.src = item.src;
      lbImg.alt = item.alt;
      if (lbCaption) lbCaption.textContent = item.alt || '';
      if (lbCounter) lbCounter.textContent = gallery.length > 1 ? (index + 1) + ' / ' + gallery.length : '';
      if (lbPrev instanceof HTMLButtonElement) lbPrev.hidden = gallery.length <= 1;
      if (lbNext instanceof HTMLButtonElement) lbNext.hidden = gallery.length <= 1;
    };

    var stepLightbox = function (delta) {
      if (gallery.length <= 1) return;
      index = (index + delta + gallery.length) % gallery.length;
      renderLightbox();
    };

    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof HTMLImageElement)) return;
      var scope = target.closest('.prose, .photo-grid');
      if (!scope) return;
      if (target.closest('a') && scope.classList.contains('photo-grid')) {
        e.preventDefault();
      }
      var imgs = Array.prototype.slice.call(scope.querySelectorAll('img')).filter(function (img) {
        return img.naturalWidth > 0 && img.src;
      });
      if (!imgs.length) return;
      gallery = imgs.map(function (img) {
        return { src: img.currentSrc || img.src, alt: img.alt || '' };
      });
      index = Math.max(0, imgs.indexOf(target));
      renderLightbox();
      lightbox.showModal();
      track('lightbox_open', target.alt || '');
    });

    if (lbPrev) lbPrev.addEventListener('click', function () { stepLightbox(-1); });
    if (lbNext) lbNext.addEventListener('click', function () { stepLightbox(1); });
    if (lbClose) lbClose.addEventListener('click', function () { lightbox.close(); });
    lightbox.addEventListener('click', function (e) {
      if (e.target === lightbox) lightbox.close();
    });
    lightbox.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
    });
  }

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

    var kindLabel = { post: '文章', moment: '动态', page: '页面' };

    var loadIndex = async function () {
      if (cachedItems) return cachedItems;
      if (searchStatus) searchStatus.textContent = '正在加载索引…';
      try {
        var res = await fetch('/browse/search.json');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var data = await res.json();
        cachedItems = Array.isArray(data.items) ? data.items : [];
        return cachedItems;
      } catch (_) {
        if (searchStatus) searchStatus.textContent = '索引加载失败，请重试';
        return [];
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
      if (!searchList) return;
      var q = query.trim();
      var needle = q.toLowerCase();
      if (searchAllLink instanceof HTMLAnchorElement) {
        searchAllLink.href = q ? '/browse/search?q=' + encodeURIComponent(q) : '/browse/search';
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
          }).slice(0, 12);

      searchList.textContent = '';
      activeIdx = matches.length ? 0 : -1;
      if (searchStatus) {
        searchStatus.textContent = !needle
          ? '最新内容（共索引 ' + list.length + ' 篇，输入关键词即时筛选）'
          : matches.length
            ? '找到 ' + matches.length + ' 条匹配结果'
            : '没有找到包含「' + q + '」的内容';
      }
      matches.forEach(function (item, idx) {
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
      loadIndex().then(function () {
        renderSearch(searchInput instanceof HTMLInputElement ? searchInput.value : '');
      });
      if (searchInput instanceof HTMLInputElement) {
        searchInput.focus();
        searchInput.select();
      }
    };

    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-search-open]')) {
        openSearch();
      }
    });

    document.addEventListener('keydown', function (e) {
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
      var searchTimer = null;
      var lastTrackedQuery = '';
      searchInput.addEventListener('input', function () {
        renderSearch(searchInput.value);
        var q = searchInput.value.trim();
        if (searchTimer) clearTimeout(searchTimer);
        if (q.length >= 2 && q !== lastTrackedQuery) {
          searchTimer = setTimeout(function () {
            lastTrackedQuery = q;
            track('search', q);
          }, 900);
        }
      });
      searchInput.addEventListener('keydown', function (e) {
        if (!searchList) return;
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
          window.location.href = links[activeIdx].href;
        }
      });
    }
    if (searchClose) searchClose.addEventListener('click', function () { searchDialog.close(); });
    searchDialog.addEventListener('click', function (e) {
      if (e.target === searchDialog) searchDialog.close();
    });
  }

  // ---------- 3. 移动端浮层文章目录 ----------
  var mobileToc = document.getElementById('melos-mobile-toc');
  if (mobileToc instanceof HTMLDialogElement) {
    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-mobile-toc-open]')) {
        mobileToc.showModal();
        return;
      }
      if (target.closest('[data-mobile-toc-close]') || (mobileToc.open && target.closest('a[href^="#"]'))) {
        mobileToc.close();
      }
    });
    mobileToc.addEventListener('click', function (e) {
      if (e.target === mobileToc) mobileToc.close();
    });
  }

  // ---------- 4. 标题锚点复制 & 一键复制文章链接 ----------
  var copyText = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return Promise.reject();
  };

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var menuToggle = target.closest('[data-menu-toggle]');
    if (menuToggle) {
      var li = menuToggle.closest('.has-children');
      if (li) {
        var open = !li.classList.contains('is-open');
        document.querySelectorAll('.site-menu .has-children.is-open').forEach(function (other) {
          if (other !== li && !other.contains(li)) {
            other.classList.remove('is-open');
            var btn = other.querySelector('[data-menu-toggle]');
            if (btn) btn.setAttribute('aria-expanded', 'false');
          }
        });
        li.classList.toggle('is-open', open);
        menuToggle.setAttribute('aria-expanded', String(open));
      }
      return;
    }
    if (!target.closest('.site-menu .has-children')) {
      document.querySelectorAll('.site-menu .has-children.is-open').forEach(function (other) {
        other.classList.remove('is-open');
        var btn = other.querySelector('[data-menu-toggle]');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      });
    }

    var anchor = target.closest('[data-copy-anchor]');
    if (anchor instanceof HTMLAnchorElement) {
      var hash = anchor.getAttribute('data-copy-anchor') || '';
      var fullUrl = window.location.origin + window.location.pathname + hash;
      copyText(fullUrl).then(function () {
        track('share_copy', hash);
        anchor.textContent = '✓';
        setTimeout(function () { anchor.textContent = '#'; }, 1400);
      }).catch(function () {});
      return;
    }

    var copyLinkBtn = target.closest('[data-copy-link]');
    if (copyLinkBtn instanceof HTMLButtonElement) {
      var cleanUrl = window.location.origin + window.location.pathname;
      copyText(cleanUrl).then(function () {
        track('share_copy', 'link');
        var label = copyLinkBtn.querySelector('[data-copy-link-label]');
        if (label) {
          label.textContent = '已复制链接';
          setTimeout(function () { label.textContent = '复制链接'; }, 1800);
        }
      }).catch(function () {});
      return;
    }

    // ---------- 5. 文章点赞（严格一人一赞 + 特效可无限连点播放） ----------
    var likeBtn = target.closest('[data-like-post]');
    if (likeBtn instanceof HTMLButtonElement) {
      var postId = likeBtn.getAttribute('data-like-post') || '';
      if (!postId) return;
      var wasLiked = likeBtn.classList.contains('is-liked');
      likeBtn.classList.add('is-liked');
      likeBtn.setAttribute('aria-pressed', 'true');
      likeBtn.setAttribute('aria-label', '已点赞这篇文章，可继续点击重播特效');
      var likeLabel = likeBtn.querySelector('[data-like-label]');
      if (likeLabel) likeLabel.textContent = '已赞';
      playLikeEffect(likeBtn, wasLiked);
      if (wasLiked || likeBtn.dataset.likePending === '1') return;

      likeBtn.dataset.likePending = '1';
      fetch('/api/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: postId }),
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          if (!data || typeof data.count !== 'number') throw new Error('invalid');
          var num = likeBtn.querySelector('[data-like-count]');
          if (num) num.textContent = String(data.count);
          if (data.added !== false) track('like', postId);
          try {
            var stored = JSON.parse(localStorage.getItem('melos_liked_posts') || '[]');
            if (Array.isArray(stored) && stored.indexOf(postId) === -1) {
              stored.push(postId);
              localStorage.setItem('melos_liked_posts', JSON.stringify(stored.slice(-200)));
            }
          } catch (_) {}
        })
        .catch(function () {
          likeBtn.classList.remove('is-liked');
          likeBtn.setAttribute('aria-pressed', 'false');
          likeBtn.setAttribute('aria-label', '点赞这篇文章');
          if (likeLabel) likeLabel.textContent = '点赞';
        })
        .finally(function () {
          delete likeBtn.dataset.likePending;
        });
    }
  });

  var likeFxTimers = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function playLikeEffect(btn, repeat) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var effect = btn.getAttribute('data-like-effect') || 'pulse';
    var cleanup = [];

    function spawn(className, text, styles) {
      var node = document.createElement('span');
      node.className = className;
      node.setAttribute('aria-hidden', 'true');
      if (text) node.textContent = text;
      if (styles) {
        Object.keys(styles).forEach(function (k) { node.style.setProperty(k, styles[k]); });
      }
      btn.appendChild(node);
      cleanup.push(node);
      return node;
    }

    function spawnSparks(count) {
      var palette = [
        'var(--aria-theme, var(--accent, #fb6c28))',
        '#f59e0b',
        '#fb923c',
        '#38bdf8',
      ];
      for (var i = 0; i < count; i++) {
        var angle = ((Math.PI * 2) / count) * i + (Math.random() - 0.5) * 0.34;
        var dist = 24 + Math.random() * 18;
        var dx = Math.round(Math.cos(angle) * dist);
        var dy = Math.round(Math.sin(angle) * dist);
        var deg = Math.round((angle * 180) / Math.PI);
        var isRay = i % 2 === 1;
        spawn(isRay ? 'melos-like-spark is-ray' : 'melos-like-spark', '', {
          '--sp-x': dx + 'px',
          '--sp-y': dy + 'px',
          '--sp-rot': deg + 'deg',
          '--sp-size': (4 + (i % 3) * 1.5) + 'px',
          '--sp-color': palette[i % palette.length],
        });
      }
    }

    if (likeFxTimers && likeFxTimers.has(btn)) {
      clearTimeout(likeFxTimers.get(btn));
    }
    btn.classList.remove('fx-bounce', 'fx-wiggle', 'fx-count-pop', 'fx-ink-anim', 'fx-ink-shimmer');
    // 强制重排以确保连点每次都从头流畅重播动画
    void btn.offsetWidth;

    if (effect === 'spark') {
      btn.classList.add('fx-bounce', 'fx-count-pop');
      spawn('melos-like-ring');
      spawnSparks(10);
    } else if (effect === 'ink') {
      btn.classList.add('fx-wiggle', 'fx-count-pop', repeat ? 'fx-ink-shimmer' : 'fx-ink-anim');
      var phrases = ['感谢认可', '收到啦 +1', '写作动力 +1', '谢谢鼓励', '太赞啦！'];
      var phrase = phrases[Math.floor(Math.random() * phrases.length)];
      spawn('melos-like-phrase', phrase);
    } else if (effect === 'combo') {
      btn.classList.add('fx-bounce', 'fx-count-pop');
      spawn('melos-like-ring');
      spawnSparks(8);
      spawn('melos-like-float', repeat ? '赞!' : '+1');
    } else {
      // 默认方案 A：pulse（微弹脉冲 +1）
      btn.classList.add('fx-bounce', 'fx-count-pop');
      spawn('melos-like-ripple');
      spawn('melos-like-float', repeat ? '赞!' : '+1');
    }

    var timerId = setTimeout(function () {
      btn.classList.remove('fx-bounce', 'fx-wiggle', 'fx-count-pop', 'fx-ink-anim', 'fx-ink-shimmer');
    }, 620);
    if (likeFxTimers) likeFxTimers.set(btn, timerId);

    setTimeout(function () {
      cleanup.forEach(function (node) { node.remove(); });
    }, 980);
  }

  // 初始化已点赞状态
  try {
    var liked = JSON.parse(localStorage.getItem('melos_liked_posts') || '[]');
    if (Array.isArray(liked) && liked.length) {
      document.querySelectorAll('[data-like-post]').forEach(function (btn) {
        var id = btn.getAttribute('data-like-post');
        if (id && liked.indexOf(id) !== -1) {
          btn.classList.add('is-liked');
          btn.setAttribute('aria-pressed', 'true');
          btn.setAttribute('aria-label', '已点赞这篇文章');
          var likeLabel = btn.querySelector('[data-like-label]');
          if (likeLabel) likeLabel.textContent = '已赞';
        }
      });
    }
  } catch (_) {}

  // ---------- 6. 在线人数保活心跳（每 60 秒且仅页面可见时） ----------
  var onlineEls = document.querySelectorAll('[data-online-count]');
  if (onlineEls.length) {
    var pingPresence = function () {
      if (document.hidden) return;
      fetch('/api/presence', { method: 'POST' })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (!data || typeof data.online !== 'number') return;
          onlineEls.forEach(function (el) { el.textContent = String(data.online); });
        })
        .catch(function () {});
    };
    setInterval(pingPresence, 60000);
  }

  // ---------- 7. 全站互动自动埋点（代码复制、目录跳转、外链、RSS、搜索页、文章完读） ----------
  if (analyticsEnabled) {
    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.aria-copy-code')) {
        track('code_copy');
        return;
      }
      if (target.closest('.toc-link, #melos-mobile-toc a')) {
        track('toc_jump');
        return;
      }
      var link = target.closest('a[href]');
      if (link instanceof HTMLAnchorElement) {
        var href = link.getAttribute('href') || '';
        if (href === '/rss.xml' || href.endsWith('/rss.xml')) {
          track('rss_click');
          return;
        }
        if (/^https?:\/\//i.test(href)) {
          try {
            var host = new URL(href).hostname.replace(/^www\./, '');
            if (host && host !== window.location.hostname.replace(/^www\./, '')) {
              track('outbound_click', host);
            }
          } catch (_) {}
        }
      }
    });

    // 独立搜索页带 ?q= 时上报搜索词
    if (window.location.pathname.replace(/\/$/, '') === '/browse/search') {
      var pageQuery = new URLSearchParams(window.location.search).get('q');
      if (pageQuery && pageQuery.trim()) track('search', pageQuery.trim());
    }

    // 文章深度阅读完读埋点（滚动经过正文 80% 且停留满 5 秒，每页最多触发一次）
    var articleProse = document.querySelector('article .prose');
    if (articleProse && window.location.pathname.startsWith('/posts/')) {
      var readSent = false;
      var enteredAt = Date.now();
      var checkRead = function () {
        if (readSent) return;
        var rect = articleProse.getBoundingClientRect();
        var passed = rect.top <= window.innerHeight && rect.bottom <= window.innerHeight + Math.max(180, rect.height * 0.2);
        if (passed && Date.now() - enteredAt >= 5000) {
          readSent = true;
          track('read_complete');
          window.removeEventListener('scroll', checkRead);
        }
      };
      window.addEventListener('scroll', checkRead, { passive: true });
      setTimeout(checkRead, 5200);
    }
  }
})();
