// 前台阅读增强：正文图片灯箱、Cmd/Ctrl+K 快捷搜索、移动端目录抽屉、标题锚点复制、点赞与分享链接（严格遵守 CSP script-src 'self'）。
(function () {
  if (window.__melosReaderEnhanceLoaded) return;
  window.__melosReaderEnhanceLoaded = true;
  var momentLikeTimers = new WeakMap();

  async function toggleMomentLike(button) {
    var id = button.getAttribute('data-like-moment');
    if (!id || button.dataset.likePending === '1') return;
    var liked = button.getAttribute('aria-pressed') !== 'true';
    button.dataset.likePending = '1';
    var status = button.parentElement?.querySelector('[data-moment-like-status]');
    if (status) status.textContent = '';
    try {
      var response = await fetch('/api/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, liked: liked }),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      var data = await response.json();
      if (typeof data.count !== 'number' || typeof data.liked !== 'boolean') throw new Error('invalid');
      button.classList.toggle('is-liked', data.liked);
      button.setAttribute('aria-pressed', String(data.liked));
      button.setAttribute('aria-label', data.liked ? '取消点赞' : '点赞这条动态');
      var label = button.querySelector('[data-like-label]');
      if (label) label.textContent = data.liked ? '已赞' : '点赞';
      var count = button.querySelector('[data-like-count]');
      if (count) count.textContent = String(data.count);
      clearTimeout(momentLikeTimers.get(button));
      button.classList.remove('is-reacting');
      void button.offsetWidth;
      button.classList.add('is-reacting');
      momentLikeTimers.set(button, setTimeout(function () { button.classList.remove('is-reacting'); }, 700));
      if (data.added) {
        var card = button.closest('[data-analytics-card="moment"]');
        track('moment_like', id, card?.dataset.analyticsPath);
      }
    } catch (_) {
      if (status) status.textContent = '操作失败，请重试';
    } finally {
      delete button.dataset.likePending;
    }
  }

  if (typeof ResizeObserver !== 'undefined') {
    var momentObserver = new ResizeObserver(function (entries) {
      entries.forEach(function (entry) {
        var body = entry.target.parentElement;
        var button = body?.nextElementSibling;
        if (!(body instanceof HTMLElement) || !(button instanceof HTMLButtonElement)) return;
        var limit = Number(body.dataset.momentBody);
        var long = entry.target.scrollHeight > limit;
        var collapsed = long && button.getAttribute('aria-expanded') !== 'true';
        button.hidden = !long;
        body.classList.toggle('is-collapsed', collapsed);
        body.style.maxHeight = collapsed ? limit + 'px' : '';
      });
    });
    document.querySelectorAll('[data-moment-body]').forEach(function (body) {
      var button = body.nextElementSibling;
      if (!(body instanceof HTMLElement) || !(button instanceof HTMLButtonElement) || !body.firstElementChild) return;
      momentObserver.observe(body.firstElementChild);
      button.addEventListener('click', function () {
        var expand = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(expand));
        body.classList.toggle('is-collapsed', !expand);
        body.style.maxHeight = expand ? '' : body.dataset.momentBody + 'px';
        button.textContent = expand ? '收起全文' : '展开全文';
      });
    });
  }

  // ---------- 0. 轻量全站前台埋点上报（仅在启用访问统计模块时生效，零 PII） ----------
  var analyticsEnabled = document.body && document.body.getAttribute('data-analytics') === '1';
  var referrerOrigin = function () {
    var referrer = '';
    try { referrer = new URL(document.referrer).origin; } catch (_) {}
    return referrer.slice(0, 240);
  };
  var track = function (name, label, path) {
    if (!analyticsEnabled || navigator.doNotTrack === '1') return;
    var payload = JSON.stringify({
      name: name,
      path: (path || window.location.pathname || '/').replace(/\/$/, '') || '/',
      label: label ? String(label).trim().slice(0, 60) : '',
      referrer: referrerOrigin(),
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
  // 只替换正文中无链接的失效图片，保留替代文字和手动重试入口。
  document.querySelectorAll('[data-reading-id] img').forEach(function (img) {
    if (img.closest('a, button')) return;
    function unavailable() {
      if (!img.isConnected) return;
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'reading-image-retry';
      retry.textContent = (img.alt ? img.alt + ' · ' : '') + '图片加载失败，点击重试';
      retry.addEventListener('click', function () {
        retry.replaceWith(img);
        img.focus({ preventScroll: true });
        img.src = img.src;
      });
      var focused = document.activeElement === img;
      img.replaceWith(retry);
      if (focused) retry.focus({ preventScroll: true });
    }
    img.addEventListener('error', unavailable);
    if (img.complete && !img.naturalWidth) queueMicrotask(unavailable);
  });

  document.querySelectorAll('[data-moment-gallery]').forEach(function (list) {
    var toggle = list.parentElement.querySelector('[data-moment-gallery-toggle]');
    if (toggle) {
      var extra = Array.from(list.children).slice(9);
      function showAll(expanded) {
        extra.forEach(function (item) { item.hidden = !expanded; });
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.textContent = expanded ? '收起图片' : '展开其余 ' + toggle.dataset.extraImages + ' 张图片';
      }
      showAll(false);
      toggle.hidden = false;
      toggle.addEventListener('click', function () {
        showAll(toggle.getAttribute('aria-expanded') === 'false');
      });
    }
    list.querySelectorAll('[data-moment-gallery-item]').forEach(function (link) {
      var img = link.querySelector('img');
      var retry = link.parentElement.querySelector('[data-moment-image-retry]');
      if (!img || !retry) return;
      function failed() {
        var restoreFocus = link.contains(document.activeElement);
        retry.hidden = false;
        link.hidden = true;
        if (restoreFocus) retry.focus({ preventScroll: true });
      }
      img.addEventListener('error', failed);
      if (img.complete && !img.naturalWidth) failed();
      retry.addEventListener('click', function () {
        link.hidden = false;
        retry.hidden = true;
        link.focus({ preventScroll: true });
        img.src = img.src;
      });
    });
  });

  var lightbox = document.getElementById('melos-lightbox');
  if (lightbox instanceof HTMLDialogElement) {
    var lbImg = lightbox.querySelector('[data-lb-img]');
    var lbCaption = lightbox.querySelector('[data-lb-caption]');
    var lbCounter = lightbox.querySelector('[data-lb-counter]');
    var lbPrev = lightbox.querySelector('[data-lb-prev]');
    var lbNext = lightbox.querySelector('[data-lb-next]');
    var lbClose = lightbox.querySelector('[data-lb-close]');
    var zoomButton = lightbox.querySelector('[data-lb-zoom]');
    var lbRetry = lightbox.querySelector('[data-lb-retry]');
    var stage = lightbox.querySelector('.melos-lb-stage');
    var gallery = [];
    var index = 0;

    var lbScale = 1;
    var lbTx = 0;
    var lbTy = 0;
    var LB_MIN_SCALE = 1;
    var LB_MAX_SCALE = 5;
    var lbDragged = false;

    function clampLb(value, min, max) {
      return Math.min(max, Math.max(min, value));
    }

    function applyLightboxTransform() {
      if (!stage || !zoomButton || !lbImg) return;
      var zoomed = lbScale > 1.01;
      if (!zoomed) {
        lbScale = 1;
        lbTx = 0;
        lbTy = 0;
      }
      stage.classList.toggle('is-zoomed', zoomed);
      lbImg.style.width = '';
      lbImg.style.transform = zoomed
        ? 'translate3d(' + lbTx.toFixed(1) + 'px, ' + lbTy.toFixed(1) + 'px, 0) scale(' + lbScale.toFixed(4) + ')'
        : '';
      zoomButton.textContent = zoomed ? '还原 (' + Math.round(lbScale * 100) + '%)' : '放大';
      zoomButton.setAttribute('aria-pressed', String(zoomed));
    }

    function setLightboxScale(nextScale, anchorX, anchorY) {
      if (!lbImg || !lbImg.naturalWidth) return;
      var clamped = clampLb(nextScale, LB_MIN_SCALE, LB_MAX_SCALE);
      if (clamped <= 1.01) {
        lbScale = 1;
        lbTx = 0;
        lbTy = 0;
        applyLightboxTransform();
        return;
      }
      if (typeof anchorX === 'number' && typeof anchorY === 'number') {
        var rect = lbImg.getBoundingClientRect();
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var ratio = clamped / lbScale;
        lbTx = lbTx * ratio + (anchorX - cx) * (1 - ratio);
        lbTy = lbTy * ratio + (anchorY - cy) * (1 - ratio);
      }
      lbScale = clamped;
      applyLightboxTransform();
    }

    function zoomImage(enabled) {
      if (enabled) {
        setLightboxScale(2);
      } else {
        lbScale = 1;
        lbTx = 0;
        lbTy = 0;
        applyLightboxTransform();
      }
    }

    function toggleZoom() {
      if (lbImg && lbImg.naturalWidth) zoomImage(lbScale <= 1.01);
    }

    if (zoomButton && lbImg && stage) {
      zoomButton.addEventListener('click', toggleZoom);
      lbImg.addEventListener('click', function () {
        if (lbDragged) {
          lbDragged = false;
          return;
        }
        toggleZoom();
      });

      lightbox.addEventListener('wheel', function (event) {
        if (!lightbox.open || !lbImg.naturalWidth || lbImg.hidden) return;
        event.preventDefault();
        var factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        setLightboxScale(lbScale * factor, event.clientX, event.clientY);
      }, { passive: false });

      var dragActive = false;
      var dragStartX = 0;
      var dragStartY = 0;
      var dragOriginTx = 0;
      var dragOriginTy = 0;

      lbImg.addEventListener('pointerdown', function (event) {
        if (event.pointerType === 'touch' || event.button !== 0 || lbScale <= 1.01) return;
        dragActive = true;
        lbDragged = false;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        dragOriginTx = lbTx;
        dragOriginTy = lbTy;
        stage.classList.add('is-dragging');
        if (lbImg.setPointerCapture) {
          try { lbImg.setPointerCapture(event.pointerId); } catch (_) {}
        }
        event.preventDefault();
      });
      lbImg.addEventListener('pointermove', function (event) {
        if (!dragActive) return;
        var dx = event.clientX - dragStartX;
        var dy = event.clientY - dragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) lbDragged = true;
        lbTx = dragOriginTx + dx;
        lbTy = dragOriginTy + dy;
        applyLightboxTransform();
      });
      var endPointerDrag = function (event) {
        if (!dragActive) return;
        dragActive = false;
        stage.classList.remove('is-dragging');
        if (event && lbImg.releasePointerCapture) {
          try { lbImg.releasePointerCapture(event.pointerId); } catch (_) {}
        }
      };
      lbImg.addEventListener('pointerup', endPointerDrag);
      lbImg.addEventListener('pointercancel', endPointerDrag);

      var startTouch = null;
      var pinchStartDist = 0;
      var pinchStartScale = 1;
      var pinchLastMidX = 0;
      var pinchLastMidY = 0;
      var touchPanStartX = 0;
      var touchPanStartY = 0;
      var touchPanOriginTx = 0;
      var touchPanOriginTy = 0;

      function touchDistance(t0, t1) {
        var dx = t1.clientX - t0.clientX;
        var dy = t1.clientY - t0.clientY;
        return Math.hypot(dx, dy);
      }

      stage.addEventListener('touchstart', function (event) {
        if (event.touches.length === 2) {
          startTouch = null;
          pinchStartDist = touchDistance(event.touches[0], event.touches[1]) || 1;
          pinchStartScale = lbScale;
          pinchLastMidX = (event.touches[0].clientX + event.touches[1].clientX) / 2;
          pinchLastMidY = (event.touches[0].clientY + event.touches[1].clientY) / 2;
        } else if (event.touches.length === 1) {
          pinchStartDist = 0;
          startTouch = event.touches[0];
          touchPanStartX = event.touches[0].clientX;
          touchPanStartY = event.touches[0].clientY;
          touchPanOriginTx = lbTx;
          touchPanOriginTy = lbTy;
        }
      }, { passive: true });

      stage.addEventListener('touchmove', function (event) {
        if (event.touches.length === 2 && pinchStartDist > 0) {
          event.preventDefault();
          var dist = touchDistance(event.touches[0], event.touches[1]);
          var midX = (event.touches[0].clientX + event.touches[1].clientX) / 2;
          var midY = (event.touches[0].clientY + event.touches[1].clientY) / 2;
          var nextScale = pinchStartScale * (dist / pinchStartDist);
          lbTx += midX - pinchLastMidX;
          lbTy += midY - pinchLastMidY;
          pinchLastMidX = midX;
          pinchLastMidY = midY;
          setLightboxScale(nextScale, midX, midY);
        } else if (event.touches.length === 1 && lbScale > 1.01) {
          event.preventDefault();
          lbTx = touchPanOriginTx + (event.touches[0].clientX - touchPanStartX);
          lbTy = touchPanOriginTy + (event.touches[0].clientY - touchPanStartY);
          applyLightboxTransform();
        }
      }, { passive: false });

      stage.addEventListener('touchend', function (event) {
        if (event.touches.length < 2) pinchStartDist = 0;
        if (!startTouch || lbScale > 1.01 || event.changedTouches.length === 0) {
          startTouch = null;
          return;
        }
        var dx = event.changedTouches[0].clientX - startTouch.clientX;
        var dy = event.changedTouches[0].clientY - startTouch.clientY;
        startTouch = null;
        if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) stepLightbox(dx < 0 ? 1 : -1);
      }, { passive: true });
    }

    function showLightboxFailure(failed) {
      if (!lbRetry || !lbImg) return;
      var focused = document.activeElement === lbRetry || document.activeElement === zoomButton;
      lbRetry.hidden = !failed;
      lbImg.hidden = failed;
      if (zoomButton) zoomButton.hidden = failed;
      if (failed && focused) lbRetry.focus();
      if (!failed && focused && zoomButton) zoomButton.focus();
    }
    lbImg?.addEventListener('error', function () { showLightboxFailure(true); });
    lbRetry?.addEventListener('click', function () { renderLightbox(); });

    var renderLightbox = function () {
      zoomImage(false);
      var item = gallery[index];
      if (!item || !(lbImg instanceof HTMLImageElement)) return;
      showLightboxFailure(false);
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

    document.querySelectorAll('.prose img, .photo-grid img').forEach(function (img) {
      if (img.closest('a, button, .melos-diagram') || img.hasAttribute('data-no-lightbox')) return;
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', img.alt ? '预览图片 ' + img.alt : '预览图片');
      img.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        img.click();
      });
    });

    document.addEventListener('click', function (e) {
      if (!(e.target instanceof Element)) return;
      var momentLink = e.target.closest('[data-moment-gallery-item]');
      var target = momentLink ? momentLink.querySelector('img') : e.target;
      if (!(target instanceof HTMLImageElement)) return;
      var scope = target.closest('[data-moment-gallery], .prose, .photo-grid');
      if (!scope) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (!momentLink && scope.classList.contains('prose') && (target.closest('a, button, .melos-diagram') || target.hasAttribute('data-no-lightbox'))) return;
      if (momentLink || (target.closest('a') && scope.classList.contains('photo-grid'))) {
        e.preventDefault();
      }
      var imgs = Array.prototype.slice.call(scope.querySelectorAll('img')).filter(function (img) {
        return img.src && (!scope.classList.contains('prose') || (!img.closest('a, button, .melos-diagram') && !img.hasAttribute('data-no-lightbox')))
          && (momentLink || !img.complete || img.naturalWidth > 0);
      });
      if (!imgs.includes(target)) return;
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
    lightbox.addEventListener('close', function () { zoomImage(false); });
    lightbox.addEventListener('click', function (e) {
      if (e.target === lightbox) lightbox.close();
    });
    lightbox.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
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
  var copyText = async function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (_) {}
    }
    var focused = document.activeElement;
    var field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.style.position = 'fixed';
    field.style.inset = '0 auto auto 0';
    field.style.opacity = '0';
    document.body.appendChild(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      if (!document.execCommand('copy')) throw new Error('Copy unavailable');
    } finally {
      field.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
  };

  var copyLabelTimers = new WeakMap();
  function showCopyResult(button, message, defaultMessage) {
    var label = button.querySelector('[data-copy-link-label]');
    if (!label) return;
    clearTimeout(copyLabelTimers.get(button));
    label.textContent = message;
    copyLabelTimers.set(button, setTimeout(function () {
      label.textContent = defaultMessage || '复制链接';
    }, 1800));
  }

  async function shareArticle(button) {
    var url = button.dataset.shareArticle;
    if (!url) return;
    var title = document.querySelector('meta[property="og:title"]')?.content || document.querySelector('article h1')?.textContent?.trim() || document.title;
    var text = document.querySelector('meta[name="description"]')?.content || '';
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: title, text: text, url: url });
        track('share_copy', 'native');
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    try {
      await copyText([title, text, url].filter(Boolean).join('\n\n'));
      track('share_copy', 'summary');
      showCopyResult(button, '已复制分享内容', '分享文章');
    } catch (_) {
      showCopyResult(button, '复制失败', '分享文章');
    }
  }

  var hoveredBranches = new WeakSet();

  function setBranch(item, open) {
    var toggle = item.querySelector(':scope > [data-menu-toggle]');
    var panel = item.querySelector(':scope > .site-menu-panel');
    item.classList.toggle('is-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
    if (!open) {
      hoveredBranches.delete(item);
      item.querySelectorAll('.has-children.is-open').forEach(function (child) {
        hoveredBranches.delete(child);
        child.classList.remove('is-open');
        child.querySelector(':scope > [data-menu-toggle]')?.setAttribute('aria-expanded', 'false');
      });
      return;
    }
    if (panel && getComputedStyle(panel).position === 'absolute') {
      var box = item.getBoundingClientRect();
      var left = box.left + (box.width - panel.offsetWidth) / 2;
      var right = left + panel.offsetWidth;
      var shift = Math.max(8 - left, 0) - Math.max(right + 8 - document.documentElement.clientWidth, 0);
      panel.style.setProperty('--menu-panel-shift', shift + 'px');
    }
  }

  function closeOtherBranches(item) {
    document.querySelectorAll('.site-menu .has-children.is-open').forEach(function (other) {
      if (other !== item && !other.contains(item)) setBranch(other, false);
    });
  }

  document.querySelectorAll('.site-menu .has-children').forEach(function (item) {
    var panel = item.querySelector(':scope > .site-menu-panel');
    item.addEventListener('pointerenter', function (event) {
      if (event.pointerType !== 'mouse' || !panel || getComputedStyle(panel).position !== 'absolute') return;
      if (item.classList.contains('is-open')) return;
      closeOtherBranches(item);
      setBranch(item, true);
      hoveredBranches.add(item);
    });
    item.addEventListener('pointerleave', function (event) {
      if (event.pointerType === 'mouse' && panel && getComputedStyle(panel).position === 'absolute' &&
          !item.contains(document.activeElement)) setBranch(item, false);
    });
    item.addEventListener('focusout', function (event) {
      if (!item.contains(event.relatedTarget)) setBranch(item, false);
    });
    item.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || event.isComposing || !item.classList.contains('is-open')) return;
      event.stopPropagation();
      event.preventDefault();
      setBranch(item, false);
      item.querySelector(':scope > [data-menu-toggle]')?.focus();
    });
  });

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    var menuToggle = target.closest('[data-menu-toggle]');
    if (menuToggle) {
      var li = menuToggle.closest('.has-children');
      if (li) {
        var open = hoveredBranches.delete(li) || !li.classList.contains('is-open');
        closeOtherBranches(li);
        setBranch(li, open);
      }
      return;
    }
    if (!target.closest('.site-menu .has-children')) closeOtherBranches(null);

    var codeButton = target.closest('[data-copy-code]');
    if (codeButton instanceof HTMLButtonElement) {
      var pre = codeButton.closest('pre') || document.getElementById(codeButton.getAttribute('aria-controls'));
      var source = pre?.querySelector('code')?.textContent;
      if (!source) return;
      copyText(source).then(function () {
        codeButton.textContent = '已复制';
      }, function () {
        codeButton.textContent = '复制失败';
      }).finally(function () {
        clearTimeout(copyLabelTimers.get(codeButton));
        copyLabelTimers.set(codeButton, setTimeout(function () { codeButton.textContent = '复制'; }, 1800));
      });
      return;
    }

    var anchor = target.closest('[data-copy-anchor]');
    if (anchor instanceof HTMLAnchorElement) {
      var hash = anchor.getAttribute('data-copy-anchor') || '';
      var fullUrl = window.location.origin + window.location.pathname + hash;
      copyText(fullUrl).then(function () {
        track('share_copy', hash);
        anchor.textContent = '✓';
        anchor.setAttribute('aria-label', '已复制章节链接');
      }, function () {
        anchor.textContent = '复制失败';
        anchor.setAttribute('aria-label', '章节链接复制失败');
      }).finally(function () {
        clearTimeout(copyLabelTimers.get(anchor));
        copyLabelTimers.set(anchor, setTimeout(function () {
          anchor.textContent = '#';
          anchor.setAttribute('aria-label', '复制章节链接');
        }, 1800));
      });
      return;
    }

    var shareBtn = target.closest('[data-share-article]');
    if (shareBtn instanceof HTMLButtonElement) {
      void shareArticle(shareBtn);
      return;
    }

    var copyLinkBtn = target.closest('[data-copy-link]');
    if (copyLinkBtn instanceof HTMLButtonElement) {
      var cleanUrl = copyLinkBtn.dataset.copyLink || window.location.origin + window.location.pathname;
      copyText(cleanUrl).then(function () {
        track('share_copy', 'link');
        showCopyResult(copyLinkBtn, '已复制链接');
      }).catch(function () { showCopyResult(copyLinkBtn, '复制失败'); });
      return;
    }

    // ---------- 5. 文章和动态点赞 ----------
    var momentButton = target.closest('[data-like-moment]');
    if (momentButton instanceof HTMLButtonElement) {
      void toggleMomentLike(momentButton);
      return;
    }
    var likeBtn = target.closest('[data-like-post]');
    if (likeBtn instanceof HTMLButtonElement) {
      var contentId = likeBtn.getAttribute('data-like-post') || '';
      if (!contentId) return;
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
        body: JSON.stringify({ id: contentId }),
      })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          if (!data || typeof data.count !== 'number') throw new Error('invalid');
          var num = likeBtn.querySelector('[data-like-count]');
          if (num) num.textContent = String(data.count);
          if (data.added !== false) track('like', contentId);
          try {
            var stored = JSON.parse(localStorage.getItem('melos_liked_posts') || '[]');
            if (Array.isArray(stored) && stored.indexOf(contentId) === -1) {
              stored.push(contentId);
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
        'var(--melos-theme, var(--accent, #fb6c28))',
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
  if (analyticsEnabled && navigator.doNotTrack !== '1') {
    var lastPresenceAt = 0;
    var pingPresence = function (force) {
      if (document.hidden) return;
      var now = Date.now();
      if (!force && now - lastPresenceAt < 10000) return;
      lastPresenceAt = now;
      fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referrer: referrerOrigin() }),
      })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (!data || typeof data.online !== 'number') return;
          onlineEls.forEach(function (el) { el.textContent = String(data.online); });
        })
        .catch(function () {});
    };
    pingPresence(true);
    setInterval(function () { pingPresence(true); }, 60000);
    document.addEventListener('visibilitychange', function () { pingPresence(false); });
  }

  // ---------- 6.5 会话级有效停留心跳（15s 心跳、5min 无操作停表、30min 会话、GPC 尊重） ----------
  if (analyticsEnabled && navigator.doNotTrack !== '1') {
    (function initSessionBeat() {
      var BEAT_MS = 15000;
      var IDLE_MS = 5 * 60000;
      var SESSION_MS = 30 * 60000;
      var SID_KEY = 'melos_beat_sid_v1';
      var VID_KEY = 'melos_beat_vid_v1';
      var gpcOn = navigator.globalPrivacyControl === true;

      function randHex(bytes) {
        try {
          var arr = new Uint8Array(bytes);
          crypto.getRandomValues(arr);
          var out = '';
          for (var i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, '0');
          return out;
        } catch (_) {
          return (Math.random().toString(16).slice(2) + Date.now().toString(16)).padEnd(bytes * 2, '0').slice(0, bytes * 2);
        }
      }

      function getSid(now) {
        try {
          var raw = sessionStorage.getItem(SID_KEY);
          if (raw) {
            var parsed = JSON.parse(raw);
            if (parsed && typeof parsed.id === 'string' && now - Number(parsed.at || 0) < SESSION_MS) {
              sessionStorage.setItem(SID_KEY, JSON.stringify({ id: parsed.id, at: now }));
              return parsed.id;
            }
          }
          var next = randHex(12);
          sessionStorage.setItem(SID_KEY, JSON.stringify({ id: next, at: now }));
          return next;
        } catch (_) {
          return randHex(12);
        }
      }

      function getVid() {
        if (gpcOn) return '';
        try {
          var existing = localStorage.getItem(VID_KEY);
          if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
          var fresh = randHex(16);
          localStorage.setItem(VID_KEY, fresh);
          return fresh;
        } catch (_) {
          return '';
        }
      }

      var now0 = Date.now();
      var sid = getSid(now0);
      var pageViewId = randHex(12);
      var vid = getVid();
      var lastActiveAt = now0;
      var lastTickAt = now0;
      var pendingMs = 0;
      var ended = false;
      var visible = !document.hidden;
      var maxScrollDepth = 0;
      var isReload = false;
      try {
        var navEntry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        isReload = navEntry ? navEntry.type === 'reload' : Boolean(performance.navigation && performance.navigation.type === 1);
      } catch (_) {}

      function sampleScrollDepth() {
        var root = document.scrollingElement;
        if (!visible || !root || root.clientHeight <= 0) return;
        var scrollable = root.scrollHeight - root.clientHeight;
        if (scrollable <= 0) {
          if (document.readyState === 'complete') maxScrollDepth = 100;
          return;
        }
        var offset = Math.max(0, root.scrollTop);
        var depth = scrollable - offset <= 1 ? 100 : Math.floor(offset / scrollable * 100);
        maxScrollDepth = Math.max(maxScrollDepth, depth);
      }

      function accrue(now) {
        if (visible && now - lastActiveAt <= IDLE_MS) {
          var delta = Math.max(0, Math.min(now - lastTickAt, 60000));
          pendingMs += delta;
        }
        lastTickAt = now;
      }

      function markActive() {
        var now = Date.now();
        accrue(now);
        lastActiveAt = now;
      }

      ['mousemove', 'keydown', 'scroll', 'wheel', 'touchstart', 'click'].forEach(function (ev) {
        window.addEventListener(ev, markActive, { passive: true });
      });
      window.addEventListener('scroll', sampleScrollDepth, { passive: true });

      function sendBeat(isEnd, navigation, from) {
        if (ended) return;
        var now = Date.now();
        accrue(now);
        sampleScrollDepth();
        sid = getSid(now);
        var payload = JSON.stringify({
          sid: sid,
          pageViewId: pageViewId,
          vid: vid || undefined,
          path: location.pathname || '/',
          dwellMs: Math.round(pendingMs),
          scrollDepth: maxScrollDepth,
          end: Boolean(isEnd),
          referrer: referrerOrigin(),
          navigation: Boolean(navigation),
          from: from || undefined,
          reload: isReload || undefined,
          gpc: gpcOn || undefined,
        });
        pendingMs = 0;
        if (isEnd) ended = true;
        try {
          if (isEnd && navigator.sendBeacon && navigator.sendBeacon('/api/beat', new Blob([payload], { type: 'text/plain' }))) return;
          fetch('/api/beat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: isEnd || document.hidden,
            credentials: 'same-origin',
          }).catch(function () {});
        } catch (_) {}
      }

      // 首次进入立即登记会话
      var source;
      try {
        var ref = new URL(document.referrer);
        if (ref.origin === location.origin) source = ref.origin + ref.pathname;
      } catch (_) {}
      sendBeat(false, true, source);
      setInterval(function () {
        if (!document.hidden) sendBeat(false);
      }, BEAT_MS);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) sendBeat(false);
        else { lastTickAt = Date.now(); lastActiveAt = lastTickAt; }
        visible = !document.hidden;
      });
      window.addEventListener('pagehide', function () { sendBeat(true); });
      window.addEventListener('pageshow', function (event) {
        if (!event.persisted) return;
        ended = false;
        pageViewId = randHex(12);
        maxScrollDepth = 0;
        isReload = false;
        visible = !document.hidden;
        lastTickAt = Date.now();
        lastActiveAt = lastTickAt;
        if (visible) sendBeat(false, true);
      });
    })();
  }

  // ---------- 7. 全站互动自动埋点（代码复制、目录跳转、外链、RSS、搜索页、文章完读） ----------
  if (analyticsEnabled) {
    var cardSelector = '[data-analytics-card][data-analytics-path]';
    var seenCards = new Set();
    var readCards = new Set();
    var dwellTimers = new WeakMap();
    if ('IntersectionObserver' in window) {
      var cardObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          var element = entry.target;
          var kind = element.dataset.analyticsCard;
          var path = element.dataset.analyticsPath;
          var key = kind + ':' + path;
          clearTimeout(dwellTimers.get(element));
          if (!entry.isIntersecting || document.hidden) return;
          if (!seenCards.has(key)) {
            seenCards.add(key);
            track(kind + '_impression', '', path);
          }
          if (kind !== 'announcement' && !(kind === 'moment' && element.hasAttribute('data-moment-detail'))) return;
          if (!readCards.has(key)) dwellTimers.set(element, setTimeout(function () {
            var rect = element.getBoundingClientRect();
            if (element.isConnected && !document.hidden && rect.bottom > 0 && rect.top < window.innerHeight && !readCards.has(key)) {
              readCards.add(key);
              track(kind + '_read', '', path);
            }
          }, 3000));
        });
      });
      var observeCards = function (element) {
        if (!(element instanceof Element)) return;
        if (element.matches(cardSelector)) cardObserver.observe(element);
        element.querySelectorAll(cardSelector).forEach(function (card) { cardObserver.observe(card); });
      };
      observeCards(document.body);
      document.addEventListener('visibilitychange', function () {
        document.querySelectorAll(cardSelector).forEach(function (card) {
          clearTimeout(dwellTimers.get(card));
          cardObserver.unobserve(card);
          if (!document.hidden) cardObserver.observe(card);
        });
      });
      if ('MutationObserver' in window) new MutationObserver(function (records) {
        records.forEach(function (record) {
          record.addedNodes.forEach(observeCards);
          record.removedNodes.forEach(function (node) {
            if (!(node instanceof Element)) return;
            if (node.matches(cardSelector)) cardObserver.unobserve(node);
            node.querySelectorAll(cardSelector).forEach(function (card) { cardObserver.unobserve(card); });
          });
        });
      }).observe(document.body, { childList: true, subtree: true });
    }
    if (window.location.pathname === '/') {
      var homeDwellTimer;
      var trackHomeDwell = function () {
        clearTimeout(homeDwellTimer);
        if (!document.hidden) homeDwellTimer = setTimeout(function () {
          if (document.hidden) return;
          track('home_read');
          document.removeEventListener('visibilitychange', trackHomeDwell);
        }, 5000);
      };
      trackHomeDwell();
      document.addEventListener('visibilitychange', trackHomeDwell);
    }

    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-copy-code], .aria-copy-code')) {
        track('code_copy');
        return;
      }
      if (target.closest('.toc-link, #melos-mobile-toc a')) {
        track('toc_jump');
        return;
      }
      var link = target.closest('a[href]');
      if (link instanceof HTMLAnchorElement) {
        var card = link.closest(cardSelector);
        if (card && (card.dataset.analyticsCard === 'announcement' ||
          (link.origin === window.location.origin && link.pathname === card.dataset.analyticsPath))) {
          track(card.dataset.analyticsCard + '_click', '', card.dataset.analyticsPath);
        }
        if (window.location.pathname === '/') track('home_click');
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

    document.addEventListener('melos:search', function (event) {
      if (typeof event.detail === 'string') track('search', event.detail);
    });

    // 翻页沿用同一次查询。
    if (window.location.pathname.replace(/\/$/, '') === '/search') {
      var searchParams = new URLSearchParams(window.location.search);
      var pageQuery = searchParams.get('q');
      if (pageQuery && pageQuery.trim() && !searchParams.has('p')) track('search', pageQuery.trim());
    }

    // 文章深度阅读完读埋点（滚动经过正文 80% 且停留满 5 秒，每页最多触发一次）
    var articleProse = document.querySelector('article .prose');
    if (articleProse && document.body.dataset.contentKind === 'post') {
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
