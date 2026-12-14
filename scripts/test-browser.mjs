// Optional production smoke test. Use a local playwright-core and a disposable Chrome profile.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

async function verifySidebarTracking(page) {
  await page.setViewportSize({ width: 1440, height: 680 });
  // Give each rail a distinct height so the test exercises top and bottom docking together.
  await page.addStyleTag({ content: `
    .aria-main { min-height: 2700px; }
    .aria-footer { min-height: 520px; }
    [data-sidebar-side="left"] .aside-card { height: 76px; }
    [data-sidebar-side="right"] .aside-card { height: 200px; }
  ` });
  const read = () => page.evaluate(() => {
    const bounds = selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height };
    };
    return { y: window.scrollY, height: window.innerHeight, header: bounds('.aria-header').height,
      main: bounds('.aria-main'), left: bounds('[data-sidebar-side="left"]'), right: bounds('[data-sidebar-side="right"]') };
  });
  async function scroll(y) {
    await page.evaluate(async y => {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, y);
    return read();
  }
  const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 2, `${label}: ${actual} ≠ ${expected}`);
  const initial = await scroll(0);
  const top = initial.header + 20;
  const bottom = initial.height - 20;
  assert.ok(initial.left.height + top < bottom && initial.right.height + top > bottom);
  const docked = await scroll(initial.main.top + 1100);
  near(docked.left.top, top, '短栏顶部固定');
  near(docked.right.bottom, bottom, '长栏末尾固定');
  const farther = await scroll(docked.y + 120);
  near(farther.left.top, docked.left.top, '继续向下时短栏仍固定');
  near(farther.right.bottom, docked.right.bottom, '继续向下时长栏仍固定');
  await page.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebars-docked.png'), animations: 'disabled' });
  const reverse = await scroll(farther.y - 70);
  near(reverse.right.bottom, farther.right.bottom + 70, '反向后长栏随页面滚动');
  const returned = await scroll(reverse.y - 300);
  near(returned.right.top, top, '反向滚到顶边重新固定');
  near(returned.left.top, top, '短栏仍在顶栏下方');

  const released = await scroll(initial.main.bottom - (top + initial.left.height - 72));
  near(released.left.bottom, released.main.bottom, '左栏在正文底部释放');
  near(released.right.bottom, released.main.bottom, '右栏在正文底部释放');
  const end = await scroll(released.y + 40);
  near(end.left.bottom, end.main.bottom, '继续向下时左栏随正文离开');
  near(end.right.bottom, end.main.bottom, '继续向下时右栏随正文离开');
  await page.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebars-content-end.png'), animations: 'disabled' });

  await page.setViewportSize({ width: 1024, height: 680 });
  await scroll(900);
  assert.equal(await page.locator('.aria-aside-secondary').evaluate(el => getComputedStyle(el).translate), 'none');
  await page.setViewportSize({ width: 375, height: 680 });
  await scroll(900);
  for (const rail of await page.locator('.aria-aside').all()) {
    assert.equal(await rail.evaluate(el => getComputedStyle(el).translate), 'none');
  }
}

