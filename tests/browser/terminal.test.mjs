import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { BASE_URL, openBrowser, openMenu, openPage, screenText, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should load without script errors and show the tool bar', async () => {
  const { page, context, errors } = await openPage(browser);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#cw-bar button')].filter((b) => b.checkVisibility({ visibilityProperty: true })).map((b) => b.textContent));
  assert.deepEqual(buttons, ['Menu', 'Sessions', 'Keys', 'File']);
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
  await page.waitForFunction((rows) => document.body.getBoundingClientRect().height === 400 && window.term.rows < rows, rowsBefore);
  const state = await page.evaluate(() => {
    const body = document.body.getBoundingClientRect();
    const bar = document.getElementById('cw-bar').getBoundingClientRect();
    const buffer = window.term.buffer.active;
    return { top: body.top, height: body.height, barTop: bar.top, rows: window.term.rows, atBottom: buffer.viewportY === buffer.baseY, cursorRow: buffer.cursorY };
  });
  assert.equal(state.top, 30);
  assert.equal(state.height, 400);
  // The bar is at the top of what is visible (its default place).
  assert.equal(state.barTop, 30);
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

test('should load the page again by itself when the page scripts failed to load', async () => {
  const context = await browser.newContext({ viewport: { width: 1100, height: 600 } });
  const page = await context.newPage();
  let failures = 1;
  await page.route('**/_paste/*.js*', (route) => {
    if (failures > 0 && new URL(route.request().url()).pathname.endsWith('/common.js')) {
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

test('should ask for its scripts by version, and let the browser keep them', async () => {
  const { page, context } = await openPage(browser);
  const sources = await page.evaluate(() => [...document.querySelectorAll('script[src^="/_paste/"]')].map((s) => s.getAttribute('src')));
  assert.ok(sources.length > 10 && sources.every((src) => /\?v=\d+\.\d+\.\d+$/.test(src)), sources.join(' '));
  const cache = await page.evaluate(async (src) => (await fetch(src)).headers.get('cache-control'), sources[0]);
  assert.equal(cache, 'max-age=31536000, immutable');
  const plain = await page.evaluate(async () => (await fetch('/_paste/bar.js')).headers.get('cache-control'));
  assert.equal(plain, 'no-cache');
  await context.close();
});

test('should keep the tool bar when the visible area reports almost no height for a moment', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const before = await page.evaluate(() => document.body.getBoundingClientRect().height);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { get: () => 0, configurable: true });
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => [document.body.getBoundingClientRect().height, document.getElementById('cw-bar').checkVisibility()]);
  assert.deepEqual(after, [before, true]);
  await context.close();
});
