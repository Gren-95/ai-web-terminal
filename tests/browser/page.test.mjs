import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { BASE_URL, closeMenu, menuEntry, openBrowser, openMenu, openPage, openTab, screenText, showKeys, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should load without script errors and show the tool bar', async () => {
  const { page, context, errors } = await openPage(browser);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#cw-bar button')].filter((b) => b.checkVisibility({ visibilityProperty: true })).map((b) => b.textContent));
  assert.deepEqual(buttons, ['Menu', 'Keys', 'File']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should run typed commands in the terminal', async () => {
  const { page, context } = await openPage(browser);
  await typeLine(page, 'echo typed-$((40+2))');
  assert.match(await screenText(page), /typed-42/);
  await context.close();
});

test('should fill the page width with the terminal', async () => {
  const { page, context } = await openPage(browser);
  const box = await page.evaluate(() => document.getElementById('terminal-container').getBoundingClientRect().toJSON());
  assert.equal(box.x, 0);
  assert.equal(box.width, 1100);
  await context.close();
});

test('should send the right sequence for each key button on a phone', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, 'cat -v');
  for (const name of ['Escape', 'Tab', 'Shift Tab', 'Up', 'Down', 'Left', 'Right']) {
    await page.click(`#cw-bar button[aria-label="${name}"]`);
  }
  await page.waitForTimeout(500);
  assert.match(await screenText(page), /\^\[\s+\^\[\[Z\^\[\[A\^\[\[B\^\[\[D\^\[\[C/);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
  await page.click('#cw-bar button[aria-label="Control C"]');
  await context.close();
});

test('should keep the key buttons behind the Keys button until it is pressed', async () => {
  for (const phone of [false, true]) {
    const { page, context } = await openPage(browser, { phone });
    const toggle = page.locator('#cw-bar button[aria-controls="cw-keys"]');
    const escape = page.locator('#cw-bar button[aria-label="Escape"]');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await escape.isVisible(), false);
    assert.equal(await page.evaluate(() => document.getElementById('cw-keys').inert), true);
    await toggle.click();
    await page.waitForTimeout(400);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await escape.isVisible(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('claude-web-keys')), 'on');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
    await page.reload();
    await page.waitForFunction(() => window.term && document.querySelector('button[aria-label="Open the menu"]'));
    await page.waitForTimeout(700);
    assert.equal(await escape.isVisible(), true);
    await toggle.click();
    await page.waitForTimeout(400);
    assert.equal(await escape.isVisible(), false);
    await context.close();
  }
});

test('should change the text size from the menu and remember it', async () => {
  const { page, context } = await openPage(browser);
  const before = await page.evaluate(() => ({ size: window.term.options.fontSize, cols: window.term.cols }));
  await openMenu(page);
  await page.click('#cw-menu button[aria-label="Larger text"]');
  await page.click('#cw-menu button[aria-label="Larger text"]');
  const after = await page.evaluate(() => ({ size: window.term.options.fontSize, cols: window.term.cols }));
  assert.equal(after.size, before.size + 2);
  assert.ok(after.cols < before.cols);
  await page.reload();
  await page.waitForFunction(() => window.term);
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => window.term.options.fontSize), before.size + 2);
  await context.close();
});

test('should shrink the page to the visible area when a phone keyboard opens', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await typeLine(page, 'for i in $(seq 60); do echo line $i; done');
  const rowsBefore = await page.evaluate(() => window.term.rows);
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    Object.defineProperty(viewport, 'height', { get: () => 400, configurable: true });
    Object.defineProperty(viewport, 'offsetTop', { get: () => 30, configurable: true });
    viewport.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(600);
  const state = await page.evaluate(() => {
    const body = document.body.getBoundingClientRect();
    const bar = document.getElementById('cw-bar').getBoundingClientRect();
    const buffer = window.term.buffer.active;
    return { top: body.top, height: body.height, barBottom: bar.bottom, rows: window.term.rows, atBottom: buffer.viewportY === buffer.baseY, cursorRow: buffer.cursorY };
  });
  assert.equal(state.top, 30);
  assert.equal(state.height, 400);
  assert.equal(state.barBottom, 430);
  assert.ok(state.rows < rowsBefore);
  assert.ok(state.atBottom);
  assert.equal(state.cursorRow, state.rows - 1);
  await context.close();
});

test('should mark the tab title when the bell rings in a hidden tab', async () => {
  const { page, context } = await openPage(browser);
  const title = await page.title();
  await typeLine(page, "printf '\\a'");
  assert.equal(await page.title(), title);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }));
  await typeLine(page, "printf '\\a'");
  assert.ok((await page.title()).startsWith('● '));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.title(), title);
  await context.close();
});

