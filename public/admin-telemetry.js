(() => {
  // 1. 筛选表单变脏高亮（提醒用户点击「查看」生效）
  document.querySelectorAll('form.pfilter').forEach((form) => {
    const submit = form.querySelector('[data-filter-submit]');
    const initial = new URLSearchParams(new FormData(form)).toString();
    const updateDirty = () => {
      const current = new URLSearchParams(new FormData(form)).toString();
      form.classList.toggle('is-dirty', current !== initial);
      if (submit) submit.classList.toggle('is-dirty', current !== initial);
    };
    form.addEventListener('input', updateDirty);
    form.addEventListener('change', updateDirty);
  });

  // 2. 横向滚动阴影标记
  document.querySelectorAll('.va-table-wrap').forEach((wrap) => {
    const sync = () => {
      wrap.classList.toggle('is-x', wrap.scrollLeft > 2);
    };
    wrap.addEventListener('scroll', sync, { passive: true });
    sync();
  });

  // 3. 埋点明细详情弹窗（页面停留条 + 原始 JSON + 只看这个 IP 反查）
  const dialog = document.getElementById('va-event-dialog');
  if (dialog && typeof dialog.showModal === 'function') {
    const titleEl = dialog.querySelector('[data-sheet-title]');
    const pagesWrap = dialog.querySelector('[data-sheet-pages]');
    const pagesSection = dialog.querySelector('[data-sheet-pages-section]');
    const jsonEl = dialog.querySelector('[data-sheet-json]');
    const ipBtn = dialog.querySelector('[data-sheet-ip-link]');
    const closeBtns = dialog.querySelectorAll('[data-sheet-close]');

    const fmtDuration = (ms) => {
      const n = Math.max(0, Math.round(Number(ms) || 0));
      if (n === 0) return '0秒';
      if (n < 1000) return '<1秒';
      const sec = Math.round(n / 1000);
      if (sec < 60) return `${sec}秒`;
      const min = Math.floor(sec / 60);
      const rem = sec % 60;
      if (min < 60) return rem ? `${min}分${rem}秒` : `${min}分`;
      const hr = Math.floor(min / 60);
      const remM = min % 60;
      return remM ? `${hr}小时${remM}分` : `${hr}小时`;
    };

    closeBtns.forEach((btn) => btn.addEventListener('click', () => dialog.close()));
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });

    document.querySelectorAll('[data-event-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-event-detail');
        if (!raw) return;
        let rec;
        try {
          rec = JSON.parse(raw);
        } catch {
          return;
        }
        if (titleEl) {
          const kindText = rec.kind === 'login' ? (rec.via === 'login-ok' ? '登录成功' : '登录失败') : '页面访问会话';
          titleEl.textContent = `${kindText} · ${rec.at || ''}`;
        }
        if (pagesWrap && pagesSection) {
          pagesWrap.innerHTML = '';
          const entries = rec.pages && typeof rec.pages === 'object'
            ? Object.entries(rec.pages).sort((a, b) => Number(b[1]) - Number(a[1]))
            : [];
          if (entries.length > 0) {
            pagesSection.hidden = false;
            const maxMs = Math.max(1, ...entries.map(([, v]) => Number(v) || 0));
            for (const [path, ms] of entries) {
              const row = document.createElement('div');
              row.className = 'va-page-row';
              const pct = Math.max(4, Math.round(((Number(ms) || 0) / maxMs) * 100));
              const label = document.createElement('span');
              label.className = 'va-page-path';
              label.textContent = path;
              label.title = path;
              const barWrap = document.createElement('span');
              barWrap.className = 'va-page-bar';
              const barFill = document.createElement('span');
              barFill.style.width = `${pct}%`;
              barWrap.appendChild(barFill);
              const dur = document.createElement('span');
              dur.className = 'va-page-dur';
              dur.textContent = fmtDuration(ms);
              row.append(label, barWrap, dur);
              pagesWrap.appendChild(row);
            }
          } else {
            pagesSection.hidden = true;
          }
        }
        if (jsonEl) {
          jsonEl.textContent = JSON.stringify(rec, null, 2);
        }
        if (ipBtn) {
          const base = ipBtn.getAttribute('data-events-base') || '/admin/events';
          if (rec.ip) {
            ipBtn.hidden = false;
            ipBtn.setAttribute('href', `${base}?q=${encodeURIComponent(rec.ip)}&range=180`);
          } else {
            ipBtn.hidden = true;
          }
        }
        dialog.showModal();
      });
    });
  }
})();
