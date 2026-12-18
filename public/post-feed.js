// 文章列表豆腐块交互：Tab 排序切换与底部「查看更多」无缝分页（严格遵守 CSP script-src 'self'，纯 DOM 安全构建）。
(function () {
  if (window.__melosPostFeedLoaded) return;
  window.__melosPostFeedLoaded = true;

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var BUILTIN_COVERS = [
    '/melos-brand/covers/cover-1.svg',
    '/melos-brand/covers/cover-2.svg',
    '/melos-brand/covers/cover-3.svg',
    '/melos-brand/covers/cover-4.svg',
    '/melos-brand/covers/cover-5.svg',
    '/melos-brand/covers/cover-6.svg',
  ];

  function stableHash(seed) {
    var h = 2166136261;
    var s = String(seed || 'melos');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function pickRotatingCover(seed, pool, defaultThumb) {
    var list = Array.isArray(pool) && pool.length > 0
      ? pool
      : defaultThumb
        ? [defaultThumb].concat(BUILTIN_COVERS)
        : BUILTIN_COVERS;
    return list[stableHash(seed) % list.length] || BUILTIN_COVERS[0];
  }

  function buildEditorialCover(title, category, tone) {
    var wrap = el('span', 'editorial-cover is-thumb tone-' + (tone % 6));
    wrap.setAttribute('aria-hidden', 'true');
    wrap.appendChild(el('span', 'editorial-cover-deco'));
    var inner = el('span', 'editorial-cover-inner');
    inner.appendChild(el('span', 'editorial-cover-kicker', category || '文章'));
    var chars = Array.from(String(title || '未命名文章').trim());
    var headline = chars.length <= 22 ? chars.join('') : chars.slice(0, 21).join('') + '…';
    inner.appendChild(el('span', 'editorial-cover-title', headline));
    wrap.appendChild(inner);
    return wrap;
  }

  function parseThumbPool(root) {
    try {
      var parsed = JSON.parse(root.dataset.thumbPool || '[]');
      return Array.isArray(parsed) ? parsed.filter(function (u) { return typeof u === 'string' && u.trim(); }) : [];
    } catch (_) {
      return [];
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeSvg(paths, width) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('width', String(width || 14));
    svg.setAttribute('height', String(width || 14));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    paths.forEach(function (spec) {
      var child = document.createElementNS(SVG_NS, spec.t);
      Object.keys(spec).forEach(function (k) {
        if (k !== 't') child.setAttribute(k, spec[k]);
      });
      svg.appendChild(child);
    });
    return svg;
  }

  function eyeIcon() {
    return makeSvg([
      { t: 'path', d: 'M2 10s3-5.2 8-5.2S18 10 18 10s-3 5.2-8 5.2S2 10 2 10Z' },
      { t: 'circle', cx: '10', cy: '10', r: '2.3' },
    ], 14);
  }

  function commentIcon() {
    return makeSvg([
      { t: 'path', d: 'M4.2 14.5 2.5 17l.6-3.4A6.5 6.5 0 1 1 10 16.5c-2.2 0-4.2-.8-5.8-2Z' },
      { t: 'path', d: 'M7.3 9.8h.01M10 9.8h.01M12.7 9.8h.01', 'stroke-width': '2' },
    ], 14);
  }

  function likeIcon() {
    return makeSvg([
      { t: 'path', d: 'M6.5 9.2V16H3.8a1 1 0 0 1-1-1v-4.8a1 1 0 0 1 1-1h2.7Zm0 0 2.6-5.2a1.3 1.3 0 0 1 2.4.6v2.8h3.7a1.5 1.5 0 0 1 1.48 1.76l-.8 4.8A1.8 1.8 0 0 1 14.1 16H6.5' },
    ], 14);
  }

  function layersIcon() {
    return makeSvg([
      { t: 'path', d: 'm10 3 7 3.8-7 3.8-7-3.8L10 3Z' },
      { t: 'path', d: 'm3 10.4 7 3.8 7-3.8' },
      { t: 'path', d: 'm3 13.8 7 3.8 7-3.8' },
    ], 14);
  }

  function buildItemNode(item, opts) {
    var mode = opts.coverMode || 'text-only';
    var seed = item.id || item.slug || item.title;
    var hasCover = Boolean(item.cover);
    var renderThumb = opts.showThumbs && (hasCover || mode !== 'text-only');
    var article = el('article', renderThumb ? 'feed-item' : 'feed-item is-text-only');
    if (item.id) article.dataset.postId = String(item.id);

    if (renderThumb) {
      var thumbLink = el('a', 'feed-thumb');
      thumbLink.href = item.href;
      thumbLink.setAttribute('aria-label', item.title);
      var tone = stableHash(seed) % 6;
      var rotatingUrl = pickRotatingCover(seed, opts.thumbPool, opts.defaultThumb);

      if (hasCover) {
        var img = document.createElement('img');
        img.src = item.cover;
        img.alt = item.title;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'strict-origin-when-cross-origin';
        img.dataset.coverMode = mode;
        img.dataset.coverVariant = 'thumb';
        img.dataset.coverTitle = item.title;
        img.dataset.coverCat = item.category || '文章';
        img.dataset.coverTone = String(tone);
        img.dataset.coverRotate = rotatingUrl;
        img.dataset.coverFallback = BUILTIN_COVERS[0];
        thumbLink.appendChild(img);
      } else if (mode === 'editorial-card') {
        thumbLink.appendChild(buildEditorialCover(item.title, item.category || '文章', tone));
      } else {
        var rotImg = document.createElement('img');
        rotImg.src = rotatingUrl;
        rotImg.alt = '';
        rotImg.loading = 'lazy';
        rotImg.decoding = 'async';
        rotImg.referrerPolicy = 'strict-origin-when-cross-origin';
        rotImg.dataset.coverFallback = BUILTIN_COVERS[0];
        thumbLink.appendChild(rotImg);
      }
      article.appendChild(thumbLink);
    }

    var body = el('div', 'feed-body');
    var main = el('div', 'feed-main');
    var heading = el(opts.headingLevel === 2 ? 'h2' : 'h3', 'feed-title');
    if (item.pinned && opts.sort === 'latest') {
      heading.appendChild(el('span', 'pin-badge', '置顶'));
      heading.appendChild(document.createTextNode(' '));
    }
    var titleLink = el('a', '', item.title);
    titleLink.href = item.href;
    heading.appendChild(titleLink);
    main.appendChild(heading);
    main.appendChild(el('p', 'feed-excerpt', item.excerpt));
    body.appendChild(main);

    var meta = el('div', 'feed-meta');
    var stats = el('div', 'feed-stats');
    stats.appendChild(el('span', '', item.dateText));

    function addSep() {
      var sep = el('span', 'feed-sep', '/');
      sep.setAttribute('aria-hidden', 'true');
      stats.appendChild(sep);
    }

    function addStat(icon, value, title) {
      addSep();
      var box = el('span', 'feed-stat');
      box.title = title;
      box.appendChild(icon);
      box.appendChild(el('span', '', String(value)));
      stats.appendChild(box);
    }

    if (opts.showViews) addStat(eyeIcon(), item.views, '阅读 ' + item.views + ' 次');
    if (item.commentsVisible) addStat(commentIcon(), item.comments, '评论 ' + item.comments + ' 条');
    if (opts.showLikes) addStat(likeIcon(), item.likes, '点赞 ' + item.likes + ' 次');
    meta.appendChild(stats);

    if (item.category && item.categoryHref) {
      var cat = el('a', 'feed-cat');
      cat.href = item.categoryHref;
      cat.appendChild(layersIcon());
      cat.appendChild(el('span', '', item.category));
      meta.appendChild(cat);
    }

    body.appendChild(meta);
    article.appendChild(body);
    return article;
  }

  function buildNextHref(root, sort, nextPage) {
    var qs = new URLSearchParams();
    if (root.dataset.tag) qs.set('tag', root.dataset.tag);
    if (root.dataset.category) qs.set('category', root.dataset.category);
    if (sort !== 'latest') qs.set('sort', sort);
    if (nextPage > 1) qs.set('page', String(nextPage));
    var s = qs.toString();
    return root.dataset.postsPath + (s ? '?' + s : '');
  }

  function updateMoreControl(root, hasMore, sort, page) {
    var wrap = root.querySelector('.feed-more-wrap');
    if (!wrap) return;
    wrap.textContent = '';
    if (hasMore) {
      var btn = el('a', 'feed-more-btn', '查看更多');
      btn.setAttribute('data-feed-more', '');
      btn.href = buildNextHref(root, sort, page + 1);
      wrap.appendChild(btn);
    } else {
      var done = el('span', 'feed-more-btn is-done', '没有更多了');
      done.setAttribute('data-feed-more', '');
      done.setAttribute('aria-disabled', 'true');
      wrap.appendChild(done);
    }
  }

  async function fetchFeed(root, sort, page) {
    var qs = new URLSearchParams();
    qs.set('sort', sort);
    qs.set('page', String(page));
    qs.set('size', root.dataset.pageSize || '10');
    if (root.dataset.tag) qs.set('tag', root.dataset.tag);
    if (root.dataset.category) qs.set('category', root.dataset.category);
    var res = await fetch('/api/posts.json?' + qs.toString(), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function updateBrowserUrl(root, sort) {
    try {
      var url = new URL(window.location.href);
      if (sort === 'latest') url.searchParams.delete('sort');
      else url.searchParams.set('sort', sort);
      if (root.dataset.basePath === root.dataset.postsPath) url.searchParams.delete('page');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {
      // ignore history errors
    }
  }

  function startSkeleton(list, replace) {
    if (!list || !document.body.classList.contains('theme-aria')) return function () {};
    var skeleton = el('div', 'aria-feed-skeleton');
    skeleton.setAttribute('aria-hidden', 'true');
    for (var index = 0; index < (replace ? 3 : 2); index++) skeleton.appendChild(el('span', ''));
    list.setAttribute('aria-busy', 'true');
    if (replace) list.prepend(skeleton);
    else list.appendChild(skeleton);
    return function () {
      skeleton.remove();
      list.removeAttribute('aria-busy');
    };
  }

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var target = e.target;
    if (!(target instanceof Element)) return;

    // 1. 切换排序 Tab
    var tab = target.closest('[data-feed-tab]');
    if (tab) {
      var root = tab.closest('[data-post-feed]');
      if (!root) return;
      var nextSort = tab.getAttribute('data-feed-tab') || 'latest';
      if (nextSort === root.dataset.sort && root.dataset.loading !== '1') {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      if (root.dataset.loading === '1') return;
      root.dataset.loading = '1';

      root.querySelectorAll('[data-feed-tab]').forEach(function (t) {
        var active = t.getAttribute('data-feed-tab') === nextSort;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      var list = root.querySelector('[data-feed-list]');
      if (list) list.classList.add('is-loading');
      var endSortSkeleton = startSkeleton(list, true);

      fetchFeed(root, nextSort, 1)
        .then(function (data) {
          root.dataset.sort = data.sort;
          root.dataset.page = String(data.page);
          root.dataset.hasMore = data.hasMore ? '1' : '0';
          if (list) {
            list.textContent = '';
            if (!data.items || data.items.length === 0) {
              list.appendChild(el('p', 'feed-empty', root.dataset.emptyText || '暂无文章。'));
            } else {
              var opts = {
                showThumbs: root.dataset.showThumbs === '1',
                coverMode: root.dataset.coverMode || 'text-only',
                thumbPool: parseThumbPool(root),
                showViews: root.dataset.showViews !== '0',
                showLikes: root.dataset.showLikes !== '0',
                defaultThumb: root.dataset.defaultThumb || '',
                headingLevel: Number(root.dataset.headingLevel || '3'),
                sort: data.sort,
              };
              var frag = document.createDocumentFragment();
              data.items.forEach(function (item) {
                frag.appendChild(buildItemNode(item, opts));
              });
              list.appendChild(frag);
            }
          }
          updateMoreControl(root, Boolean(data.hasMore), data.sort, data.page);
          updateBrowserUrl(root, data.sort);
        })
        .catch(function () {
          // 网络异常时回退到服务端跳转
          if (tab instanceof HTMLAnchorElement) window.location.href = tab.href;
        })
        .finally(function () {
          root.dataset.loading = '0';
          if (list) list.classList.remove('is-loading');
          endSortSkeleton();
        });
      return;
    }

    // 2. 点击底部「查看更多」无缝追加下一页
    var more = target.closest('[data-feed-more]');
    if (more && more.tagName === 'A') {
      var feedRoot = more.closest('[data-post-feed]');
      if (!feedRoot || feedRoot.dataset.hasMore !== '1') return;
      e.preventDefault();
      if (feedRoot.dataset.loading === '1') return;
      feedRoot.dataset.loading = '1';
      more.classList.add('is-loading');
      more.textContent = '加载中…';

      var sort = feedRoot.dataset.sort || 'latest';
      var nextPage = Number(feedRoot.dataset.page || '1') + 1;
      var feedList = feedRoot.querySelector('[data-feed-list]');
      var endMoreSkeleton = startSkeleton(feedList, false);

      fetchFeed(feedRoot, sort, nextPage)
        .then(function (data) {
          feedRoot.dataset.page = String(data.page);
          feedRoot.dataset.hasMore = data.hasMore ? '1' : '0';
          if (feedList && data.page === nextPage && Array.isArray(data.items) && data.items.length > 0) {
            var existingIds = new Set();
            feedList.querySelectorAll('[data-post-id]').forEach(function (node) {
              var pid = node.getAttribute('data-post-id');
              if (pid) existingIds.add(pid);
            });
            var opts = {
              showThumbs: feedRoot.dataset.showThumbs === '1',
              coverMode: feedRoot.dataset.coverMode || 'text-only',
              thumbPool: parseThumbPool(feedRoot),
              showViews: feedRoot.dataset.showViews !== '0',
              showLikes: feedRoot.dataset.showLikes !== '0',
              defaultThumb: feedRoot.dataset.defaultThumb || '',
              headingLevel: Number(feedRoot.dataset.headingLevel || '3'),
              sort: data.sort,
            };
            var frag = document.createDocumentFragment();
            data.items.forEach(function (item) {
              if (item.id && existingIds.has(String(item.id))) return;
              if (item.id) existingIds.add(String(item.id));
              frag.appendChild(buildItemNode(item, opts));
            });
            feedList.appendChild(frag);
          }
          updateMoreControl(feedRoot, Boolean(data.hasMore), data.sort, data.page);
        })
        .catch(function () {
          more.classList.remove('is-loading');
          more.textContent = '查看更多';
          if (more instanceof HTMLAnchorElement) window.location.href = more.href;
        })
        .finally(function () {
          feedRoot.dataset.loading = '0';
          endMoreSkeleton();
        });
    }
  });
})();