export async function verifySidebarEditor(origin, cookie, adminEntry) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  const url = origin + adminEntry + '/theme?theme=aria&tab=aside';
  const order = list => list.evaluate(el => Array.from(el.querySelectorAll('input:checked'), input => input.value));
  const open = async (width, hasTouch) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name, value, url: origin }]);
    const page = await context.newPage();
    await page.goto(url);
    return page;
  };
  const save = page => Promise.all([
    page.waitForURL(/tab=aside.*msg=/u),
    page.getByRole('button', { name: '保存侧边栏与博主设置' }).click(),
  ]);
  try {
    const desktop = await open(1440, false);
    const left = desktop.getByRole('list', { name: '左侧栏', exact: true });
    const right = desktop.getByRole('list', { name: '右侧栏', exact: true });
    assert.deepEqual(await order(left), ['updated', 'categories', 'popular', 'countdown']);
    const moved = left.getByRole('button', { name: '调整左侧栏的分类目录顺序' });
    const first = left.getByRole('button', { name: '调整左侧栏的最近更新顺序' });
    await moved.scrollIntoViewIfNeeded();
    await first.scrollIntoViewIfNeeded();
    const source = await moved.boundingBox();
    const target = await first.boundingBox();
    await desktop.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await desktop.mouse.down();
    await desktop.mouse.move(target.x + target.width / 2, target.y + 4, { steps: 12 });
    await desktop.mouse.up();
    assert.deepEqual(await order(left), ['categories', 'updated', 'popular', 'countdown']);
    await left.getByRole('button', { name: '调整左侧栏的热门文章顺序' }).press('ArrowUp');
    const desktopOrder = ['categories', 'popular', 'updated', 'countdown'];
    assert.deepEqual(await order(left), desktopOrder);
    const moments = right.getByRole('switch', { name: '最近动态', exact: true });
    await moments.uncheck();
    assert.deepEqual(await order(right), ['author', 'popular', 'countdown']);
    await moments.check();
    assert.deepEqual(await order(right), ['author', 'popular', 'countdown', 'moments']);
    await moments.uncheck();
    await desktop.locator('.sidebar-sort-columns').first().screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebar-editor-desktop.png') });
    const [popup] = await Promise.all([
      desktop.waitForEvent('popup'),
      desktop.getByRole('button', { name: '预览未保存设置' }).click(),
    ]);
    await popup.getByText('未保存的主题设置预览').waitFor();
    assert.deepEqual(await popup.locator('[data-sidebar-side="left"] .aside-card-head').allTextContents(),
      ['分类目录', '热门文章', '最近更新', '人生倒计时']);
    await popup.close();
    await save(desktop);
    assert.deepEqual(await order(left), desktopOrder);
    assert.deepEqual(await order(right), ['author', 'popular', 'countdown']);

    const links = desktop.locator('[data-sidebar-page="links"]');
    await links.locator('summary').click();
    await links.getByRole('radio', { name: '自定义左右侧栏' }).check();
    const leftOnLinks = links.getByRole('list', { name: '左侧栏', exact: true });
    for (const card of ['author', 'updated']) {
      await leftOnLinks.locator(`input[value="${card}"]`).check();
    }
    await leftOnLinks.getByRole('button', { name: '调整左侧栏的最近更新顺序' }).press('ArrowUp');
    await links.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'inner-sidebar-settings.png') });
    await save(desktop);
    await links.locator('summary').click();
    assert.deepEqual(await order(leftOnLinks), ['updated', 'author']);
    const friendPage = await desktop.context().newPage();
    await friendPage.goto(origin + '/links.html');
    const leftAside = friendPage.locator('[data-sidebar-side="left"]');
    assert.equal(await leftAside.locator('.aside-card').count(), 2);
    const main = await friendPage.locator('.aria-main').boundingBox();
    assert.ok((await leftAside.boundingBox()).x < main.x);
    await friendPage.close();
    await links.getByRole('radio', { name: /^使用默认布局/u }).check();
    await save(desktop);

    const phone = await open(375, true);
    const phoneLeft = phone.getByRole('list', { name: '左侧栏', exact: true });
    assert.deepEqual(await order(phoneLeft), desktopOrder);
    const grip = phoneLeft.getByRole('button', { name: '调整左侧栏的热门文章顺序' });
    const topGrip = phoneLeft.getByRole('button', { name: '调整左侧栏的分类目录顺序' });
    await grip.scrollIntoViewIfNeeded();
    await topGrip.scrollIntoViewIfNeeded();
    const start = await grip.boundingBox();
    const end = await topGrip.boundingBox();
    const devtools = await phone.context().newCDPSession(phone);
    await devtools.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: start.x + start.width / 2, y: start.y + start.height / 2 }],
    });
    await devtools.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: end.x + end.width / 2, y: end.y + 4 }],
    });
    await devtools.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const phoneOrder = ['popular', 'categories', 'updated', 'countdown'];
    assert.deepEqual(await order(phoneLeft), phoneOrder);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 375);
    await phoneLeft.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebar-editor-mobile.png') });
    await save(phone);
    assert.deepEqual(await order(phoneLeft), phoneOrder);
  } finally {
    await browser.close();
  }
}

export async function verifyIndependentSidebars(origin, layout) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.route('https://example.org/author-cover.svg', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 400"><rect width="900" height="400" fill="#235b8f"/><path fill="#7091a8" d="M0 275 220 91 370 232 620 43 900 255V400H0Z"/><path fill="#274154" d="M0 340 310 188 485 300 690 190 900 330V400H0Z"/></svg>',
    }));
    await page.goto(origin);
    const main = await page.locator('.aria-main').boundingBox();
    const left = page.locator('[data-sidebar-side="left"]');
    const right = page.locator('[data-sidebar-side="right"]');
    if (layout !== 'right') {
      const box = await left.boundingBox();
      assert.ok(box.x + box.width < main.x, layout + ' 左侧栏');
    } else assert.equal(await left.count(), 0);
    if (layout === 'three' || layout === 'right') {
      assert.ok((await right.boundingBox()).x > main.x + main.width, layout + ' 右侧栏');
    } else assert.equal(await right.isVisible(), false);
    await page.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebars-' + layout + '.png'), animations: 'disabled' });
    if (layout === 'three') {
      const card = right.locator('.aria-author-card');
      const banner = card.locator('.author-banner');
      const avatar = card.locator('.author-avatar');
      await banner.locator('img').evaluate(img => img.decode());
      const coverBox = await banner.boundingBox();
      const avatarBox = await avatar.boundingBox();
      assert.ok(Math.abs(coverBox.width / coverBox.height - 9 / 4) < 0.03);
      assert.ok(avatarBox.width > 62);
      assert.ok(avatarBox.y > coverBox.y && coverBox.y + coverBox.height > avatarBox.y + avatarBox.height);
      assert.match(await banner.evaluate(el => getComputedStyle(el, '::after').backgroundImage), /linear-gradient/u);
      assert.match(await banner.evaluate(el => getComputedStyle(el, '::before').maskImage), /linear-gradient/u);
      await page.emulateMedia({ colorScheme: 'dark' });
      await card.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'author-cover-dark.png') });
      await page.emulateMedia({ colorScheme: 'light' });
      await card.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'author-cover-light.png') });
      assert.equal(await page.locator('[data-aria-life-list] .life-bar').count(), 8);
      await page.setViewportSize({ width: 375, height: 850 });
      for (const aside of [left, right]) {
        assert.equal(await aside.locator('.aside-card:visible').count(), 2);
        await aside.locator('.aria-aside-toggle').click();
        assert.equal(await aside.locator('.aside-card:visible').count(), 4);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
      const mobileCover = await banner.boundingBox();
      assert.ok(Math.abs(mobileCover.width / mobileCover.height - 9 / 4) < 0.03);
      await card.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'author-cover-mobile.png') });
      await page.screenshot({ path: join(process.env.MELOS_BROWSER_DIR, 'sidebars-three-mobile.png'), animations: 'disabled' });
      await verifySidebarTracking(page);
    }
  } finally {
    await browser.close();
  }
}

