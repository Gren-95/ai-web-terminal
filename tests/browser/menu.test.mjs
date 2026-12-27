import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeMenu, menuEntry, openBrowser, openMenu, openPage, openSessions, openTab, pageReady, screenText, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should change the text size with the slider in the tool bar and remember it', async () => {
  const { page, context } = await openPage(browser);
  const before = await page.evaluate(() => ({ size: window.term.options.fontSize, cols: window.term.cols }));
  const slider = page.locator('#cw-bar #cw-size input[type=range]');
  assert.equal(await slider.inputValue(), String(before.size), 'it shows the size in use');
  await slider.fill(String(before.size + 2));
  const after = await page.evaluate(() => ({ size: window.term.options.fontSize, cols: window.term.cols }));
  assert.equal(after.size, before.size + 2);
  assert.ok(after.cols < before.cols);
  await page.reload();
  await pageReady(page);
  await page.waitForFunction((size) => window.term.options.fontSize === size, before.size + 2);
  assert.equal(await slider.inputValue(), String(before.size + 2));
  assert.equal(await page.locator('#cw-menu button[aria-label="Larger text"]').count(), 0, 'no longer in the menu');
  await context.close();
});

test('should list sessions and open a new one from the picker', async () => {
  const { page, context } = await openPage(browser);
  await openSessions(page);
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

test('should show session details and send rename and end requests', async () => {
  const { page, context } = await openPage(browser);
  await openSessions(page);
  const details = await page.evaluate(() => [...document.querySelectorAll('#cw-sessions .cw-session-detail')].map((e) => e.textContent));
  assert.match(details[1], /^0 tabs attached, active \d+ days ago, in \/srv\/blog$/);
  assert.equal(await page.locator('#cw-sessions button[aria-label="Rename session default"]').count(), 0);

  // Answer the page's own prompt and confirm calls; native dialogs are unreliable when
  // several pages share one browser.
  await page.evaluate(() => {
    window.answers = { prompt: 'notes_2', confirm: false };
    window.prompt = () => window.answers.prompt;
    window.confirm = () => window.answers.confirm;
  });
  // The list is drawn again after a change; wait for that before touching it again.
  const listed = () => page.waitForResponse((response) => response.url().endsWith('/_paste/sessions.json'));
  const [rename] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith('/_paste/sessions/rename')),
    listed(),
    page.click('#cw-sessions button[aria-label="Rename session blog"]')
  ]);
  assert.deepEqual(rename.postDataJSON(), { name: 'blog', newName: 'notes_2' });
  await page.waitForFunction(() => document.querySelectorAll('#cw-sessions li a').length === 3);

  let endRequests = 0;
  page.on('request', (request) => { endRequests += request.url().endsWith('/_paste/sessions/end') ? 1 : 0; });
  await page.click('#cw-sessions button[aria-label="End session other"]');
  assert.equal(endRequests, 0);
  await page.evaluate(() => { window.answers.confirm = true; });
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
  await openTab(page, 'Files');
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
  await page.emulateMedia({ colorScheme: 'dark' });
  // The page follows the device's setting a moment after it changes.
  await page.waitForFunction(() => !document.body.classList.contains('cw-light'));
  const dark = await look();
  assert.equal(dark.isLight, false);
  await openMenu(page);
  const theme = (label) => page.locator('#cw-menu .cw-segments [role=radio]', { hasText: label });
  assert.equal(await theme('Browser').getAttribute('aria-checked'), 'true', 'as the browser is set, by default');
  // Browser follows the device's own setting, and its changes.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.body.classList.contains('cw-light'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => !document.body.classList.contains('cw-light'));
  await theme('Light').click();
  await page.locator('#cw-panel-settings select').selectOption({ label: 'Courier' });
  const light = await look();
  assert.equal(light.background, '#ffffff');
  assert.equal(light.isLight, true);
  assert.notEqual(light.bar, dark.bar);
  assert.match(light.font, /Courier New/);
  await page.reload();
  await pageReady(page);
  const reloaded = await look();
  assert.equal(reloaded.background, '#ffffff');
  assert.match(reloaded.font, /Courier New/);
  await openMenu(page);
  assert.equal(await theme('Light').getAttribute('aria-checked'), 'true');
  // Light stays light whatever the device says; Dark is dark.
  await theme('Dark').click();
  assert.equal((await look()).background, dark.background);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  assert.equal((await look()).isLight, false, 'Dark holds whatever the device says');
  // The arrow keys move the choice too.
  await theme('Dark').focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await theme('Light').getAttribute('aria-checked'), 'true');
  assert.equal((await look()).isLight, true);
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
    const expected = label === 'Donate' ? 'https://paypal.me/' : 'https://github.com/Gren-95/ai-web-terminal';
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
  assert.deepEqual(await tabs(), ['Settings:true', 'Files:false', 'Devices:false', 'About:false']);
  // Copy text is a section of Files.
  const sections = await page.evaluate(() => [...document.querySelectorAll('#cw-menu .cw-tab-section')]
    .map((section) => section.closest('[role=tabpanel]').id + ':' + section.querySelector('h3').textContent));
  assert.deepEqual(sections.sort(), ['cw-panel-files:Copy text']);
  const shownPanels = () => page.evaluate(() => [...document.querySelectorAll('#cw-menu [role=tabpanel]')].filter((panel) => !panel.hidden).map((panel) => panel.id));
  assert.deepEqual(await shownPanels(), ['cw-panel-settings']);
  await page.locator('#cw-menu [role=tab]', { hasText: 'Settings' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await shownPanels(), ['cw-panel-devices']);
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await shownPanels(), ['cw-panel-files']);
  await closeMenu(page);
  await openMenu(page);
  assert.deepEqual(await shownPanels(), ['cw-panel-settings']);
  await context.close();
});