test('should pass the session name from the URL to the command', async () => {
  const plain = await openPage(browser);
  assert.match(await screenText(plain.page), /session-arg=none/);
  await plain.context.close();
  const named = await openPage(browser, { path: '/?arg=blog' });
  assert.match(await screenText(named.page), /session-arg=blog/);
  await named.context.close();
});

test('should list sessions and open a new one from the picker', async () => {
  const { page, context } = await openPage(browser);
  await openTab(page, 'Sessions');
  await page.waitForSelector('#cw-sessions li a');
  const links = await page.evaluate(() => [...document.querySelectorAll('#cw-sessions li a')].map((a) => a.getAttribute('href')));
  assert.deepEqual(links, ['/', '/?arg=blog', '/?arg=other']);
  await page.fill('#cw-sessions input', 'bad name!');
  await page.click('#cw-sessions button[type=submit]');
  assert.ok(!page.url().includes('arg='));
  await page.fill('#cw-sessions input', 'fresh_1');
  await page.click('#cw-sessions button[type=submit]');
  await page.waitForURL('**/?arg=fresh_1');
  await context.close();
});

test('should offer an installable manifest and icons on menu entries', async () => {
  const { page, context } = await openPage(browser);
  const session = await context.newCDPSession(page);
  const manifest = await session.send('Page.getAppManifest');
  assert.deepEqual(manifest.errors, []);
  assert.match(manifest.url, /manifest\.webmanifest$/);
  await openMenu(page);
  const icons = await page.evaluate(() => document.querySelectorAll('#cw-menu .cw-menu-item svg.cw-icon').length);
  const entries = await page.evaluate(() => document.querySelectorAll('#cw-menu .cw-menu-item').length);
  assert.equal(icons, entries);
  await context.close();
});

test('should apply sticky Ctrl and Alt to the next typed character only', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const ctrl = page.locator('#cw-bar button[aria-label^="Control, for"]');
  const alt = page.locator('#cw-bar button[aria-label^="Alt, for"]');
  await showKeys(page);
  await typeLine(page, 'cat -v');
  await ctrl.click();
  assert.equal(await ctrl.getAttribute('aria-pressed'), 'true');
  await page.keyboard.type('a');
  assert.equal(await ctrl.getAttribute('aria-pressed'), 'false');
  await page.keyboard.type('b');
  await alt.click();
  await page.keyboard.type('x');
  await ctrl.click();
  await alt.click();
  await page.keyboard.type('e');
  await page.keyboard.type('z');
  await page.waitForTimeout(500);
  assert.match(await screenText(page), /\^Ab\^\[x\^\[\^Ez/);
  await page.click('#cw-bar button[aria-label="Control C"]');
  await context.close();
});

test('should show session details and send rename and end requests', async () => {
  const { page, context } = await openPage(browser);
  await openTab(page, 'Sessions');
  await page.waitForSelector('#cw-sessions li a');
  const details = await page.evaluate(() => [...document.querySelectorAll('#cw-sessions .cw-session-detail')].map((e) => e.textContent));
  assert.match(details[1], /^0 tabs attached, active \d+ days ago, in \/srv\/blog$/);
  assert.equal(await page.locator('#cw-sessions button[aria-label="Rename session default"]').count(), 0);

  page.once('dialog', (dialog) => dialog.accept('notes_2'));
  const [rename] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith('/_paste/sessions/rename')),
    page.click('#cw-sessions button[aria-label="Rename session blog"]')
  ]);
  assert.deepEqual(rename.postDataJSON(), { name: 'blog', newName: 'notes_2' });

  page.once('dialog', (dialog) => dialog.dismiss());
  await page.click('#cw-sessions button[aria-label="End session other"]');
  page.once('dialog', (dialog) => dialog.accept());
  const [end] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith('/_paste/sessions/end')),
    page.click('#cw-sessions button[aria-label="End session other"]')
  ]);
  assert.deepEqual(end.postDataJSON(), { name: 'other' });
  await context.close();
});