export async function verifyLayout(origin, columns) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const dir = process.env.MELOS_BROWSER_DIR;
  await mkdir(dir, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  try {
    const widths = columns === '2' ? [320, 375, 390, 430, 820, 821, 1024, 1440] : [375, 1440];
    for (const width of widths) {
      const mobile = width < 600;
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: mobile, reducedMotion: 'reduce' });
      page.setDefaultTimeout(3500);
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.route(/^https:\/\/example\.org\/(first|second)\.svg$/, route => route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="480"><rect width="900" height="480" fill="#245372"/><circle cx="450" cy="240" r="120" fill="' + (route.request().url().includes('first') ? '#ff9754' : '#a8e3ca') + '"/></svg>',
      }));
      if (columns === '2' && [320, 375, 1440].includes(width)) {
        await verifyMoments(page, origin, width, dir);
        if (width === 320) {
          const noScript = await browser.newPage({ viewport: { width, height: 900 }, javaScriptEnabled: false });
          try {
            await noScript.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
            await noScript.goto(origin + '/moments/moment_' + '5'.padStart(26, '0'));
            assert.equal(await noScript.locator('[data-moment-gallery-item]:visible').count(), 11);
            assert.equal(await noScript.locator('[data-moment-gallery-toggle]').isVisible(), false);
          } finally {
            await noScript.close();
          }
        }
      }
      if (columns === '2' && [320, 1440].includes(width)) {
        await verifyPublicPages(page, origin, width, dir);
        await verifyFriends(page, origin, width, dir);
        if (width === 320) await verifyCommentNavigationAndSubmit(page, origin, dir);
      }
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        for (const path of columns === '2' ? ['/', '/archives/demo-1.html'] : ['/']) {
          await page.goto(origin + path);
          const name = [columns, width, colorScheme, path === '/' ? 'home' : 'article'].join('-');
          await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name);
          assert.equal(await page.locator('html').getAttribute('data-mode') === 'dark', colorScheme === 'dark', name);
          if (path !== '/') {
            assert.equal(await page.locator('.prose').first().evaluate(el => getComputedStyle(el).fontSize), width <= 820 ? '16px' : '18px');
            if (mobile) {
              const scrollable = await page.locator('.prose table').evaluate(table => {
                table.scrollLeft = 50;
                return table.scrollLeft > 0;
              });
              assert.ok(scrollable, name + ' 宽表格应独立滚动');
            }
            if (colorScheme === 'light' && [375, 1440].includes(width)) {
              await verifyTools(page, mobile, join(dir, name));
              await verifyReading(page, mobile, origin + path, join(dir, name + '-reading.png'));
            }
            if (colorScheme === 'light' && [320, 375, 1440].includes(width)) {
              await verifyFooter(page, mobile, join(dir, name));
            }
            continue;
          }
          if (columns === '2' && width === 375 && colorScheme === 'light') {
            const toggle = page.locator('.aria-aside-toggle');
            const visible = page.locator('.aria-aside .aside-card:visible');
            assert.equal(await visible.count(), 2);
            assert.equal(await page.locator('.aria-site-stats-card').isVisible(), false);
            await toggle.tap();
            assert.ok(await visible.count() > 2);
            assert.equal(await page.locator('.aria-site-stats-card').isVisible(), true);
            await toggle.tap();
            assert.equal(await visible.count(), 2);
            await page.evaluate(() => window.scrollTo(0, 0));
          }
          if (width === 320) {
            assert.ok(await page.locator('.feed-tabs').evaluate(tabs => tabs.scrollWidth <= tabs.clientWidth));
          }
          if (width === 1440 && colorScheme === 'light') {
            assert.equal(await page.getByRole('region', { name: '精选文章' }).isVisible(), true);
            assert.equal(await page.locator('.aria-header').getByRole('link', { name: '随机文章', exact: true }).isVisible(), true);
            if (columns === '1') {
              assert.equal(await page.locator('.aria-home-author').textContent(), '演示作者');
            } else {
              const fallback = page.locator('.aria-author-card .author-banner');
              assert.equal(await fallback.locator('img').count(), 0);
              assert.match(await fallback.evaluate(el => getComputedStyle(el).backgroundImage), /gradient/u);
              const popular = page.getByRole('region', { name: '热门文章' });
              assert.match(await popular.textContent(), /Demo 2\s*43 次/u);
              assert.doesNotMatch(await popular.textContent(), /Demo 21|900 次/u);
              await popular.screenshot({ path: join(dir, columns + '-1440-popular.png') });
            }
          }
          const pinned = page.locator('.feed-item:has(.pin-badge)').first();
          assert.ok(await pinned.isVisible(), name + ' 置顶');
          assert.equal(await pinned.locator('.feed-thumb').count(), 0);
          assert.equal(await pinned.evaluate(el => el.classList.contains('is-text-only')), true);
          const tracks = await page.locator('.aria-container').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
          assert.equal(tracks, width === 1440 ? Number(columns) : width === 1024 ? 2 : 1, name);
          if (width === 1440 && colorScheme === 'dark' && columns !== '1') {
            const remaining = await page.locator('.aria-container').evaluate(container => {
              container.querySelector('.aria-aside').replaceChildren();
              return getComputedStyle(container).gridTemplateColumns.split(' ').length;
            });
            assert.equal(remaining, Number(columns) - 1, name + ' 空主侧栏');
          }
          if (colorScheme === 'dark' || columns !== '2') continue;
          const toggle = page.locator('[data-menu-toggle]').first();
          if (mobile) await toggle.tap();
          else await toggle.press('Enter');
          assert.equal(await toggle.getAttribute('aria-expanded'), 'true', name);
          await page.locator('.site-menu-panel a').first().click({ trial: true });
          await toggle.press('Escape');
          assert.equal(await toggle.getAttribute('aria-expanded'), 'false', name);
          await page.keyboard.press('Control+k');
          const input = page.locator('[data-search-input]');
          await input.fill('Example');
          await page.locator('[data-search-results] a').first().waitFor();
          await input.press('ArrowDown');
          await input.press('Escape');
          await input.waitFor({ state: 'hidden' });
        }
      }
      await page.close();
    }
    console.log('Chrome 布局检查通过', columns, widths);
  } finally {
    await browser.close();
  }
}

