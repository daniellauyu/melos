/* Melos 封面降级（纯文字 / 动态文字杂志风 / 默认封面轮换）与正文失效插图优雅降级（严格遵守 CSP script-src 'self'）。 */
(function () {
  var BUILTIN_COVERS = [
    '/melos-brand/covers/cover-1.svg',
    '/melos-brand/covers/cover-2.svg',
    '/melos-brand/covers/cover-3.svg',
    '/melos-brand/covers/cover-4.svg',
    '/melos-brand/covers/cover-5.svg',
    '/melos-brand/covers/cover-6.svg',
  ];

  function truncateChars(str, maxChars) {
    var arr = Array.from(String(str || '未命名文章').trim());
    if (arr.length <= maxChars) return arr.join('');
    return arr.slice(0, maxChars - 1).join('') + '…';
  }

  function buildEditorialNode(title, category, tone, variant) {
    var wrap = document.createElement('span');
    wrap.className = 'editorial-cover is-' + (variant || 'thumb') + ' tone-' + (Number(tone) % 6 || 0);
    wrap.setAttribute('aria-hidden', 'true');

    var deco = document.createElement('span');
    deco.className = 'editorial-cover-deco';
    wrap.appendChild(deco);

    var inner = document.createElement('span');
    inner.className = 'editorial-cover-inner';

    var kicker = document.createElement('span');
    kicker.className = 'editorial-cover-kicker';
    kicker.textContent = category || 'ARTICLE';
    inner.appendChild(kicker);

    var h = document.createElement('span');
    h.className = 'editorial-cover-title';
    var maxLen = variant === 'hero' ? 32 : variant === 'compact' ? 16 : 22;
    h.textContent = truncateChars(title, maxLen);
    inner.appendChild(h);

    wrap.appendChild(inner);
    return wrap;
  }

  function looksLikeFilename(alt) {
    var t = String(alt || '').trim();
    if (!t) return true;
    if (/\.(?:png|jpe?g|webp|gif|svg|bmp|avif)$/iu.test(t)) return true;
    if (/^(?:image|img|ishot|snipaste|screenshot|wechatimg|dallm?e|pasted|photo|pic|unnamed)[_\-\s0-9a-z.]*$/iu.test(t)) {
      return true;
    }
    if (/^[a-f0-9_-]{12,}$/iu.test(t)) return true;
    return false;
  }

  function recoverProseImage(img) {
    if (img.dataset.proseBrokenHandled === '1') return;
    img.dataset.proseBrokenHandled = '1';
    var origSrc = img.getAttribute('src') || '';
    var alt = img.getAttribute('alt') || '';

    var box = document.createElement('div');
    box.className = 'prose-img-broken';
    box.setAttribute('role', 'status');

    var left = document.createElement('div');
    left.className = 'prose-img-broken-main';

    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML =
      '<rect x="3" y="4" width="18" height="16" rx="2.5"></rect>' +
      '<path d="m3 16 5-5 4 4 3-3 6 5"></path>' +
      '<path d="m2 2 20 20"></path>';
    left.appendChild(svg);

    var text = document.createElement('span');
    text.className = 'prose-img-broken-text';
    text.textContent = !looksLikeFilename(alt) ? alt + '（配图外链已失效）' : '此处配图外链已失效，暂无法加载';
    left.appendChild(text);
    box.appendChild(left);

    var actions = document.createElement('div');
    actions.className = 'prose-img-broken-actions';

    if (origSrc && /^https?:\/\//iu.test(origSrc)) {
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'prose-img-broken-btn';
      retry.textContent = '重试';
      retry.addEventListener('click', function () {
        retry.disabled = true;
        retry.textContent = '加载中…';
        var probe = new Image();
        probe.referrerPolicy = 'strict-origin-when-cross-origin';
        probe.onload = function () {
          img.hidden = false;
          img.src = origSrc;
          box.remove();
        };
        probe.onerror = function () {
          retry.disabled = false;
          retry.textContent = '重试';
        };
        var sep = origSrc.indexOf('?') >= 0 ? '&' : '?';
        probe.src = origSrc + sep + '_retry=' + Date.now();
      });
      actions.appendChild(retry);

      var link = document.createElement('a');
      link.className = 'prose-img-broken-link';
      link.href = origSrc;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '原链接';
      actions.appendChild(link);
    }

    if (actions.childNodes.length > 0) box.appendChild(actions);

    img.hidden = true;
    img.insertAdjacentElement('afterend', box);
  }

  function recoverCover(image) {
    var mode = image.dataset.coverMode;

    // 1. 纯文字展示：收起封面区域，文章卡片平滑转为无图宽幅排版
    if (mode === 'text-only') {
      if (image.dataset.coverHandled === '1') return;
      image.dataset.coverHandled = '1';
      var feedThumb = image.closest('.feed-thumb');
      if (feedThumb) {
        var feedItem = feedThumb.closest('.feed-item');
        if (feedItem) feedItem.classList.add('is-text-only');
        feedThumb.remove();
        return;
      }
      var articleCover = image.closest('.article-cover');
      if (articleCover) {
        articleCover.remove();
        return;
      }
      var relatedThumb = image.closest('.related-thumb');
      if (relatedThumb) {
        var relatedItem = relatedThumb.closest('.related-item');
        if (relatedItem) relatedItem.classList.add('is-text-only');
        relatedThumb.remove();
        return;
      }
    }

    // 2. 动态文字杂志风：原地替换为低饱和度渐变文字艺术封面
    if (mode === 'editorial-card') {
      if (image.dataset.coverHandled === '1') return;
      image.dataset.coverHandled = '1';
      var variant = image.dataset.coverVariant || 'thumb';
      var card = buildEditorialNode(
        image.dataset.coverTitle || image.alt || '',
        image.dataset.coverCat || '',
        image.dataset.coverTone || '0',
        variant,
      );
      image.replaceWith(card);
      return;
    }

    // 3. 默认封面轮换（或旧版兜底）：切换到指定轮换默认图 -> 内置纹理 SVG
    var nextSrc = image.dataset.coverRotate || image.dataset.coverDefault || image.dataset.coverFallback;
    if (!nextSrc) return;
    if (image.dataset.coverRotate) {
      delete image.dataset.coverRotate;
      if (!image.dataset.coverFallback) image.dataset.coverFallback = BUILTIN_COVERS[0];
    } else if (image.dataset.coverDefault) {
      delete image.dataset.coverDefault;
    } else {
      delete image.dataset.coverFallback;
    }
    if (image.getAttribute('src') === nextSrc) {
      var safeBuiltin = BUILTIN_COVERS[0];
      if (image.getAttribute('src') !== safeBuiltin) {
        image.alt = '';
        image.src = safeBuiltin;
      }
      return;
    }
    image.alt = '';
    image.src = nextSrc;
  }

  function handleError(target) {
    if (!(target instanceof HTMLImageElement)) return;
    if (target.dataset.coverMode || target.dataset.coverFallback || target.dataset.coverRotate || target.dataset.coverDefault) {
      recoverCover(target);
      return;
    }
    if (target.closest('.prose')) {
      recoverProseImage(target);
    }
  }

  document.addEventListener('error', function (event) {
    handleError(event.target);
  }, true);

  function scanExisting() {
    var covers = document.querySelectorAll('img[data-cover-mode], img[data-cover-fallback], img[data-cover-rotate]');
    for (var i = 0; i < covers.length; i++) {
      var img = covers[i];
      if (img instanceof HTMLImageElement && img.complete && !img.naturalWidth) {
        recoverCover(img);
      }
    }
    var proseImgs = document.querySelectorAll('.prose img');
    for (var j = 0; j < proseImgs.length; j++) {
      var pImg = proseImgs[j];
      if (pImg instanceof HTMLImageElement && pImg.complete && !pImg.naturalWidth) {
        recoverProseImage(pImg);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanExisting);
  } else {
    scanExisting();
  }
})();