test('should show the screen as selectable text and copy it', async () => {
  const { page, context } = await openPage(browser);
  await typeLine(page, 'echo copy-me-$((40+2))');
  await openTab(page, 'Copy');
  await page.waitForSelector('#cw-copy textarea');
  const shown = await page.locator('#cw-copy textarea').inputValue();
  assert.match(shown, /copy-me-42/);
  assert.ok(!shown.endsWith('\n'));
  await page.evaluate(() => {
    window.copied = null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => { window.copied = value; } }, configurable: true });
  });
  await page.locator('#cw-copy button', { hasText: 'Copy all' }).click();
  await page.waitForFunction(() => window.copied !== null);
  assert.equal(await page.evaluate(() => window.copied), shown);
  await closeMenu(page);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
  await context.close();
});

test('should switch to the light theme and another font, and remember both', async () => {
  const { page, context } = await openPage(browser);
  const look = () => page.evaluate(() => ({
    background: window.term.options.theme.background,
    font: window.term.options.fontFamily,
    isLight: document.body.classList.contains('cw-light'),
    bar: getComputedStyle(document.getElementById('cw-bar')).backgroundColor
  }));
  const dark = await look();
  assert.equal(dark.isLight, false);
  await openMenu(page);
  await menuEntry(page, 'Light theme').click();
  await page.locator('#cw-menu select').selectOption({ label: 'Courier' });
  const light = await look();
  assert.equal(light.background, '#ffffff');
  assert.equal(light.isLight, true);
  assert.notEqual(light.bar, dark.bar);
  assert.match(light.font, /Courier New/);
  await page.reload();
  await page.waitForFunction(() => window.term && document.querySelector('button[aria-label="Open the menu"]'));
  await page.waitForTimeout(700);
  const reloaded = await look();
  assert.equal(reloaded.background, '#ffffff');
  assert.match(reloaded.font, /Courier New/);
  await openMenu(page);
  assert.equal(await menuEntry(page, 'Light theme').getAttribute('aria-checked'), 'true');
  await menuEntry(page, 'Light theme').click();
  assert.equal((await look()).background, dark.background);
  await context.close();
});

test('should show version, user and project links on the About tab', async () => {
  const { page, context } = await openPage(browser);
  await openMenu(page);
  assert.equal(await page.locator('#cw-about').isVisible(), false);
  await page.locator('#cw-menu [role=tab]', { hasText: 'About' }).click();
  assert.equal(await page.locator('#cw-about').isVisible(), true);
  const facts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#cw-about dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
  assert.match(facts.Version, /^\d+\.\d+\.\d+$/);
  assert.match(facts.ttyd, /^\d+\.\d+\.\d+$/);
  assert.equal(facts['Signed in as'], 'tester');
  const links = await page.evaluate(() => [...document.querySelectorAll('#cw-about li a')].map((a) => [a.textContent.trim(), a.href, a.target, a.rel]));
  assert.deepEqual(links.map((link) => link[0]), ['Source code', 'Documentation', 'Report a problem', 'Licence: GPL-3.0', 'Donate']);
  for (const [label, href, target, rel] of links) {
    const expected = label === 'Donate' ? 'https://paypal.me/' : 'https://github.com/Gren-95/claude-web-terminal';
    assert.ok(href.startsWith(expected), href);
    assert.equal(target, '_blank');
    assert.match(rel, /noopener/);
  }
  await context.close();
});

test('should offer the menu sections as tabs, with arrow keys moving between them', async () => {
  const { page, context } = await openPage(browser);
  await openMenu(page);
  const tabs = () => page.evaluate(() => [...document.querySelectorAll('#cw-menu [role=tab]')].map((tab) => tab.textContent + ':' + tab.getAttribute('aria-selected')));
  assert.deepEqual(await tabs(), ['Settings:true', 'Sessions:false', 'Files:false', 'Copy:false', 'About:false']);
  const shownPanels = () => page.evaluate(() => [...document.querySelectorAll('#cw-menu [role=tabpanel]')].filter((panel) => !panel.hidden).map((panel) => panel.id));
  assert.deepEqual(await shownPanels(), ['cw-panel-settings']);
  await page.locator('#cw-menu [role=tab]', { hasText: 'Settings' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await shownPanels(), ['cw-panel-files']);
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await shownPanels(), ['cw-panel-sessions']);
  await closeMenu(page);
  await openMenu(page);
  assert.deepEqual(await shownPanels(), ['cw-panel-settings']);
  await context.close();
});

