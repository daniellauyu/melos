/* Melos 后台评论设置：国家 -> 城市级联地区选择器（支持地区屏蔽与地区先审后发多个实例） */
(function () {
  var pickers = document.querySelectorAll('[data-region-picker]');
  if (!pickers.length) return;

  function initPicker(root) {
    var countryEl = root.querySelector('[data-region-country]');
    var cityEl = root.querySelector('[data-region-city]');
    var customWrapEl = root.querySelector('[data-region-custom-wrap]');
    var customCityEl = root.querySelector('[data-region-custom-city]');
    var addBtn = root.querySelector('[data-region-add]');
    var listEl = root.querySelector('[data-region-list]');
    var emptyEl = root.querySelector('[data-region-empty]');
    var fieldEl = root.querySelector('[data-region-value]');
    if (
      !(countryEl instanceof HTMLSelectElement) ||
      !(cityEl instanceof HTMLSelectElement) ||
      !(customCityEl instanceof HTMLInputElement) ||
      !(addBtn instanceof HTMLButtonElement) ||
      !(listEl instanceof HTMLElement) ||
      !(fieldEl instanceof HTMLInputElement)
    ) {
      return;
    }

    var catalog = [];
    try {
      catalog = JSON.parse(root.getAttribute('data-catalog') || '[]');
    } catch (_) {
      catalog = [];
    }

    var rules = [];
    try {
      var initial = JSON.parse(fieldEl.value || '[]');
      if (Array.isArray(initial)) {
        rules = initial
          .filter(function (r) { return r && typeof r.country === 'string'; })
          .map(function (r) {
            return {
              country: String(r.country).trim().toUpperCase(),
              city: typeof r.city === 'string' ? r.city.trim() : '',
            };
          });
      }
    } catch (_) {
      rules = [];
    }

    function countryName(code) {
      for (var i = 0; i < catalog.length; i++) {
        if (catalog[i].code === code) return catalog[i].name;
      }
      return code;
    }

    function populateCities(code) {
      var found = null;
      for (var i = 0; i < catalog.length; i++) {
        if (catalog[i].code === code) {
          found = catalog[i];
          break;
        }
      }
      cityEl.innerHTML = '';

      var allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = '全部地区（整个国家）';
      cityEl.appendChild(allOpt);

      var cities = found && Array.isArray(found.cities) ? found.cities : [];
      for (var j = 0; j < cities.length; j++) {
        var opt = document.createElement('option');
        opt.value = cities[j];
        opt.textContent = cities[j];
        cityEl.appendChild(opt);
      }

      var customOpt = document.createElement('option');
      customOpt.value = '__custom__';
      customOpt.textContent = '其他城市 / 省份（手动输入）…';
      cityEl.appendChild(customOpt);

      if (customWrapEl instanceof HTMLElement) customWrapEl.hidden = true;
      customCityEl.value = '';
    }

    function syncHidden() {
      fieldEl.value = JSON.stringify(rules);
    }

    function renderRules() {
      listEl.innerHTML = '';
      if (emptyEl instanceof HTMLElement) {
        emptyEl.hidden = rules.length > 0;
      }
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i];
        var tag = document.createElement('span');
        tag.className = 'region-tag';

        var text = document.createElement('span');
        text.textContent = rule.city
          ? countryName(rule.country) + ' · ' + rule.city
          : countryName(rule.country) + '（全部地区）';
        tag.appendChild(text);

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'region-tag-remove';
        btn.setAttribute('aria-label', '移除 ' + text.textContent);
        btn.setAttribute('data-remove-index', String(i));
        btn.innerHTML =
          '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><use href="/admin-icons.svg#close"></use></svg>';
        tag.appendChild(btn);

        listEl.appendChild(tag);
      }
      syncHidden();
    }

    countryEl.addEventListener('change', function () {
      populateCities(countryEl.value);
    });

    cityEl.addEventListener('change', function () {
      var isCustom = cityEl.value === '__custom__';
      if (customWrapEl instanceof HTMLElement) customWrapEl.hidden = !isCustom;
      if (isCustom) {
        customCityEl.focus();
      } else {
        customCityEl.value = '';
      }
    });

    addBtn.addEventListener('click', function () {
      var country = countryEl.value.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) return;
      var city = cityEl.value === '__custom__' ? customCityEl.value.trim().slice(0, 60) : cityEl.value.trim();
      if (cityEl.value === '__custom__' && !city) {
        customCityEl.focus();
        return;
      }
      var exists = rules.some(function (r) {
        return r.country === country && r.city.toLowerCase() === city.toLowerCase();
      });
      if (!exists) {
        rules.push({ country: country, city: city });
        renderRules();
      }
      if (cityEl.value === '__custom__') {
        customCityEl.value = '';
      }
    });

    listEl.addEventListener('click', function (e) {
      var target = e.target instanceof Element ? e.target.closest('[data-remove-index]') : null;
      if (!target) return;
      var idx = Number(target.getAttribute('data-remove-index'));
      if (Number.isInteger(idx) && idx >= 0 && idx < rules.length) {
        rules.splice(idx, 1);
        renderRules();
      }
    });

    populateCities(countryEl.value);
    renderRules();
  }

  for (var i = 0; i < pickers.length; i++) {
    initPicker(pickers[i]);
  }
})();
