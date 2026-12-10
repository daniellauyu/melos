// Melos 评论区交互：楼中楼回复、Emoji 表情插入、记住访客信息与新评论定位高亮（严格遵守 CSP script-src 'self'）。
(function () {
  if (window.__melosCommentsLoaded) return;
  window.__melosCommentsLoaded = true;

  var PROFILE_KEY = 'melos_comment_profile';
  var root = document.querySelector('[data-comments-root]');
  if (!root) return;

  var form = root.querySelector('[data-comment-form]');
  var notice = root.querySelector('[data-comment-notice]');
  var busy = false;
  var authorInput = root.querySelector('[data-comment-author]');
  var emailInput = root.querySelector('[data-comment-email]');
  var urlInput = root.querySelector('[data-comment-url]');
  var bodyInput = root.querySelector('[data-comment-body]');
  var rememberInput = root.querySelector('[data-comment-remember]');
  var parentInput = root.querySelector('[data-reply-parent]');
  var replyBanner = root.querySelector('[data-reply-banner]');
  var replyTargetName = root.querySelector('[data-reply-target-name]');
  var emojiPop = root.querySelector('[data-emoji-pop]');
  var emojiToggle = root.querySelector('[data-emoji-toggle]');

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

  if (form instanceof HTMLFormElement && notice && typeof fetch === 'function') {
    root.addEventListener('submit', async function (event) {
      var submitted = event.target;
      if (!(submitted instanceof HTMLFormElement)) return;
      var removing = submitted.matches('[data-comment-remove]');
      if (submitted !== form && !removing) return;
      event.preventDefault();
      if (busy || (removing && !window.confirm('确定要移除这条评论吗？'))) return;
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
      submitButton.disabled = true;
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
        showNotice(status === 'deleted' ? notice : feedback, result.textContent.trim(), success ? 'is-ok' : 'is-err');
        if (success) {
          var list = root.querySelector('[data-comment-list]');
          var nextList = next.querySelector('[data-comment-list]');
          if (list && nextList) {
            list.replaceWith(nextList);
            applyAvatarFallbacks(nextList);
          }
        }
        if (!removing && submittedComment) {
          if (bodyInput instanceof HTMLTextAreaElement && bodyInput.value === values.get('body')) {
            bodyInput.value = '';
            clearReply();
          }
        }
      } catch (_) {
        showNotice(feedback, removing ? '未能确认删除结果，请刷新后查看。' : '未能确认评论提交结果，请刷新后查看。', 'is-err');
      } finally {
        busy = false;
        submitButton.disabled = false;
      }
    });
  }

  function showNotice(element, message, state) {
    element.classList.toggle('is-ok', state === 'is-ok');
    element.classList.toggle('is-err', state === 'is-err');
    element.hidden = false;
    element.textContent = message;
  }

  function closeEmoji() {
    if (emojiPop instanceof HTMLElement) emojiPop.hidden = true;
    if (emojiToggle) emojiToggle.setAttribute('aria-expanded', 'false');
  }

  function clearReply() {
    if (parentInput instanceof HTMLInputElement) parentInput.value = '';
    if (replyBanner instanceof HTMLElement) replyBanner.hidden = true;
    if (replyTargetName) replyTargetName.textContent = '';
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
        parentInput.value = id;
        if (replyTargetName) replyTargetName.textContent = '@' + author;
        if (replyBanner instanceof HTMLElement) replyBanner.hidden = false;
        if (form instanceof HTMLElement) {
          form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (bodyInput instanceof HTMLTextAreaElement) {
          setTimeout(function () {
            bodyInput.focus();
          }, 200);
        }
      }
      return;
    }

    if (target.closest('[data-reply-cancel]')) {
      clearReply();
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

  document.addEventListener(
    'error',
    function (e) {
      var target = e.target;
      if (target instanceof HTMLImageElement && target.hasAttribute('data-comment-avatar')) {
        fallbackAvatar(target);
      }
    },
    true,
  );

  function applyAvatarFallbacks(container) {
    var avatarImgs = container.querySelectorAll('img[data-comment-avatar]');
    for (var i = 0; i < avatarImgs.length; i++) {
      var imgEl = avatarImgs[i];
      if (imgEl instanceof HTMLImageElement && imgEl.complete && imgEl.naturalWidth === 0) {
        fallbackAvatar(imgEl);
      }
    }
  }
  applyAvatarFallbacks(root);

  // 5. 提交成功后短暂高亮刚发布的新评论
  if (window.location.hash && window.location.hash.startsWith('#comment_')) {
    var el = document.getElementById(window.location.hash.slice(1));
    if (el) {
      el.classList.add('is-flash');
      setTimeout(function () {
        el.classList.remove('is-flash');
      }, 2200);
    }
  }
})();
