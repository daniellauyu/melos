(() => {
  const form = document.querySelector('#theme-install-form');
  if (!form) return;
  const input = form.querySelector('#theme-package');
  const status = form.querySelector('#theme-package-status');
  const submit = form.querySelector('button[value="install"]');
  let request;
  submit.disabled = true;
  input.addEventListener('change', async () => {
    request?.abort();
    submit.disabled = true;
    status.hidden = !input.files.length;
    if (status.hidden) return;

    const pending = new AbortController();
    request = pending;
    status.className = 'notice';
    status.textContent = '正在检查主题包…';
    const data = new FormData(form);
    data.set('action', 'inspect');
    try {
      const response = await fetch(window.location.pathname, { method: 'POST', body: data, signal: pending.signal });
      const result = await response.json();
      if (pending.signal.aborted) return;
      if (!response.ok) throw new Error(result.message || '主题包校验失败。');
      status.textContent = [
        `${result.name}（${result.id}）`,
        result.previousVersion ? `从 ${result.previousVersion} 更新到 ${result.version}` : `安装 ${result.version}`,
        `兼容 ${result.layout} 布局`,
      ].join(' · ');
      submit.querySelector('[data-button-label]').textContent = result.previousVersion ? '确认更新' : '确认安装';
      submit.querySelector('use').setAttribute('href', result.previousVersion ? '/admin-icons.svg#refresh' : '/admin-icons.svg#upload');
      submit.disabled = false;
    } catch (error) {
      if (pending.signal.aborted) return;
      status.className = 'error';
      status.textContent = error.message || '无法检查主题包。';
    }
  });
})();