async function verifyReading(page, mobile, url, screenshot) {
  const links = page.locator(mobile ? '.mobile-toc-list a' : '.aria-aside .toc-link');
  assert.equal(await links.count(), 26);
  if (mobile) await page.locator('[data-mobile-toc-open]').tap();
  await links.nth(15).click();
  await page.waitForFunction(() => document.querySelectorAll('.aria-aside a[href="#heading-16"][aria-current="location"], .mobile-toc-list a[href="#heading-16"][aria-current="location"]').length === 2);
  const offset = await page.evaluate(() => document.querySelector('#heading-16').getBoundingClientRect().top
    - document.querySelector('.aria-header').getBoundingClientRect().height);
  assert.ok(Math.abs(offset - 15) < 2, '锚点偏移 ' + offset);
  if (mobile) {
    assert.ok(await page.evaluate(() => {
      const dock = document.querySelector('.aria-float-actions').getBoundingClientRect();
      const toc = document.querySelector('[data-mobile-toc-open]').getBoundingClientRect();
      return dock.left === 0 && toc.top >= dock.top && toc.right < document.querySelector('.aria-float-btn').getBoundingClientRect().left;
    }));
  }
  await page.screenshot({ path: screenshot });
  const progress = () => page.locator('#aria-progress-bar').evaluate(el => parseFloat(el.style.width));
  const before = await progress();
  assert.ok(before > 35 && before < 80, String(before));
  await page.goto(url + '?return');
  await page.locator('.aria-resume').click();
  await page.waitForFunction(() => document.querySelector('#aria-progress-bar').style.width !== '0%');
  assert.ok(Math.abs(await progress() - before) < 1);
  await page.goto(url + '#heading-7');
  assert.equal(await page.locator('.aria-resume').count(), 0);
  await page.waitForFunction(() => document.querySelector('a[href="#heading-7"][aria-current]'));
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(() => document.querySelector('a[href="#heading-26"][aria-current]'));
  assert.equal(await progress(), 100);
  await page.goto(url);
  assert.equal(await page.locator('.aria-resume').count(), 0);
}

async function verifyTools(page, mobile, path) {
  const focus = page.locator('[data-reading-focus]');
  await focus.click();
  assert.equal(await focus.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('.aria-header').isHidden());
  assert.ok(await page.locator('.aria-aside').first().isHidden());
  assert.ok(await page.locator('.aria-footer').isHidden());
  assert.equal(await page.locator('[data-mobile-toc-open]').isVisible(), mobile);
  assert.equal(await page.locator('.aria-focus-toc').isVisible(), !mobile);
  if (mobile) {
    await page.locator('[data-mobile-toc-open]').click();
    await page.locator('#melos-mobile-toc[open]').waitFor();
    await page.keyboard.press('Escape');
  } else {
    const dimensions = await page.locator('.aria-focus-toc').evaluate(toc => {
      const main = toc.nextElementSibling.getBoundingClientRect();
      return { left: toc.getBoundingClientRect().right < main.left, width: main.width };
    });
    assert.ok(dimensions.left && dimensions.width > 800);
  }
  const expand = page.locator('.aria-expand-code').first();
  await expand.scrollIntoViewIfNeeded();
  assert.equal(await expand.getAttribute('aria-expanded'), 'false');
  await page.screenshot({ path: path + '-focus.png' });
  await expand.click();
  assert.equal(await expand.getAttribute('aria-expanded'), 'true');
  const pre = page.locator('[data-reading-id] pre').first();
  assert.ok(await pre.evaluate(el => el.scrollWidth > el.clientWidth && el.clientHeight > 240));
  await expand.click();
  assert.equal(await expand.getAttribute('aria-expanded'), 'false');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async text => { window.copiedText = text; } } }));
  const copy = page.locator('.aria-copy-code').first();
  await copy.click();
  await page.getByText('已复制', { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => window.copiedText), await pre.locator('code').textContent());
  const anchor = page.locator('[data-copy-anchor]').first();
  await anchor.click();
  await page.waitForFunction(() => window.copiedText === location.origin + location.pathname + '#heading-1');
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('denied'); };
    Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false });
  });
  await copy.click();
  await page.getByText('复制失败', { exact: true }).first().waitFor();
  await anchor.click();
  await page.getByLabel('章节链接复制失败').waitFor();
  await page.evaluate(() => Object.defineProperty(document, 'execCommand', { value: command => command === 'copy' }));
  await copy.click();
  await page.getByText('已复制', { exact: true }).first().waitFor();
  const first = page.locator('[data-reading-id] img').first();
  if (mobile) await first.tap();
  else await first.press('Enter');
  const dialog = page.locator('#melos-lightbox');
  await dialog.waitFor();
  assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '1 / 2');
  await dialog.locator('[data-lb-img]').evaluate(img => img.decode());
  await dialog.locator('[data-lb-zoom]').click();
  assert.ok(await dialog.locator('.melos-lb-stage').evaluate(el => el.scrollWidth > el.clientWidth));
  await page.keyboard.press('ArrowRight');
  assert.equal(await dialog.locator('[data-lb-zoom]').getAttribute('aria-pressed'), 'false');
  assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '2 / 2');
  await dialog.locator('[data-lb-img]').evaluate(img => img.decode());
  await page.screenshot({ path: path + '-gallery.png' });
  await dialog.locator('[data-lb-next]').click();
  assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '1 / 2');
  if (mobile) {
    await dialog.locator('.melos-lb-stage').evaluate(stage => {
      const touch = x => new Touch({ identifier: 1, target: stage, clientX: x, clientY: 80 });
      stage.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(240)] }));
      stage.dispatchEvent(new TouchEvent('touchend', { changedTouches: [touch(60)] }));
    });
    assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '2 / 2');
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await focus.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await focus.getAttribute('aria-pressed'), 'false');
  assert.ok(await page.locator('.aria-header').isVisible());
}

