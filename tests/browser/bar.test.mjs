import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeMenu, menuEntry, openBrowser, openMenu, openPage, pageReady, screenText, showKeys, typeLine, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should send the right sequence for each key button on a phone', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, 'cat -v', { returns: false });
  for (const name of ['Escape', 'Tab', 'Shift Tab', 'Up', 'Down', 'Left', 'Right']) {
    await page.click(`#cw-bar button[aria-label="${name}"]`);
  }
  await waitForScreen(page, /\^\[\s+\^\[\[Z\^\[\[A\^\[\[B\^\[\[D\^\[\[C/);
  assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
  await page.click('#cw-bar button[aria-label="Control C"]');
  await context.close();
});

test('should keep the key buttons behind the Keys button on a desktop until it is pressed', async () => {
  for (const phone of [false]) {
    const { page, context } = await openPage(browser, { phone });
    const toggle = page.locator('#cw-bar button[aria-controls="cw-keys"]');
    const escape = page.locator('#cw-bar button[aria-label="Escape"]');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await escape.isVisible(), false);
    assert.equal(await page.evaluate(() => document.getElementById('cw-keys').inert), true);
    await toggle.click();
    await escape.waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => localStorage.getItem('claude-web-keys')), 'on');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea');
    await page.reload();
    await pageReady(page);
    assert.equal(await escape.isVisible(), true);
    await toggle.click();
    await escape.waitFor({ state: 'hidden' });
    await context.close();
  }
});

test('should show the key buttons at first on a phone, and remember folding them away', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const toggle = page.locator('#cw-bar button[aria-controls="cw-keys"]');
  const escape = page.locator('#cw-bar button[aria-label="Escape"]');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await escape.isVisible(), true);
  await toggle.click();
  await escape.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => localStorage.getItem('claude-web-keys')), 'off');
  await page.reload();
  await pageReady(page);
  assert.equal(await escape.isVisible(), false);
  await context.close();
});

test('should apply sticky Ctrl and Alt to the next typed character only', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const ctrl = page.locator('#cw-bar button[aria-label^="Control, for"]');
  const alt = page.locator('#cw-bar button[aria-label^="Alt, for"]');
  await showKeys(page);
  await typeLine(page, 'cat -v', { returns: false });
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
  await waitForScreen(page, /\^Ab\^\[x\^\[\^Ez/);
  await page.click('#cw-bar button[aria-label="Control C"]');
  await context.close();
});

test('should put the tool bar above the terminal by default, and below when switched on, and remember it', async () => {
  const { page, context } = await openPage(browser);
  const layout = () => page.evaluate(() => {
    const bar = document.getElementById('cw-bar').getBoundingClientRect();
    const terminal = document.getElementById('terminal-container').getBoundingClientRect();
    return { barTop: bar.top, barBottom: bar.bottom, terminalTop: terminal.top, terminalBottom: terminal.bottom, rows: window.term.rows };
  });
  const above = await layout();
  assert.equal(above.barTop, 0);
  assert.equal(above.terminalTop, above.barBottom);
  assert.equal(above.terminalBottom, 600);
  await openMenu(page);
  assert.equal(await menuEntry(page, 'Tool bar below').getAttribute('aria-checked'), 'false', 'off: above');
  await menuEntry(page, 'Tool bar below').click();
  await closeMenu(page);
  const below = await layout();
  assert.equal(below.terminalTop, 0);
  assert.equal(below.barTop, below.terminalBottom);
  assert.equal(below.rows, above.rows);
  await typeLine(page, 'echo still-$((40+2))');
  assert.match(await screenText(page), /still-42/);
  await page.reload();
  await pageReady(page);
  assert.equal((await layout()).terminalTop, 0, 'the choice of the bottom is kept');
  await openMenu(page);
  assert.equal(await menuEntry(page, 'Tool bar below').getAttribute('aria-checked'), 'true');
  await menuEntry(page, 'Tool bar below').click();
  await closeMenu(page);
  await context.close();
});

test('should keep Menu and Keys in the bar and File by the message box on a phone, with the keys in a row next to the terminal', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const menu = box('#cw-bar button[aria-label="Open the menu"]');
    const file = box('#cw-compose button[aria-label^="Upload a file"]');
    const group = document.getElementById('cw-keys');
    const edge = group.getBoundingClientRect();
    return { menuLeft: menu.left, fileLeft: file.left, fileBeforeText: box('#cw-compose-text').left - file.right,
      bar: [...document.querySelectorAll('#cw-bar button')].filter((b) => !b.classList.contains('cw-key') && b.checkVisibility()).length,
      keysBelow: group.getBoundingClientRect().top >= menu.bottom,
      // Seven whole keys across, none cut off at the edge; the rest a swipe away.
      whole: [...group.children].filter((key) => { const r = key.getBoundingClientRect(); return r.left >= edge.left - 1 && r.right <= edge.right + 1; }).length,
      cut: [...group.children].filter((key) => { const r = key.getBoundingClientRect(); return r.left < edge.right - 1 && r.right > edge.right + 1; }).length };
  });
  assert.ok(layout.menuLeft < 20 && layout.fileLeft < 20 && layout.fileBeforeText >= 0 && layout.keysBelow, JSON.stringify(layout));
  assert.equal(layout.bar, 3, 'Menu, Sessions and Keys: ' + JSON.stringify(layout));
  assert.deepEqual([layout.whole, layout.cut], [7, 0], JSON.stringify(layout));
  const labels = await page.evaluate(() => [...document.querySelectorAll('#cw-bar .cw-bar-label')].filter((label) => label.checkVisibility()).map((l) => l.textContent));
  assert.deepEqual(labels, [], 'only icons');
  await context.close();
});

test('should keep Menu, Keys and File in place while the key buttons open between them', async () => {
  for (const phone of [false]) {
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
    assert.ok(closed.menuLeft < 20 && closed.keysAfterMenu > 0 && closed.fileRight < 20, JSON.stringify(closed));
    assert.equal(closed.groupWidth, 0);
    await showKeys(page);
    const open = await layout();
    assert.deepEqual([open.menuLeft, open.keysAfterMenu, open.fileRight], [closed.menuLeft, closed.keysAfterMenu, closed.fileRight]);
    assert.ok(open.groupWidth > 100, JSON.stringify(open));
    assert.ok(open.groupLeft >= 0 && open.groupRight >= 0, JSON.stringify(open));
    assert.equal(open.canScroll, phone);
    const labels = await page.evaluate(() => [...document.querySelectorAll('#cw-bar .cw-bar-label')].filter((label) => label.checkVisibility()).length);
    assert.equal(labels, phone ? 0 : 4);
    await context.close();
  }
});
