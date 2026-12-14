// Melos 评论区交互：Markdown 编辑器、楼中楼回复和访客资料。
(function () {
  if (window.__melosCommentsLoaded) return;
  window.__melosCommentsLoaded = true;

  var PROFILE_KEY = 'melos_comment_profile';
  var root = document.querySelector('[data-comments-root]');
  document.addEventListener('error', function (event) {
    var image = event.target;
    if (image instanceof HTMLImageElement && image.hasAttribute('data-comment-avatar')) fallbackAvatar(image);
  }, true);
  applyAvatarFallbacks(root || document);
  if (!root) return;

  var form = root.querySelector('[data-comment-form]');
  var notice = root.querySelector('[data-comment-notice]');
  var removeDialog = root.querySelector('[data-comment-remove-dialog]');
  var busy = false;
  var authorInput = root.querySelector('[data-comment-author]');
  var emailInput = root.querySelector('[data-comment-email]');
  var urlInput = root.querySelector('[data-comment-url]');
  var bodyInput = root.querySelector('[data-comment-body]');
  var rememberInput = root.querySelector('[data-comment-remember]');
  var parentInput = root.querySelector('[data-reply-parent]');
  var replyBanner = root.querySelector('[data-reply-banner]');
  var replyTargetName = root.querySelector('[data-reply-target-name]');
  var replyQuote = root.querySelector('[data-reply-quote]');
  var emojiPop = root.querySelector('[data-emoji-pop]');
  var emojiToggle = root.querySelector('[data-emoji-toggle]');
  var compose = root.querySelector('[data-comment-compose]');
  var composeSlot = root.querySelector('[data-comment-compose-slot]');
  var dockButton = root.querySelector('[data-comment-dock]');
  var dockLabel = root.querySelector('[data-comment-dock-label]');
  var editor = root.querySelector('[data-comment-editor]');
  var preview = root.querySelector('[data-comment-preview]');
  var writeButton = root.querySelector('[data-comment-mode="write"]');
  var previewButton = root.querySelector('[data-comment-mode="preview"]');
  var uploadButton = root.querySelector('[data-comment-upload]');
  var imageFile = root.querySelector('[data-comment-image-file]');
  var uploadStatus = root.querySelector('[data-comment-upload-status]');
  var sendButton = form?.querySelector('[type="submit"]');
  var viewport = window.visualViewport;
  var dockPlaceholder = root.querySelector('[data-comment-dock-placeholder]');
  var prefersLessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var uploading = false;
  var previewRequest;
  var editScrollY = null;
  var armDockFrame = 0;

  function disarmDock() {
    cancelAnimationFrame(armDockFrame);
    armDockFrame = 0;
    editScrollY = null;
  }

  function armDock() {
    if (compose?.classList.contains('is-docked') || armDockFrame) return;
    // 浏览器可能先把获得焦点的输入框滚入视野，之后才开始观察用户滚动。
    editScrollY = null;
    armDockFrame = requestAnimationFrame(function () {
      editScrollY = window.scrollY;
      armDockFrame = 0;
    });
  }

  function dockOnPageScroll() {
    if (editScrollY === null || !(compose instanceof HTMLElement)) return;
    var delta = window.scrollY - editScrollY;
    editScrollY = window.scrollY;
    if (!delta) return;
    var field = document.activeElement;
    if (!(field instanceof HTMLElement) || !compose.contains(field) || !field.matches('textarea, input')) return;
    var bounds = field.getBoundingClientRect();
    var top = viewport?.offsetTop ?? 0;
    var bottom = top + (viewport?.height ?? window.innerHeight);
    // Scroll-to-focus and small movements inside the form must not toggle the dock button.
    if ((delta < 0 && bounds.top >= bottom - 24) || (delta > 0 && bounds.bottom <= top + 24)) setDocked(true);
  }

  function revealDockField() {
    var field = document.activeElement;
    if (!compose?.classList.contains('is-docked') || !compose.contains(field) || !field.matches('textarea, input')) return;
    var bounds = compose.getBoundingClientRect();
    var rect = field.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      compose.scrollTop += rect.top - bounds.top - Math.max(0, (bounds.height - rect.height) / 2);
    }
  }

  function updateDockViewport() {
    if (!(compose instanceof HTMLElement) || !(composeSlot instanceof HTMLElement) || !compose.classList.contains('is-docked')) return;
    var bounds = composeSlot.getBoundingClientRect();
    compose.style.setProperty('--cmt-dock-left', bounds.left + 'px');
    compose.style.setProperty('--cmt-dock-width', bounds.width + 'px');
    if (!viewport) return;
    var covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    compose.style.setProperty('--cmt-keyboard-offset', covered + 'px');
    compose.style.setProperty('--cmt-visual-height', viewport.height + 'px');
  }

  function setDocked(docked) {
    disarmDock();
    if (!(compose instanceof HTMLElement) || !(composeSlot instanceof HTMLElement) || !dockButton || !dockLabel) return;
    if (compose.classList.contains('is-docked') === docked) return;
    if (dockPlaceholder) dockPlaceholder.hidden = !docked;
    compose.classList.toggle('is-docked', docked);
    dockButton.setAttribute('aria-pressed', String(docked));
    dockLabel.textContent = docked ? '取消停靠' : '停靠';
    updateDockViewport();
  }

  function undockAtReadingPosition(focusTarget) {
    var left = window.scrollX;
    var top = window.scrollY;
    setDocked(false);
    focusTarget?.focus({ preventScroll: true });
    // Restore the viewport after the editor re-enters the page flow.
    window.scrollTo({ left: left, top: top, behavior: 'instant' });
  }

  if (dockButton instanceof HTMLButtonElement && bodyInput instanceof HTMLTextAreaElement) {
    dockButton.hidden = false;
    dockButton.addEventListener('click', function () {
      var docked = dockButton.getAttribute('aria-pressed') === 'true';
      if (docked) undockAtReadingPosition();
      else setDocked(true);
    });
    function armWhenEditing(event) {
      var field = event.target;
      if (field instanceof HTMLElement && field.matches('textarea, input[type="text"], input[type="email"], input[type="url"]')) {
        armDock();
      }
    }
    compose?.addEventListener('focusin', armWhenEditing);
    compose?.addEventListener('click', armWhenEditing);
    compose?.addEventListener('focusout', function (event) {
      if (event.relatedTarget instanceof Node && !compose.contains(event.relatedTarget)) disarmDock();
    });
    window.addEventListener('scroll', dockOnPageScroll, { passive: true });
    window.addEventListener('resize', updateDockViewport);
    viewport?.addEventListener('resize', function () {
      updateDockViewport();
      revealDockField();
    });
    viewport?.addEventListener('scroll', updateDockViewport);
  }

  async function editorRequest(intent, data, signal) {
    var endpoint = new URL('/comments/editor', window.location.origin);
    endpoint.searchParams.set('target', root.dataset.commentTarget);
    endpoint.searchParams.set('intent', intent);
    var result = await fetch(endpoint, {
      method: 'POST',
      headers: { 'X-Melos-CSRF': root.dataset.commentEditorCsrf },
      body: data,
      signal: signal,
    });
    var payload = await result.json();
    if (!result.ok) throw new Error(payload.error || '操作暂时不可用。');
    return payload;
  }

  async function showPreview(enabled) {
    if (!(bodyInput instanceof HTMLTextAreaElement) || !(preview instanceof HTMLElement) || !writeButton || !previewButton) return;
    previewRequest?.abort();
    bodyInput.hidden = enabled;
    preview.hidden = !enabled;
    writeButton.setAttribute('aria-pressed', String(!enabled));
    previewButton.setAttribute('aria-pressed', String(enabled));
    if (!enabled) return;

    var body = bodyInput.value.trim();
    if (!body) {
      preview.textContent = '暂无可预览的内容。';
      return;
    }
    var request = new AbortController();
    previewRequest = request;
    preview.textContent = '正在生成预览…';
    preview.setAttribute('aria-busy', 'true');
    try {
      var result = await editorRequest('preview', new URLSearchParams({ body: body }), request.signal);
      if (!request.signal.aborted) preview.innerHTML = result.html;
    } catch (error) {
      if (!request.signal.aborted) preview.textContent = error instanceof SyntaxError ? '暂时无法预览，请稍后再试。' : error.message;
    } finally {
      if (previewRequest === request) preview.removeAttribute('aria-busy');
    }
  }

  if (bodyInput instanceof HTMLTextAreaElement) {
    writeButton?.addEventListener('click', function () {
      showPreview(false);
      bodyInput.focus({ preventScroll: true });
    });
    previewButton?.addEventListener('click', function () {
      if (!uploading) showPreview(true);
    });
    bodyInput.addEventListener('invalid', function () { showPreview(false); });
  }

  if (editor instanceof HTMLElement && bodyInput instanceof HTMLTextAreaElement && imageFile instanceof HTMLInputElement &&
      uploadButton instanceof HTMLButtonElement && uploadStatus instanceof HTMLElement) {
    var marker = '[上传图片中…]';
    var dropArea = editor.querySelector('.cmt-editor-surface');
    var uploadUnavailable = uploadButton.dataset.uploadUnavailable;

    async function upload(file) {
      if (!file || busy || uploading) return;
      if (uploadUnavailable) {
        showNotice(uploadStatus, uploadUnavailable, 'is-err');
        return;
      }
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) {
        showNotice(uploadStatus, '请选择 PNG、JPEG、GIF 或 WebP 图片。', 'is-err');
        return;
      }
      if (!file.size || file.size > Number(imageFile.dataset.maxBytes)) {
        showNotice(uploadStatus, '图片为空或超过大小限制。', 'is-err');
        return;
      }
      var start = bodyInput.selectionStart;
      var end = bodyInput.selectionEnd;
      var selected = bodyInput.value.slice(start, end);
      if (bodyInput.value.length - (end - start) + marker.length > bodyInput.maxLength) {
        showNotice(uploadStatus, '评论已达到长度限制。', 'is-err');
        return;
      }
      showPreview(false);
      bodyInput.setRangeText(marker, start, end, 'end');
      uploading = true;
      uploadButton.disabled = true;
      if (sendButton instanceof HTMLButtonElement) sendButton.disabled = true;
      if (previewButton instanceof HTMLButtonElement) previewButton.disabled = true;
      showNotice(uploadStatus, '正在上传图片…');
      var data = new FormData();
      data.append('image', file);
      var next = selected;
      try {
        var result = await editorRequest('upload', data);
        next = '![图片](<' + result.url + '>)';
        if (bodyInput.value.length - marker.length + next.length > bodyInput.maxLength) {
          next = selected;
          showNotice(uploadStatus, '图片已上传，但评论剩余字数不足。', 'is-err');
        } else {
          showNotice(uploadStatus, '图片已上传');
        }
      } catch (error) {
        showNotice(uploadStatus, error instanceof SyntaxError ? '暂时无法上传图片，请稍后再试。' : error.message, 'is-err');
      } finally {
        var point = bodyInput.value.indexOf(marker);
        if (point >= 0) bodyInput.setRangeText(next, point, point + marker.length, 'preserve');
        uploading = false;
        uploadButton.disabled = false;
        if (sendButton instanceof HTMLButtonElement) sendButton.disabled = false;
        if (previewButton instanceof HTMLButtonElement) previewButton.disabled = false;
      }
    }

    uploadButton.addEventListener('click', function () {
      if (uploadUnavailable) showNotice(uploadStatus, uploadUnavailable, 'is-err');
      else imageFile.click();
    });
    imageFile.addEventListener('change', function () {
      upload(imageFile.files?.[0]);
      imageFile.value = '';
    });
    bodyInput.addEventListener('paste', function (event) {
      var item = Array.from(event.clipboardData?.items ?? []).find(function (item) { return item.kind === 'file' && item.type.startsWith('image/'); });
      var file = item?.getAsFile() || Array.from(event.clipboardData?.files ?? []).find(function (file) { return file.type.startsWith('image/'); });
      if (!file) return;
      event.preventDefault();
      upload(file);
    });
    function fileDrop(event) { return Array.from(event.dataTransfer?.types ?? []).includes('Files'); }
    dropArea?.addEventListener('dragover', function (event) {
      if (!fileDrop(event)) return;
      event.preventDefault();
      dropArea.classList.add('is-dragging');
    });
    dropArea?.addEventListener('dragleave', function (event) {
      if (!(event.relatedTarget instanceof Node) || !dropArea.contains(event.relatedTarget)) dropArea.classList.remove('is-dragging');
    });
    dropArea?.addEventListener('drop', function (event) {
      if (!fileDrop(event)) return;
      event.preventDefault();
      dropArea.classList.remove('is-dragging');
      upload(event.dataTransfer.files[0]);
    });
  }

  // 1. 恢复记住的访客资料（未预填博主信息时生效）
  try {
    var savedRaw = localStorage.getItem(PROFILE_KEY);
    if (savedRaw) {
      var saved = JSON.parse(savedRaw);
      if (authorInput instanceof HTMLInputElement && !authorInput.value && typeof saved.author === 'string') {
        authorInput.value = saved.author;
      }
      if (emailInput instanceof HTMLInputElement && !emailInput.value && typeof saved.email === 'string') {
        emailInput.value = saved.email;
      }
      if (urlInput instanceof HTMLInputElement && !urlInput.value && typeof saved.url === 'string') {
        urlInput.value = saved.url;
      }
    }
  } catch (_) {}

  if (notice && typeof fetch === 'function') {
    root.addEventListener('submit', async function (event) {
      var submitted = event.target;
      if (!(submitted instanceof HTMLFormElement)) return;
      var removing = submitted.matches('[data-comment-remove]');
      if (submitted !== form && !removing) return;
      event.preventDefault();
      if (busy || uploading || (removing && !(await confirmRemoval(submitted)))) return;
      if (busy || uploading || !submitted.isConnected) return;
      var submitButton = submitted.querySelector('button[type="submit"]');
      var feedback = removing ? submitted.querySelector('[data-comment-remove-notice]') : notice;
      if (!submitButton || !feedback) return;

      if (!removing) try {
        if (rememberInput instanceof HTMLInputElement && rememberInput.checked) {
          localStorage.setItem(
            PROFILE_KEY,
            JSON.stringify({
              author: authorInput instanceof HTMLInputElement ? authorInput.value.trim() : '',
              email: emailInput instanceof HTMLInputElement ? emailInput.value.trim() : '',
              url: urlInput instanceof HTMLInputElement ? urlInput.value.trim() : '',
            }),
          );
        } else {
          localStorage.removeItem(PROFILE_KEY);
        }
      } catch (_) {}

      var values = new URLSearchParams(new FormData(submitted));
      busy = true;
      submitButton.setAttribute('aria-disabled', 'true');
      showNotice(feedback, removing ? '正在移除…' : '正在提交…');
      try {
        var response = await fetch(submitted.action, { method: 'POST', body: values, cache: 'no-store' });
        if (!response.ok && response.headers.get('content-type')?.startsWith('text/plain')) {
          showNotice(feedback, await response.text(), 'is-err');
          return;
        }
        if (!response.ok || !response.redirected) throw new Error('Comment result unavailable');

        var next = new DOMParser().parseFromString(await response.text(), 'text/html');
        var result = next.querySelector('[data-comment-notice][data-comment-result]');
        if (!result) throw new Error('Comment result unavailable');

        var status = result.dataset.commentResult;
        var submittedComment = status === 'approved' || status === 'pending';
        var success = submittedComment || status === 'deleted';
        var submittedId = submittedComment ? new URL(response.url).searchParams.get('ci') : null;
        showNotice(status === 'deleted' ? notice : feedback, result.textContent.trim(), success ? 'is-ok' : 'is-err');
        if (success) {
          var list = root.querySelector('[data-comment-list]');
          var nextList = next.querySelector('[data-comment-list]');
          if (list && nextList) {
            list.replaceWith(nextList);
            applyAvatarFallbacks(nextList);
            syncPageContext(next);
            if (submittedId) flashComment(submittedId);
            if (removing) nextList.querySelector('#comments-title')?.focus({ preventScroll: true });
          }
        }
        if (!removing && submittedComment) {
          if (bodyInput instanceof HTMLTextAreaElement && bodyInput.value === values.get('body') && (parentInput?.value ?? '') === values.get('parent')) {
            var followResult = document.activeElement === submitButton || compose?.contains(document.activeElement);
            bodyInput.value = '';
            clearReply();
            showPreview(false);
            setDocked(false);
            if (followResult) {
              var posted = submittedId && document.getElementById(submittedId);
              (posted || notice).focus({ preventScroll: true });
              (posted || notice).scrollIntoView({ block: 'center', behavior: prefersLessMotion.matches ? 'instant' : 'smooth' });
            }
            if (uploadStatus instanceof HTMLElement) uploadStatus.hidden = true;
          }
        }
      } catch (_) {
        showNotice(feedback, removing ? '未能确认删除结果，请刷新后查看。' : '未能确认评论提交结果，请刷新后查看。', 'is-err');
      } finally {
        busy = false;
        submitButton.removeAttribute('aria-disabled');
      }
    });
  }

  async function confirmRemoval(submitted) {
    if (!(removeDialog instanceof HTMLDialogElement) || removeDialog.open) return false;
    var withdrawing = submitted.dataset.commentRemove === 'withdraw';
    var action = withdrawing ? '撤回' : '删除';
    removeDialog.querySelector('[data-comment-remove-title]').textContent = action + '这条评论？';
    removeDialog.querySelector('[data-comment-remove-description]').textContent = withdrawing
      ? '撤回后，这条评论将退出审核队列。'
      : '评论正文会被移除，已有的公开回复会保留。';
    removeDialog.querySelector('[data-comment-confirm-remove]').textContent = action + '评论';
    removeDialog.returnValue = '';
    removeDialog.showModal();
    await new Promise(function (resolve) {
      removeDialog.addEventListener('close', resolve, { once: true });
    });
    return removeDialog.returnValue === 'confirm';
  }

  function showNotice(element, message, state) {
    element.classList.toggle('is-ok', state === 'is-ok');
    element.classList.toggle('is-err', state === 'is-err');
    element.hidden = false;
    element.textContent = message;
  }

  function syncPageContext(next) {
    var currentContext = root.querySelector('[data-comment-page-context]');
    var nextContext = next.querySelector('[data-comment-page-context]');
    if (!currentContext || !nextContext) return;
    currentContext.replaceWith(nextContext);

    var url = new URL(window.location.href);
    ['cp', 'cs', 'ct', 'rp', 'ci', 'comment'].forEach(function (key) { url.searchParams.delete(key); });
    nextContext.querySelectorAll('input').forEach(function (field) { url.searchParams.set(field.name, field.value); });
    if (url.hash && !document.getElementById(url.hash.slice(1)) && /^#(?:comment_|replies-comment_)/.test(url.hash)) url.hash = '';
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url.href);
  }

  root.addEventListener('click', async function (event) {
    if (!(event.target instanceof Element)) return;
    var button = event.target.closest('[data-comment-like]');
    if (!(button instanceof HTMLButtonElement) || !root.dataset.commentSubmitUrl || busy) return;
    var feedback = button.closest('.cmt-foot').querySelector('[data-comment-like-notice]');
    var count = button.querySelector('[data-comment-like-count]');
    feedback.hidden = true;
    button.classList.remove('is-popping');
    button.setAttribute('aria-disabled', 'true');
    busy = true;
    try {
      var result = await fetch(root.dataset.commentSubmitUrl, {
        method: 'POST',
        body: new URLSearchParams({
          operation: 'like',
          target: root.dataset.commentTarget,
          id: button.dataset.commentLike,
          liked: button.getAttribute('aria-pressed') === 'true' ? '0' : '1',
          csrf: root.dataset.commentLikeCsrf,
        }),
      });
      var reaction = await result.json();
      if (!result.ok) {
        feedback.hidden = false;
        feedback.textContent = reaction.error || '暂时无法保存喜欢，请稍后再试。';
        return;
      }

      button.setAttribute('aria-pressed', String(reaction.liked));
      button.setAttribute('aria-label', '喜欢，' + reaction.count + ' 人喜欢');
      count.textContent = String(reaction.count);
      var ownerLike = button.closest('.cmt-foot').querySelector('[data-comment-owner-like]');
      if (ownerLike) ownerLike.hidden = !reaction.ownerLiked;
      if (reaction.liked) button.classList.add('is-popping');
    } catch (_) {
      feedback.hidden = false;
      feedback.textContent = '暂时无法保存喜欢，请稍后再试。';
    } finally {
      busy = false;
      button.removeAttribute('aria-disabled');
    }
  });

  function closeEmoji() {
    if (emojiPop instanceof HTMLElement) emojiPop.hidden = true;
    if (emojiToggle) emojiToggle.setAttribute('aria-expanded', 'false');
  }

  var replyTrigger;
  function cancelReply() {
    var trigger = replyTrigger;
    clearReply();
    setDocked(false);
    if (trigger?.isConnected) trigger.focus();
    else bodyInput?.focus();
  }

  compose?.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (emojiPop && !emojiPop.hidden) {
      closeEmoji();
      emojiToggle?.focus();
    } else if (parentInput?.value) {
      cancelReply();
    } else if (compose.classList.contains('is-docked')) {
      undockAtReadingPosition(bodyInput);
    } else return;
    event.preventDefault();
  });

  function clearReply() {
    replyTrigger = null;
    if (parentInput instanceof HTMLInputElement) parentInput.value = '';
    if (replyBanner instanceof HTMLElement) replyBanner.hidden = true;
    if (replyTargetName) replyTargetName.textContent = '';
    if (replyQuote instanceof HTMLElement) {
      replyQuote.textContent = '';
      replyQuote.hidden = true;
    }
  }

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof Element)) return;

    // 2. 点击「回复」进入盖楼模式
    var replyBtn = target.closest('[data-comment-reply-btn]');
    if (replyBtn) {
      var id = replyBtn.getAttribute('data-reply-id') || '';
      var author = replyBtn.getAttribute('data-reply-author') || '';
      if (id && parentInput instanceof HTMLInputElement) {
        setDocked(true);
        replyTrigger = replyBtn;
        parentInput.value = id;
        if (replyTargetName) replyTargetName.textContent = '@' + author;
        if (replyQuote instanceof HTMLElement) {
          var commentText = replyBtn.closest('.cmt-item')?.querySelector('[data-comment-text]');
          var quote = commentText instanceof HTMLElement ? commentText.innerText.trim() : '';
          if (!quote && commentText?.querySelector('img')) quote = '[图片]';
          replyQuote.textContent = quote;
          replyQuote.hidden = !quote;
          replyQuote.scrollTop = 0;
        }
        if (replyBanner instanceof HTMLElement) replyBanner.hidden = false;
        showPreview(false);
        if (bodyInput instanceof HTMLTextAreaElement) {
          bodyInput.focus({ preventScroll: true });
          revealDockField();
        }
      }
      return;
    }

    if (target.closest('[data-reply-cancel]')) {
      cancelReply();
      return;
    }

    // 3. Emoji 表情面板开关与插入
    if (target.closest('[data-emoji-toggle]')) {
      if (emojiPop instanceof HTMLElement) {
        var nextHidden = !emojiPop.hidden;
        emojiPop.hidden = nextHidden;
        if (emojiToggle) emojiToggle.setAttribute('aria-expanded', String(!nextHidden));
      }
      return;
    }

    var emoBtn = target.closest('[data-emoji-insert]');
    if (emoBtn && bodyInput instanceof HTMLTextAreaElement) {
      showPreview(false);
      var emo = emoBtn.getAttribute('data-emoji-insert') || '';
      var start = bodyInput.selectionStart ?? bodyInput.value.length;
      var end = bodyInput.selectionEnd ?? bodyInput.value.length;
      bodyInput.value = bodyInput.value.slice(0, start) + emo + bodyInput.value.slice(end);
      var cursor = start + emo.length;
      bodyInput.setSelectionRange(cursor, cursor);
      bodyInput.focus();
      closeEmoji();
      return;
    }

    if (!target.closest('[data-emoji-wrap]')) {
      closeEmoji();
    }
  });

  // 4. 头像加载失败自动回退到默认头像（严格遵守 CSP，无需内联 onerror）
  function fallbackAvatar(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.dataset.fallbackApplied === '1') return;
    var fallback = img.getAttribute('data-fallback-src');
    if (!fallback || img.getAttribute('src') === fallback) return;
    img.dataset.fallbackApplied = '1';
    img.src = fallback;
  }

  function applyAvatarFallbacks(container) {
    var avatarImgs = container.querySelectorAll('img[data-comment-avatar]');
    for (var i = 0; i < avatarImgs.length; i++) {
      var imgEl = avatarImgs[i];
      if (imgEl instanceof HTMLImageElement && imgEl.complete && imgEl.naturalWidth === 0) {
        fallbackAvatar(imgEl);
      }
    }
  }

  function flashComment(id) {
    var el = id && document.getElementById(id);
    if (!el) return;
    el.classList.add('is-flash');
    setTimeout(function () { el.classList.remove('is-flash'); }, 2200);
  }

  var stopTrackingAnchor;
  function openCommentAnchor(useQuery = false) {
    stopTrackingAnchor?.();
    var anchorId = window.location.hash.slice(1) || (useQuery && root.dataset.commentFocus);
    if (!anchorId) return;
    var comment = document.getElementById(anchorId);
    if (anchorId === 'comments-title' || anchorId.startsWith('replies-comment_')) {
      if (comment && root.contains(comment)) {
        comment.focus({ preventScroll: true });
        comment.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      return;
    }
    if (!/^comment_[0-9A-HJKMNP-TV-Z]{26}$/.test(anchorId)) return;
    if (!comment || !root.contains(comment)) {
      // 旧评论锚点若落在其他页，只重定向一次，由服务端从可见评论中定位。
      var anchorUrl = new URL(window.location.href);
      if (anchorUrl.searchParams.get('ci') !== anchorId) {
        anchorUrl.searchParams.set('ci', anchorId);
        window.location.replace(anchorUrl.href);
      }
      return;
    }

    comment.focus({ preventScroll: true });
    flashComment(anchorId);
    var frame = 0;
    var align = function () {
      frame = 0;
      if (comment.isConnected) comment.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    var schedule = function () {
      if (!frame) frame = requestAnimationFrame(align);
    };
    var observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(document.body);
    observer?.observe(root);
    var stopEvents = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    var stop = function () {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('load', schedule);
      stopEvents.forEach(function (event) { window.removeEventListener(event, stop, true); });
      stopTrackingAnchor = undefined;
    };
    stopEvents.forEach(function (event) { window.addEventListener(event, stop, { capture: true, passive: true }); });
    window.addEventListener('load', schedule);
    var timeout = setTimeout(stop, 3000);
    stopTrackingAnchor = stop;
    align();
    schedule();
  }

  window.addEventListener('hashchange', function () { openCommentAnchor(); });
  openCommentAnchor(true);
})();