async function verifyFooter(page, mobile, path) {
  const retry = page.getByRole('button', { name: /备用图.*重试/ });
  await page.locator('[data-reading-id] p').filter({ has: page.locator('img[alt="备用图"], .reading-image-retry') }).scrollIntoViewIfNeeded();
  await retry.waitFor();
  await page.route('https://example.org/retry.svg', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>',
  }));
  await retry.press('Enter');
  const recovered = page.getByRole('button', { name: '预览图片 备用图' });
  await recovered.evaluate(img => img.decode());
  await recovered.press('Enter');
  assert.equal(await page.locator('[data-lb-counter]').textContent(), '3 / 3');
  await page.keyboard.press('Escape');
  await page.locator('.article-attribution').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: path + '-footer.png' });
  const reply = page.locator('[data-comment-reply-btn]').first();
  const editor = page.locator('[data-comment-body]');
  const parent = page.locator('[data-reply-parent]');
  if (mobile) await reply.tap();
  else await reply.press('Enter');
  assert.equal(await parent.inputValue(), await reply.getAttribute('data-reply-id'));
  assert.equal(await page.locator('[data-reply-target-name]').textContent(), '@读者');
  assert.match(await page.locator('[data-reply-quote]').textContent(), /测试留言/);
  assert.ok(await editor.evaluate(el => document.activeElement === el));
  const slot = page.locator('[data-comment-compose-slot]');
  assert.ok((await slot.boundingBox()).height < 65, '停靠后的原位置只保留一行提示');
  await editor.fill('保留未发送的正文');
  const dock = page.locator('[data-comment-dock]');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const readingPosition = await page.evaluate(() => window.scrollY);
  if (mobile) await dock.tap();
  else await dock.click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await dock.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => window.scrollY), readingPosition, '取消停靠后停留在阅读位置');
  assert.equal(await editor.inputValue(), '保留未发送的正文');
  assert.equal(await parent.inputValue(), await reply.getAttribute('data-reply-id'));
  await dock.click();
  assert.match(await page.locator('[data-comment-compose]').getAttribute('class'), /is-docked/u);
  await editor.focus();
  if (mobile) {
    assert.equal(await page.locator('.aria-float-actions').isVisible(), false);
    assert.equal(await page.locator('[data-mobile-toc-open]').isVisible(), false);
  }
  await page.screenshot({ path: path + '-reply.png' });
  if (mobile) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 360 });
    await page.waitForFunction(() => {
      const box = document.querySelector('[data-comment-body]').getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    });
    await page.setViewportSize(viewport);
  }
  await page.locator('[data-emoji-toggle]').click();
  await page.keyboard.press('Escape');
  assert.ok(await parent.inputValue());
  await page.keyboard.press('Escape');
  assert.equal(await parent.inputValue(), '');
  assert.ok(await reply.evaluate(el => document.activeElement === el));
  await reply.click();
  await page.locator('[data-reply-cancel]').click();
  assert.ok(await reply.evaluate(el => document.activeElement === el));
  assert.equal(await editor.inputValue(), '保留未发送的正文');
  assert.ok(await page.locator('.aria-float-actions').isVisible());
}

