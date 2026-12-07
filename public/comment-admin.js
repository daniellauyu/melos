(() => {
  const selectAll = document.querySelector('#comment-select-all');
  const output = document.querySelector('[data-comment-count]');
  const picks = Array.from(document.querySelectorAll('[name="selection"]'));
  const update = () => {
    const count = picks.filter((input) => input.checked).length;
    if (selectAll) {
      selectAll.checked = count === picks.length;
      selectAll.indeterminate = count > 0 && count < picks.length;
    }
    if (output) output.textContent = `已选 ${count} 条`;
  };
  picks.forEach((input) => input.addEventListener('change', update));
  selectAll?.addEventListener('change', () => {
    for (const input of picks) input.checked = selectAll.checked;
    update();
  });
})();