test('should open the menu at the top centre on desktop without focusing an entry', async () => {
  const { page, context } = await openPage(browser);
  await openMenu(page);
  const box = await page.evaluate(() => {
    const rect = document.getElementById('cw-menu').getBoundingClientRect();
    return { top: rect.top, left: rect.left, right: window.innerWidth - rect.right, focused: document.activeElement.id };
  });
  assert.equal(box.top, 16);
  assert.ok(Math.abs(box.left - box.right) <= 1, JSON.stringify(box));
  assert.equal(box.focused, 'cw-menu');
  await context.close();
});

test('should fill the screen on a phone and scroll long content inside the tab', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.setViewportSize({ width: 360, height: 420 });
  await openMenu(page);
  const box = await page.evaluate(() => {
    const rect = document.getElementById('cw-menu').getBoundingClientRect();
    const close = document.querySelector('.cw-menu-close').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, viewport: [window.innerWidth, window.innerHeight], closeTop: close.top, focused: document.activeElement.id };
  });
  assert.deepEqual([box.left, box.top, box.width, box.height], [0, 0, ...box.viewport], JSON.stringify(box));
  assert.ok(box.closeTop >= 0);
  assert.equal(box.focused, 'cw-menu');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#cw-menu [role=tab]')].map((tab) => tab.getBoundingClientRect().right));
  assert.ok(tabs.every((right) => right <= 360), JSON.stringify(tabs));
  await page.locator('#cw-menu [role=tab]', { hasText: 'About' }).click();
  const panels = await page.evaluate(() => {
    const element = document.querySelector('.cw-tab-panels');
    return { visible: element.clientHeight, content: element.scrollHeight };
  });
  assert.ok(panels.content > panels.visible, JSON.stringify(panels));
  await page.locator('#cw-about li a').last().scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#cw-about li a').last().isVisible(), true);
  await context.close();
});

test('should show a notice inside the open menu', async () => {
  const { page, context } = await openPage(browser);
  await openTab(page, 'Files');
  await page.fill('#cw-files input[name=path]', '/etc/passwd');
  await page.click('#cw-files button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#cw-menu [role=status]'));
  assert.equal(await page.locator('#cw-menu [role=status]').isVisible(), true);
  await context.close();
});