async function verifyMoments(page, origin, width, dir) {
  const momentId = number => 'moment_' + String(number).padStart(26, '0');
  const card = number => page.locator('[data-moment-id="' + momentId(number) + '"]');
  let retryAllowed = false;
  await page.route(/^https:\/\/example\.org\/moment-\d+\.svg$/, async route => {
    const number = Number(route.request().url().match(/(\d+)\.svg$/)[1]);
    if (!retryAllowed && (number === 2 || number === 11)) return route.abort();
    const [w, h] = [[900, 350], [320, 900], [200, 1600]][(number - 1) % 3];
    return route.fulfill({ contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${number * 29},65%,45%)"/><circle cx="50%" cy="50%" r="25%" fill="white" opacity=".6"/></svg>`,
    });
  });
  await page.goto(origin + '/moments/' + momentId(1));
  await card(1).waitFor();
  const single = card(1).locator('.moment-gallery');
  assert.equal(await single.locator('li').count(), 1);
  await single.scrollIntoViewIfNeeded();
  assert.equal(await single.locator('img').evaluate(el => getComputedStyle(el).objectFit), 'cover');

  for (const [number, total, columns] of [[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 2], [7, 5, 3], [8, 6, 3], [9, 7, 3], [10, 8, 3], [6, 9, 3], [5, 11, 3]]) {
    await page.goto(origin + '/moments/' + momentId(number));
    const grid = card(number).locator('.moment-gallery');
    assert.equal(await grid.locator('li').count(), total);
    const square = await grid.locator('li > :is(a, button)').first().boundingBox();
    assert.ok(square && Math.abs(square.width - square.height) < 1, total + ' 张的缩略图应为正方形');
    assert.equal(await card(number).locator('[data-moment-gallery-toggle]:visible').count(), total > 9 ? 1 : 0);
    assert.equal(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.goto(origin + '/moments/' + momentId(5));
  const gallery = card(5).locator('.moment-gallery');
  const toggle = card(5).locator('[data-moment-gallery-toggle]');
  assert.equal(await gallery.locator('li:visible').count(), 9);
  await toggle.click();
  assert.equal(await gallery.locator('li:visible').count(), 11);
  await toggle.click();
  const first = gallery.locator('[data-moment-gallery-item]').first();
  const broken = gallery.getByRole('button', { name: '样图 2 · 加载失败，重试' });
  await broken.waitFor();
  assert.equal(await first.getAttribute('href'), 'https://example.org/moment-1.svg');
  await gallery.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: join(dir, width + '-moment-grid.png') });
  if (width < 600) await first.tap();
  else await first.press('Enter');
  const dialog = page.locator('#melos-lightbox');
  assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '1 / 11');
  if (width < 600) {
    await dialog.locator('.melos-lb-stage').evaluate(stage => {
      const touch = x => new Touch({ identifier: 1, target: stage, clientX: x, clientY: 100 });
      stage.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(50)] }));
      stage.dispatchEvent(new TouchEvent('touchend', { changedTouches: [touch(210)] }));
    });
  } else await page.keyboard.press('ArrowLeft');
  assert.equal(await dialog.locator('[data-lb-counter]').textContent(), '11 / 11');
  const retry = dialog.locator('[data-lb-retry]');
  await retry.waitFor();
  retryAllowed = true;
  await retry.click();
  await dialog.locator('img').evaluate(el => el.decode());
  await dialog.locator('[data-lb-zoom]').click();
  assert.equal(await dialog.locator('[data-lb-zoom]').getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: join(dir, width + '-moment-preview.png') });
  await page.keyboard.press('Escape');
  await broken.click();
  await gallery.locator('img').nth(1).evaluate(el => el.decode());
  assert.ok(await gallery.locator('a').nth(1).evaluate(el => document.activeElement === el));
  await page.goto(origin + '/journals.html');
  const widths = await page.locator('.moments-timeline').evaluate(timeline => {
    const gallery = timeline.querySelector('.moment-gallery[data-columns="3"]');
    const card = gallery.parentElement;
    const cardStyle = getComputedStyle(card);
    return {
      timeline: timeline.getBoundingClientRect().width,
      main: timeline.parentElement.clientWidth,
      gallery: gallery.getBoundingClientRect().width,
      galleryArea: card.clientWidth - parseFloat(cardStyle.paddingLeft) - parseFloat(cardStyle.paddingRight),
    };
  });
  assert.ok(Math.abs(widths.main - widths.timeline) < 1, JSON.stringify(widths));
  assert.ok(Math.abs(Math.min(widths.galleryArea, 34 * 16) - widths.gallery) < 1, JSON.stringify(widths));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (width === 1440) await page.screenshot({ path: join(dir, 'moments-timeline-desktop.png') });
  await page.goto(origin + '/archives/demo-20.html');
  const title = page.locator('.article-head h1');
  assert.match(await title.textContent(), /VeryLongTitle/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.ok(await title.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: join(dir, width + '-long-title.png') });
}

