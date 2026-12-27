import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { BASE_URL, openBrowser, openPage, openSessions, pageReady, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

const kept = (page) => page.evaluate(() => window.localStorage.getItem('claude-web-device-session'));

// The rig's session list: the default session has a tab attached, so another device uses it.
test('should start a session of its own on a new device while another device uses the default one', async () => {
  const { page, context, errors } = await openPage(browser, { fresh: true });
  const sockets = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  assert.equal(new URL(page.url()).searchParams.get('arg'), 'desktop');
  await waitForScreen(page, /session-arg=desktop/);
  assert.equal(await kept(page), 'desktop');
  // The device keeps to it: the plain address opens it again, without touching the default one.
  await page.goto(BASE_URL + '/');
  await pageReady(page);
  assert.equal(new URL(page.url()).searchParams.get('arg'), 'desktop');
  assert.equal(sockets.length, 1, 'one connection, to the device session only: ' + sockets.join(' '));
  assert.deepEqual(errors, []);
  await context.close();
});

test('should name a phone session after the kind of device', async () => {
  const { page, context } = await openPage(browser, { fresh: true, phone: true });
  assert.equal(new URL(page.url()).searchParams.get('arg'), 'phone');
  await context.close();
});

test('should take the default session on a new device when no other device uses it', async () => {
  const context = await browser.newContext({ viewport: { width: 1100, height: 600 } });
  await context.route('**/_paste/sessions.json', (route) => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ success: true, sessions: [{ name: '', attached: 0, activity: 1700000000, path: '/srv' }] }) }));
  const page = await context.newPage();
  await page.goto(BASE_URL + '/');
  await pageReady(page);
  assert.equal(new URL(page.url()).search, '');
  await waitForScreen(page, /session-arg=none/);
  assert.equal(await kept(page), '');
  await context.close();
});

test('should keep to a session opened by its address, and to the default one chosen in the Sessions dialog', async () => {
  const { page, context } = await openPage(browser, { fresh: true, path: '/?arg=blog' });
  assert.equal(await kept(page), 'blog');
  await page.goto(BASE_URL + '/');
  await pageReady(page);
  assert.equal(new URL(page.url()).searchParams.get('arg'), 'blog');
  await openSessions(page);
  await Promise.all([page.waitForURL(BASE_URL + '/'), page.click('#cw-sessions li a[href="/"]')]);
  await pageReady(page);
  assert.equal(await kept(page), '');
  assert.equal(new URL(page.url()).search, '', 'the default session, though another device uses it: it was chosen');
  await context.close();
});

test('should switch sessions on a phone with two presses', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await openSessions(page);
  const current = page.locator('#cw-sessions a[aria-current=page]');
  assert.equal(await current.getAttribute('href'), '/');
  await current.click();
  await page.locator('#cw-sessions-dialog').waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).search, '', 'the session already shown: only closes');
  await openSessions(page);
  await Promise.all([page.waitForURL('**/?arg=blog'), page.click('#cw-sessions li a[href="/?arg=blog"]')]);
  await pageReady(page);
  await waitForScreen(page, /session-arg=blog/);
  assert.equal(await kept(page), 'blog');
  assert.deepEqual(errors, []);
  await context.close();
});

test('should show what Claude does in each session and how full its context is', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const base = { attached: 0, activity: 1700000000, path: '/srv', agent: 'claude' };
  await page.route('**/_paste/sessions.json', (route) => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ success: true, sessions: [
      { ...base, name: '', state: 'working', contextPercent: 41.6 },
      { ...base, name: 'blog', state: 'waiting', contextPercent: null },
      { ...base, name: 'old', state: null, contextPercent: null }] }) }));
  await openSessions(page);
  await page.waitForSelector('#cw-sessions .cw-session-state[data-state=waiting]');
  assert.deepEqual(await page.locator('#cw-sessions .cw-session-state').allTextContents(), ['Working · context 42%', 'Needs you']);
  await context.close();
});

test('should show the dialogs at the top on a phone, and in the middle on a desktop', async () => {
  for (const phone of [true, false]) {
    const { page, context } = await openPage(browser, { phone });
    await openSessions(page);
    const view = page.viewportSize();
    const box = await page.locator('#cw-sessions-dialog').boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - view.width / 2) < 2, 'centred sideways: ' + JSON.stringify(box));
    if (phone) {
      assert.ok(Math.abs(box.y - 12) < 1, JSON.stringify(box));
    } else {
      assert.ok(Math.abs(box.y + box.height / 2 - view.height / 2) < 2, JSON.stringify(box));
    }
    await context.close();
  }
});

test('should count the other sessions that need a look on the Sessions button', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  const badge = page.locator('#cw-bar .cw-badge');
  assert.equal(await badge.isVisible(), false);
  const base = { attached: 0, activity: 1700000000, path: '/srv', agent: 'claude', contextPercent: null, doneSince: 0 };
  let sessions = [
    { ...base, name: '', state: 'idle', doneSince: 1700000500 }, // this one, looked at now
    { ...base, name: 'asks', state: 'waiting' },
    { ...base, name: 'ready', state: 'idle', doneSince: 1700000100 },
    { ...base, name: 'answered', state: 'idle', doneSince: 1699999999 }, // somebody typed there since
    { ...base, name: 'busy', state: 'working' }];
  await page.route('**/_paste/sessions.json', (route) => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ success: true, sessions }) }));
  const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await look();
  await badge.waitFor();
  assert.equal(await badge.textContent(), '2');
  const box = await badge.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0, JSON.stringify(box));
  await openSessions(page);
  await page.waitForSelector('#cw-sessions .cw-session-state[data-state=done]');
  assert.deepEqual(await page.locator('#cw-sessions .cw-session-state').allTextContents(), ['Idle', 'Needs you', 'Done', 'Idle', 'Working']);
  await page.keyboard.press('Escape');
  // Opened there: its answer counts as seen, also once back here.
  await page.goto(BASE_URL + '/?arg=ready');
  await pageReady(page);
  await page.waitForFunction(() => document.querySelector('.cw-badge')?.textContent === '1');
  await page.goto(BASE_URL + '/?arg=');
  await pageReady(page);
  await waitForScreen(page, /session-arg=none/);
  await page.waitForFunction(() => document.querySelector('.cw-badge')?.textContent === '1');
  sessions = sessions.map((one) => ({ ...one, state: 'idle', doneSince: 0 }));
  await look();
  await badge.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('should open the default session from a link that asks for it, not the one of the device', async () => {
  const { page, context } = await openPage(browser, { path: '/?arg=blog' });
  await page.goto(BASE_URL + '/?arg=');
  await pageReady(page);
  await waitForScreen(page, /session-arg=none/);
  await context.close();
});