test('should load the page again by itself when the page scripts failed to load', async () => {
  const context = await browser.newContext({ viewport: { width: 1100, height: 600 } });
  const page = await context.newPage();
  let failures = 2;
  await page.route('**/_paste/*.js', (route) => {
    if (failures > 0 && route.request().url().endsWith('/common.js')) {
      failures -= 1;
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(BASE_URL + '/');
  await page.waitForFunction(() => window.claudeWeb && window.claudeWeb.bar && document.getElementById('cw-bar'), null, { timeout: 30000 });
  assert.equal(failures, 0);
  assert.equal(await page.locator('#cw-bar').isVisible(), true);
  await context.close();
});

test('should lay the menu out in two columns on a phone and highlight switched-on entries', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await openMenu(page);
  const columns = await page.evaluate(() => getComputedStyle(document.querySelector('#cw-menu .cw-menu-list')).gridTemplateColumns.split(' ').length);
  assert.equal(columns, 2);
  const tiles = await page.evaluate(() => [...document.querySelectorAll('#cw-menu button.cw-menu-item')].slice(0, 2).map((e) => e.getBoundingClientRect().toJSON()));
  assert.equal(Math.round(tiles[0].top), Math.round(tiles[1].top));
  assert.ok(tiles[1].left > tiles[0].right - 1);
  const wide = await page.evaluate(() => {
    const list = document.querySelector('#cw-menu .cw-menu-list').getBoundingClientRect().width;
    return [...document.querySelectorAll('#cw-menu .cw-menu-stepper, #cw-menu label.cw-menu-item')].map((e) => e.getBoundingClientRect().width / list);
  });
  assert.equal(wide.length, 2);
  assert.ok(wide.every((share) => share > 0.95), JSON.stringify(wide));
  const background = (text) => menuEntry(page, text).evaluate((e) => getComputedStyle(e).backgroundColor);
  const off = await background('Swipe sideways');
  await menuEntry(page, 'Swipe sideways').click();
  assert.equal(await menuEntry(page, 'Swipe sideways').getAttribute('aria-checked'), 'true');
  assert.notEqual(await background('Swipe sideways'), off);
  await menuEntry(page, 'Swipe sideways').click();
  assert.equal(await background('Swipe sideways'), off);
  assert.equal(await menuEntry(page, 'Swipe sideways').locator('.cw-menu-state').textContent(), 'Off');
  await context.close();
});

test('should keep the menu a single column on desktop', async () => {
  const { page, context } = await openPage(browser);
  await openMenu(page);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#cw-menu .cw-menu-list')).display), 'flex');
  await context.close();
});

test('should move the tool bar above the terminal when switched on, and remember it', async () => {
  const { page, context } = await openPage(browser);
  const layout = () => page.evaluate(() => {
    const bar = document.getElementById('cw-bar').getBoundingClientRect();
    const terminal = document.getElementById('terminal-container').getBoundingClientRect();
    return { barTop: bar.top, barBottom: bar.bottom, terminalTop: terminal.top, terminalBottom: terminal.bottom, rows: window.term.rows };
  });
  const below = await layout();
  assert.equal(below.terminalTop, 0);
  assert.equal(below.barTop, below.terminalBottom);
  await openMenu(page);
  await menuEntry(page, 'Tool bar above').click();
  await closeMenu(page);
  const above = await layout();
  assert.equal(above.barTop, 0);
  assert.equal(above.terminalTop, above.barBottom);
  assert.equal(above.terminalBottom, 600);
  assert.equal(above.rows, below.rows);
  await typeLine(page, 'echo still-$((40+2))');
  assert.match(await screenText(page), /still-42/);
  await page.reload();
  await page.waitForFunction(() => window.term && document.querySelector('button[aria-label="Open the menu"]'));
  await page.waitForTimeout(700);
  assert.equal((await layout()).barTop, 0);
  await context.close();
});

test('should keep Menu, Keys and File in place while the key buttons open between them', async () => {
  for (const phone of [false, true]) {
    const { page, context } = await openPage(browser, { phone });
    const layout = () => page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const menu = box('#cw-bar button[aria-label="Open the menu"]');
      const keys = box('#cw-bar button[aria-controls="cw-keys"]');
      const file = box('#cw-bar button[aria-label^="Upload a file"]');
      const group = document.getElementById('cw-keys');
      return { menuLeft: menu.left, keysAfterMenu: keys.left - menu.right, fileRight: window.innerWidth - file.right,
        groupLeft: group.getBoundingClientRect().left - keys.right, groupRight: file.left - group.getBoundingClientRect().right,
        groupWidth: group.clientWidth, canScroll: group.scrollWidth > group.clientWidth };
    });
    const closed = await layout();
    assert.ok(closed.menuLeft < 20 && closed.keysAfterMenu < 20 && closed.fileRight < 20, JSON.stringify(closed));
    assert.equal(closed.groupWidth, 0);
    await showKeys(page);
    const open = await layout();
    assert.deepEqual([open.menuLeft, open.keysAfterMenu, open.fileRight], [closed.menuLeft, closed.keysAfterMenu, closed.fileRight]);
    assert.ok(open.groupWidth > 100, JSON.stringify(open));
    assert.ok(open.groupLeft >= 0 && open.groupRight >= 0, JSON.stringify(open));
    assert.equal(open.canScroll, phone);
    const labels = await page.evaluate(() => [...document.querySelectorAll('#cw-bar .cw-bar-label')].filter((label) => label.checkVisibility()).length);
    assert.equal(labels, phone ? 0 : 3);
    await context.close();
  }
});

test('should use the project icon as the favicon', async () => {
  const { page, context } = await openPage(browser);
  const icons = await page.evaluate(() => [...document.querySelectorAll('link[rel="icon"]')].map((link) => link.getAttribute('href')));
  assert.deepEqual(icons, ['/_paste/icon-32.png', '/_paste/icon-192.png']);
  for (const href of icons) {
    const size = await page.evaluate(async (url) => {
      const response = await fetch(url);
      const image = await createImageBitmap(await response.blob());
      return [response.status, response.headers.get('content-type'), image.width];
    }, href);
    assert.deepEqual(size.slice(0, 2), [200, 'image/png']);
    assert.equal(size[2], Number(href.match(/icon-(\d+)/)[1]));
  }
  await page.goto(BASE_URL + '/_paste/idle.html');
  assert.equal(await page.locator('link[rel="icon"]').count(), 2);
  await context.close();
});