test('should open the menu as a full-height panel at the right on desktop, without focusing an entry, and close it with Esc', async () => {
  const { page, context } = await openPage(browser);
  await openMenu(page);
  const box = await page.evaluate(() => {
    const rect = document.getElementById('cw-menu').getBoundingClientRect();
    const tabs = [...document.querySelectorAll('#cw-menu [role=tab]')].map((tab) => tab.getBoundingClientRect().right);
    return { top: rect.top, right: window.innerWidth - rect.right, height: rect.height, viewport: window.innerHeight,
      focused: document.activeElement.id, tabsFit: tabs.every((right) => right <= window.innerWidth) };
  });
  assert.deepEqual([box.top, box.right, box.height], [0, 0, box.viewport], JSON.stringify(box));
  assert.equal(box.focused, 'cw-menu');
  assert.ok(box.tabsFit, 'every tab in view');
  assert.equal(await page.getAttribute('#cw-bar button[aria-label="Open the menu"]', 'aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('cw-menu').open);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
  await context.close();
});

test('should come up from the bottom on a phone and scroll long content inside the tab', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.setViewportSize({ width: 360, height: 420 });
  await openMenu(page);
  const box = await page.evaluate(() => {
    const rect = document.getElementById('cw-menu').getBoundingClientRect();
    const close = document.querySelector('.cw-menu-close').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, viewport: [window.innerWidth, window.innerHeight], closeTop: close.top, focused: document.activeElement.id };
  });
  // The lower part of the screen, all of its width; the terminal keeps the upper part.
  assert.deepEqual([box.left, box.width, Math.round(box.top + box.height)], [0, box.viewport[0], box.viewport[1]], JSON.stringify(box));
  assert.ok(box.top > box.viewport[1] * 0.3 && box.top < box.viewport[1] * 0.5, JSON.stringify(box));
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
    return [...document.querySelectorAll('#cw-menu .cw-menu-segmented, #cw-menu label.cw-menu-item')].map((e) => e.getBoundingClientRect().width / list);
  });
  assert.equal(wide.length, 3, 'theme, font, text size');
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

test('should allow a device seen lately from the Devices tab, and remove it again', async () => {
  const { page, context } = await openPage(browser);
  await openTab(page, 'Devices');
  const seen = page.locator('#cw-devices li', { hasText: 'phone-7' }).first();
  await seen.waitFor();
  assert.match(await seen.innerText(), /Tailscale/);
  await seen.locator('button', { hasText: 'Allow' }).click();
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('Allowed phone-7'));
  const allowed = page.locator('#cw-devices .cw-device-list').nth(1).locator('li', { hasText: 'phone-7' });
  await allowed.waitFor();
  assert.equal(await page.locator('#cw-devices .cw-device-list').first().locator('li', { hasText: 'phone-7' }).locator('button').count(), 0, 'no Allow once allowed');
  await page.fill('#cw-devices input[name=entry]', 'My-Laptop');
  await page.fill('#cw-devices input[name=note]', 'work laptop');
  await page.click('#cw-devices form button');
  await page.locator('#cw-devices li', { hasText: 'my-laptop' }).waitFor();
  await allowed.locator('button', { hasText: 'Remove' }).click();
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('Removed phone-7'));
  await page.fill('#cw-devices input[name=entry]', 'two words');
  await page.click('#cw-devices form button');
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('without spaces'));
  await context.close();
});