async function verifyPublicPages(page, origin, width, dir) {
  await page.goto(origin);
  const root = page.locator('nav.site-menu');
  const toggle = root.getByRole('button', { name: '导航子菜单' });
  const nested = root.getByRole('button', { name: '文章子菜单' });
  const archive = root.getByRole('link', { name: '归档', exact: true });
  if (width === 1440) {
    const frame = page.locator('.aria-header-frame');
    for (const [size, layout, panel] of [[789, 'grid', 'static'], [791, 'flex', 'absolute']]) {
      await frame.evaluate((el, value) => { el.style.width = value + 'px'; }, size);
      assert.equal(await frame.locator('.aria-header-inner').evaluate(el => getComputedStyle(el).display), layout);
      assert.equal(await root.locator('.site-menu-panel').first().evaluate(el => getComputedStyle(el).position), panel);
    }
    for (const size of [1009, 1011]) {
      await frame.evaluate((el, value) => { el.style.width = value + 'px'; }, size);
      assert.equal(await frame.locator('.aria-search-pill').isVisible(), size > 1010);
    }
    await frame.evaluate(el => el.style.removeProperty('width'));
    await toggle.hover();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.locator('main').hover({ position: { x: 12, y: 12 } });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.press('Enter');
    await nested.press('Enter');
    await archive.focus();
    await archive.press('Escape');
    assert.ok(await nested.evaluate(el => document.activeElement === el));
    await nested.press('Enter');
  } else {
    await toggle.tap();
    await nested.tap();
  }
  await archive.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.screenshot({ path: join(dir, width + '-navigation.png') });
  await archive.click();
  await page.waitForURL('**/archives.html');
  const long = page.locator('.arc-tl-title').filter({ hasText: 'VeryLongTitle' });
  assert.ok(await long.evaluate(el => el.scrollWidth <= el.clientWidth));
  const summary = page.locator('.arc-tl-wrap').filter({ has: long }).locator('summary');
  await summary.press('Enter');
  assert.equal(await long.isVisible(), false);
  await summary.press('Enter');
  assert.equal(await long.isVisible(), true);
  await long.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(dir, width + '-archive.png') });

  for (const path of ['/categories.html', '/categories/%E9%9A%8F%E7%AC%94.html', '/tags.html', '/tags/Melos.html', '/about.html']) {
    const response = await page.goto(origin + path);
    assert.equal(response.status(), 200, path);
    await page.locator('main h1').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, path);
  }

  const missing = await page.goto(origin + '/missing-public-fixture');
  assert.equal(missing.status(), 404);
  await page.getByRole('link', { name: '返回首页' }).waitFor();
  await page.screenshot({ path: join(dir, width + '-not-found.png') });
  const search = page.locator('.nf-search');
  await search.getByRole('searchbox').fill('Example');
  await search.getByRole('button').click();
  await page.waitForURL('**/search?q=Example');
  await page.locator('.result-card').first().waitFor();
  const pagination = page.locator('.result-pagination a[rel=next]');
  const next = await pagination.getAttribute('href');
  assert.ok(next.includes('p=2'));
  const input = page.locator('#site-search-query');
  await input.fill('Z'.repeat(100));
  await page.locator('.result-empty').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.screenshot({ path: join(dir, width + '-search-empty.png') });
  await page.route(url => url.searchParams.get('view') === 'results' && url.searchParams.get('q') === 'offline-fixture', route => route.abort());
  await input.fill('offline-fixture');
  await page.locator('[data-page-search-error]').waitFor();
  assert.equal(await page.locator('[data-search-page] [data-search-results]').isVisible(), false);
  await input.fill('Z'.repeat(100));
  await page.locator('.result-empty').waitFor();
  await input.fill('');
  assert.equal(await page.locator('[data-search-page] [data-search-results]').isVisible(), false);
}

