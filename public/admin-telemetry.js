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

  // 3. 埋点详情
  const dialog = document.getElementById('va-event-dialog');
  if (dialog && typeof dialog.showModal === 'function') {
    const title = dialog.querySelector('[data-sheet-title]');
    const fields = dialog.querySelector('[data-sheet-fields]');
    const navigation = dialog.querySelector('[data-sheet-navigation]');
    const navigationSection = dialog.querySelector('[data-sheet-navigation-section]');
    const ipButton = dialog.querySelector('[data-sheet-ip-link]');
    const timeFormat = new Intl.DateTimeFormat('zh-CN', {
      timeZone: dialog.dataset.timezone, dateStyle: 'short', timeStyle: 'medium',
    });

    function formatTime(value) {
      const time = Date.parse(value);
      return Number.isFinite(time) ? timeFormat.format(time) : '未记录';
    }

    function formatExit(visit) {
      return formatTime(visit?.leftAt) + (visit?.exitInferred ? '（按下一页进入时间）' : '');
    }

    function formatDuration(value) {
      if (typeof value !== 'number') return '未记录';
      const seconds = Math.round(value / 1000);
      if (value > 0 && seconds === 0) return '<1秒';
      const minutes = Math.floor(seconds / 60);
      const hours = Math.floor(minutes / 60);
      return (hours ? hours + '小时' : '') + (minutes ? minutes % 60 + '分' : '') + seconds % 60 + '秒';
    }

    function formatScrollDepth(depth) {
      return Number.isInteger(depth) && depth >= 0 && depth <= 100 ? depth + '%' : '未记录';
    }

    function tableRow(values, field = false) {
      const row = document.createElement('tr');
      for (const [index, value] of values.entries()) {
        const cell = document.createElement(field && index === 0 ? 'th' : 'td');
        if (field && index === 0) cell.scope = 'row';
        cell.textContent = value === undefined || value === '' ? '—' : value;
        row.append(cell);
      }
      return row;
    }

    dialog.querySelectorAll('[data-sheet-close]').forEach(button => {
      button.addEventListener('click', () => dialog.close());
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });

    document.querySelectorAll('[data-event-detail]').forEach(button => {
      button.addEventListener('click', () => {
        let record;
        try {
          record = JSON.parse(button.dataset.eventDetail);
        } catch {
          return;
        }

        const visit = record.kind === 'visit';
        title.textContent = visit ? '页面访问详情' : '后台登录详情';
        const details = visit ? [
          ['页面', record.entry],
          ['来源', record.view?.reload ? '页面刷新' : (record.view?.from ?? record.ref)],
          ['进入时间', formatTime(record.at)],
          ['退出时间', formatExit(record.view)],
          ['有效停留', formatDuration(record.dwellMs)],
          ['滚动深度', formatScrollDepth(record.view?.scrollDepth)],
        ] : [
          ['登录时间', formatTime(record.at)],
          ['登录结果', record.via === 'login-ok' ? '成功' : '失败'],
          ['原因', record.reason],
        ];
        details.push(
          [visit ? '访客' : '账号', record.actor || (record.vid ? '匿名 ' + record.vid.slice(0, 6) : '匿名访客')],
          ['IP 地址', record.gpc ? '未记录（GPC）' : record.ip],
          ['地区', record.geo],
          ['设备', { desktop: '电脑', mobile: '手机', tablet: '平板' }[record.device]],
          ['浏览器', record.browser],
          ['User-Agent', record.userAgent ?? '未记录'],
        );
        fields.replaceChildren(...details.map(values => tableRow(values, true)));

        const routeRows = (record.navigation ?? []).map(step => tableRow([
          step.path, step.reload ? '页面刷新' : (step.from ?? step.ref), formatTime(step.at), formatExit(step), formatDuration(step.dwellMs),
          formatScrollDepth(step.scrollDepth),
        ]));
        if (visit && routeRows.length === 0) {
          for (const [path, duration] of Object.entries(record.pages ?? {})) {
            routeRows.push(tableRow([path, '—', '未记录', '未记录', formatDuration(duration), '未记录']));
          }
        }
        navigationSection.hidden = routeRows.length === 0;
        navigation.replaceChildren(...routeRows);

        ipButton.hidden = !record.ip;
        if (record.ip) ipButton.href = ipButton.dataset.eventsBase + '?q=' + encodeURIComponent(record.ip) + '&range=180';
        dialog.showModal();
      });
    });
  }
})();