test('should keep the chosen text size when ttyd sends its own on connecting', async () => {
  // The rig starts ttyd with -t fontSize=15, as a server may; ttyd sends it on every connection.
  for (const phone of [false, true]) {
    const { page, context } = await openPage(browser, { phone });
    // Over a real network ttyd's settings arrive after the page has set the size up.
    await context.routeWebSocket(/\/ws/, (client) => {
      const server = client.connectToServer();
      server.onMessage((message) => setTimeout(() => client.send(message), 300));
      client.onMessage((message) => server.send(message));
    });
    const chosen = phone ? 11 : 19;
    await page.locator('#cw-size input[type=range]').evaluate((input, size) => {
      input.value = size;
      input.dispatchEvent(new Event('input'));
    }, String(chosen));
    for (let round = 0; round < 3; round += 1) {
      await page.reload();
      await pageReady(page);
      await page.waitForTimeout(400);
      assert.equal(await page.evaluate(() => window.term.options.fontSize), chosen, 'after loading again');
      assert.equal(await page.locator('#cw-size input[type=range]').inputValue(), String(chosen));
    }
    await context.close();
  }
});

test('should start phones at the small phone text size, whatever size was chosen before', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  assert.equal(await page.evaluate(() => window.term.options.fontSize), 8);
  // A size kept from before the change (one name for all screens) does not hold on a phone.
  await page.evaluate(() => window.localStorage.setItem('claude-web-font-size', '16'));
  await page.reload();
  await pageReady(page);
  assert.equal(await page.evaluate(() => window.term.options.fontSize), 8);
  assert.ok(await page.evaluate(() => window.term.cols) >= 75, 'about 80 columns on a phone');
  await context.close();
});

test('should open the menu as a panel beside the terminal, which makes room for it and stays usable', async () => {
  for (const phone of [false, true]) {
    const { page, context } = await openPage(browser, { phone });
    const size = () => page.evaluate(() => ({ cols: window.term.cols, rows: window.term.rows }));
    const before = await size();
    await openMenu(page);
    await page.waitForFunction((b) => window.term.cols !== b.cols || window.term.rows !== b.rows, before);
    const open = await size();
    if (phone) {
      assert.ok(open.rows < before.rows && open.cols === before.cols, JSON.stringify([before, open]));
    } else {
      assert.ok(open.cols < before.cols && open.rows === before.rows, JSON.stringify([before, open]));
    }
    const overlap = await page.evaluate(() => {
      const panel = document.getElementById('cw-menu').getBoundingClientRect();
      const terminal = document.getElementById('terminal-container').getBoundingClientRect();
      return terminal.right > panel.left + 1 && terminal.bottom > panel.top + 1;
    });
    assert.equal(overlap, false, 'the panel does not cover the terminal');
    // The terminal still takes typing with the panel open.
    await page.locator('.xterm-helper-textarea').focus();
    await typeLine(page, 'echo panel-$((20+1))');
    assert.match(await screenText(page), /panel-21/);
    await page.click('#cw-bar button[aria-label="Open the menu"]');
    await page.waitForFunction(() => !document.getElementById('cw-menu').open);
    // Its room back: wider again on a desktop, taller again on a phone.
    await page.waitForFunction(([o, isPhone]) => (isPhone ? window.term.rows > o.rows : window.term.cols > o.cols), [open, phone]);
    if (process.env.OUT) { await openMenu(page); await page.screenshot({ path: `${process.env.OUT}/cw-panel-${phone ? 'phone' : 'desk'}.png` }); }
    await context.close();
  }
});

test('should have the text size in the menu on a phone, and in the tool bar on a desktop', async () => {
  const phone = await openPage(browser, { phone: true });
  assert.equal(await phone.page.locator('#cw-bar #cw-size').count(), 0);
  await openMenu(phone.page);
  const slider = phone.page.getByRole('slider', { name: 'Text size' });
  assert.ok(await slider.isVisible());
  await slider.fill('12');
  assert.equal(await phone.page.evaluate(() => window.term.options.fontSize), 12);
  await phone.context.close();
  const desk = await openPage(browser);
  assert.equal(await desk.page.locator('#cw-bar #cw-size').count(), 1);
  await desk.context.close();
});

test('should turn the Telegram messages of the server off and on', async () => {
  const { page, context, errors } = await openPage(browser);
  const entry = () => menuEntry(page, 'Telegram when Claude is done');
  await openMenu(page);
  assert.equal(await entry().getAttribute('aria-checked'), 'true');
  const pressed = (wanted) => Promise.all([page.waitForResponse('**/_paste/telegram'), entry().click()])
    .then(() => page.waitForFunction((state) => [...document.querySelectorAll('.cw-menu-item')]
      .some((item) => item.textContent.startsWith('Telegram') && item.getAttribute('aria-checked') === state), wanted));
  await pressed('false');
  await page.reload();
  await openMenu(page);
  assert.equal(await entry().getAttribute('aria-checked'), 'false', 'kept on the server');
  await pressed('true');
  assert.deepEqual(errors, []);
  await context.close();
});