async function verifyFriends(page, origin, width, dir) {
  await page.goto(origin + '/links.html');
  const hero = page.locator('.friend-hero');
  const pause = page.locator('[data-friend-hero-pause]');
  const track = page.locator('.avatar-track').first();
  assert.equal(await pause.isVisible(), false);
  assert.equal(await track.evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pause.waitFor();
  const apply = hero.getByRole('button', { name: '申请友链' });
  await apply.focus();
  assert.equal(await track.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  await pause.press('Enter');
  assert.equal(await pause.textContent(), '继续动画');
  await pause.evaluate(el => el.blur());
  assert.equal(await track.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  await pause.press('Enter');
  await pause.evaluate(el => el.blur());
  if (width === 1440) {
    await page.mouse.move(0, 0);
    assert.equal(await track.evaluate(el => getComputedStyle(el).animationPlayState), 'running');
    await hero.hover();
    assert.equal(await track.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  }
  const card = page.locator('.friend-card').first();
  await card.scrollIntoViewIfNeeded();
  await card.locator('img').waitFor({ state: 'hidden' });
  assert.match(await card.locator('.friend-avatar').textContent(), /示/u);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await hero.screenshot({ path: join(dir, width + '-friends.png'), animations: 'disabled' });

  await apply.press('Enter');
  const dialog = page.getByRole('dialog', { name: '申请友链' });
  const form = dialog.locator('form[data-friend-form]');
  const blog = form.locator('[name="url"]');
  const backlink = form.locator('[name="backlink"]');
  await blog.fill('https://blog.example.org');
  await backlink.fill('https://blog.example.org/links');
  await form.locator('[name="placement"]').selectOption('home');
  assert.equal(await backlink.inputValue(), await blog.inputValue());
  await form.locator('[name="placement"]').selectOption('page');
  assert.equal(await backlink.inputValue(), 'https://blog.example.org/links');
  await page.route(url => url.pathname === '/api/links/apply', route => route.abort());
  await form.getByRole('button', { name: '检查反链' }).click();
  await page.waitForFunction(() => document.querySelector('[data-check-status]').textContent.includes('仍可提交'));
  await page.keyboard.press('Escape');
  assert.ok(await apply.evaluate(el => el === document.activeElement));
  await apply.press('Enter');
  assert.equal(await blog.inputValue(), 'https://blog.example.org');
  await dialog.screenshot({ path: join(dir, width + '-friend-application.png') });
  await page.keyboard.press('Escape');

  await page.goto(origin + '/');
  const footer = page.locator('[data-footer-friends]');
  const footerTrack = footer.locator('[data-friend-scroll]');
  const footerPause = footer.locator('[data-friend-scroll-pause]');
  await footerTrack.scrollIntoViewIfNeeded();
  await footerPause.waitFor();
  await footerPause.press('Enter');
  assert.match(await footerPause.getAttribute('aria-label'), /继续/u);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await footerPause.waitFor({ state: 'hidden' });
  await footer.locator('[data-friend-scroll-next]').click();
  await page.waitForFunction(() => document.querySelector('[data-friend-scroll]').scrollLeft > 0);
  await footer.screenshot({ path: join(dir, width + '-footer-friends.png') });
}

async function verifyCommentNavigationAndSubmit(page, origin, dir) {
  const path = '/archives/demo-1.html';
  await page.goto(origin + path);
  const list = page.locator('[data-comment-list]');
  const replyPages = list.getByRole('navigation', { name: '读者的回复分页' });
  await replyPages.getByRole('link', { name: '下一页' }).press('Enter');
  await page.waitForURL(/rp=2.*#replies-comment_/u);
  await page.waitForFunction(() => document.activeElement.id.startsWith('replies-comment_'));
  const pages = list.getByRole('navigation', { name: '评论分页', exact: true });
  await pages.getByRole('link', { name: '下一页' }).press('Enter');
  await page.waitForURL(/cp=2.*#comments-title/u);
  await page.waitForFunction(() => document.activeElement.id === 'comments-title');

  await page.goto(origin + path);
  await list.locator('[data-comment-reply-btn]').first().tap();
  const form = page.locator('[data-comment-form]');
  const body = form.locator('[data-comment-body]');
  const notice = page.locator('[data-comment-notice]');
  const send = form.getByRole('button', { name: '提交', exact: true });
  const comment = '仅本地回归使用的待审回复';
  await form.locator('[data-comment-author]').fill('浏览器访客');
  await body.fill(comment);
  await page.route(origin + '/comments/submit', route => route.abort(), { times: 1 });
  await send.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-comment-notice]').textContent.includes('未能确认'));
  assert.equal(await body.inputValue(), comment);
  assert.ok(await form.locator('[data-reply-parent]').inputValue());
  assert.ok(await send.evaluate(el => document.activeElement === el));
  await send.press('Enter');
  await list.getByText(comment).waitFor();
  assert.equal(await body.inputValue(), '');
  assert.match(await notice.textContent(), /审核通过后显示/u);
  await page.waitForFunction(() => document.activeElement.id.startsWith('comment_'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.screenshot({ path: join(dir, '320-comment-pending.png') });
  const other = await page.context().browser().newPage();
  try {
    await other.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const response = await other.goto(origin + path);
    assert.doesNotMatch(await response.text(), new RegExp(comment, 'u'));
  } finally {
    await other.close();
  }
}

export async function verifyAdminSettings(origin, cookie, adminEntry) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  const dir = process.env.MELOS_BROWSER_DIR;
  await mkdir(dir, { recursive: true });
  try {
    for (const width of [375, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600 });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const [name, value] = cookie.split('=');
      await context.addCookies([{ name, value, url: origin }]);
      const page = await context.newPage();
      await page.goto(origin + adminEntry + '/theme?theme=aria&tab=reading');
      const nav = page.getByRole('navigation', { name: '主题设置分组' });
      await nav.getByRole('group', { name: '文章阅读' }).getByRole('link', { name: '文章排版' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const field = page.locator(width < 600 ? '#mobileFontSize' : '#fontSize');
      const saved = await field.inputValue();
      await field.fill('20');
      await page.screenshot({ path: join(dir, width + '-admin-reading-settings.png'), fullPage: true });
      const button = page.getByRole('button', { name: '预览未保存设置' });
      const [popup] = await Promise.all([page.waitForEvent('popup'), button.click()]);
      await popup.getByText('未保存的主题设置预览').waitFor();
      assert.equal(await popup.locator('.prose').first().evaluate(el => getComputedStyle(el).fontSize), '20px');
      assert.equal(await popup.locator('[data-like-post], [data-comment-form]').count(), 0);
      await popup.screenshot({ path: join(dir, width + '-admin-unsaved-preview.png') });
      await popup.evaluate(() => {
        window.scrollTo(0, 2000);
        window.dispatchEvent(new Event('pagehide'));
      });
      assert.equal(await popup.evaluate(() => localStorage.getItem('melos_aria_reading')), null);
      await popup.close();
      assert.equal(await field.inputValue(), '20');
      await page.reload();
      assert.equal(await field.inputValue(), saved);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

export async function verifyModeMenuKeyboardAndA11y(origin) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/');
    const toggle = page.locator('[data-aria-mode-toggle]').first();
    if (await toggle.count()) {
      await toggle.focus();
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      const opts = page.locator('[data-aria-mode-picker].is-open [data-aria-mode-option]');
      await opts.first().focus();
      await page.keyboard.press('End');
      assert.ok(await opts.last().evaluate(el => document.activeElement === el));
      await page.keyboard.press('Home');
      assert.ok(await opts.first().evaluate(el => document.activeElement === el));
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    }
    const unnamedButtons = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button')).filter(b =>
        b.offsetParent !== null && !b.textContent?.trim() && !b.getAttribute('aria-label') && !b.getAttribute('title'),
      ).length,
    );
    assert.equal(unnamedButtons, 0, '存在缺少可访问名称的可见按钮');
    await context.close();
  } finally {
    await browser.close();
  }
}
