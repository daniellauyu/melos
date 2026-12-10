// Melos 评论区交互：楼中楼回复、Emoji 表情插入、记住访客信息与新评论定位高亮（严格遵守 CSP script-src 'self'）。
(function () {
  if (window.__melosCommentsLoaded) return;
  window.__melosCommentsLoaded = true;

  var PROFILE_KEY = 'melos_comment_profile';
  var root = document.querySelector('[data-comments-root]');
  if (!root) return;

  var form = root.querySelector('[data-comment-form]');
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

  if (form instanceof HTMLFormElement) {
    form.addEventListener('submit', function () {
      try {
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
    });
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

  var avatarImgs = root.querySelectorAll('img[data-comment-avatar]');
  for (var i = 0; i < avatarImgs.length; i++) {
    var imgEl = avatarImgs[i];
    if (imgEl instanceof HTMLImageElement && imgEl.complete && imgEl.naturalWidth === 0) {
      fallbackAvatar(imgEl);
    }
  }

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
