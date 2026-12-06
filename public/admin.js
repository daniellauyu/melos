// 后台辅助脚本：显示/隐藏密码、生成强密码、复制一次性 API Token。
(function () {
  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!(target instanceof HTMLElement)) return;

    var toggle = target.getAttribute('data-toggle');
    if (toggle) {
      var input = document.getElementById(toggle);
      if (input) {
        var reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        target.textContent = reveal ? '隐藏' : '显示';
      }
    }

    if (target.getAttribute('data-generate') === 'password') {
      var pw = document.getElementById('password');
      var userEl = document.getElementById('username');
      var username = userEl ? userEl.value : '';
      var generated = generate(username);
      if (pw) {
        pw.type = 'text';
        pw.value = generated;
        var toggleBtn = document.querySelector('[data-toggle="password"]');
        if (toggleBtn) toggleBtn.textContent = '隐藏';
      }
      var confirm = document.getElementById('confirm');
      if (confirm) confirm.value = generated;
    }

    var copyId = target.getAttribute('data-copy');
    if (copyId) {
      var el = document.getElementById(copyId);
      var text = el ? (el.textContent || '').trim() : '';
      if (text && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          var prev = target.textContent;
          target.textContent = '已复制';
          setTimeout(function () { target.textContent = prev; }, 1600);
        });
      }
    }
  });

  function generate(username) {
    var upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    var lower = 'abcdefghijkmnopqrstuvwxyz';
    var digit = '23456789';
    var symbol = '!@#$%^&*-_=+?';
    var all = upper + lower + digit + symbol;
    var rnd = new Uint32Array(64);
    for (var attempt = 0; attempt < 50; attempt++) {
      crypto.getRandomValues(rnd);
      var pick = function (set, i) { return set[rnd[i] % set.length]; };
      var chars = [pick(upper, 0), pick(lower, 1), pick(digit, 2), pick(symbol, 3)];
      for (var i = 4; i < 20; i++) chars.push(pick(all, i));
      for (var k = chars.length - 1; k > 0; k--) {
        var j = rnd[k + 20] % (k + 1);
        var tmp = chars[k];
        chars[k] = chars[j];
        chars[j] = tmp;
      }
      var pw = chars.join('');
      if (isStrong(pw, username)) return pw;
    }
    return '';
  }

  function isStrong(pw, username) {
    if (pw.length < 12 || pw.length > 128) return false;
    var classes = (/[a-z]/.test(pw) ? 1 : 0) + (/[A-Z]/.test(pw) ? 1 : 0) + (/[0-9]/.test(pw) ? 1 : 0) + (/[^a-zA-Z0-9]/.test(pw) ? 1 : 0);
    if (classes < 3) return false;
    if (username && pw.toLowerCase().indexOf(username.toLowerCase()) !== -1) return false;
    if (/(.)\1\1/.test(pw)) return false;
    return true;
  }
})();
