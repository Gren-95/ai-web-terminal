import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { menuEntry, openBrowser, openMenu, openPage, screenText, showKeys, typeLine, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

// Drags one finger from (x, fromY) to (toX, toY) in small steps.
async function swipe(context, page, from, to, steps = 12) {
  const session = await context.newCDPSession(page);
  const point = (x, y) => [{ x, y, id: 1 }];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from.x, from.y) });
  for (let step = 1; step <= steps; step += 1) {
    const x = from.x + ((to.x - from.x) * step) / steps;
    const y = from.y + ((to.y - from.y) * step) / steps;
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x, y) });
    await page.waitForTimeout(5);
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// Time for a gesture that must have no effect to prove it had none.
const SETTLE_MS = 250;

test('should scroll the scrollback on a vertical swipe', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await typeLine(page, 'for i in $(seq 200); do echo line $i; done');
  const position = () => page.evaluate(() => window.term.buffer.active.viewportY);
  const bottom = await position();
  await swipe(context, page, { x: 200, y: 200 }, { x: 200, y: 600 });
  await page.waitForFunction((before) => window.term.buffer.active.viewportY < before, bottom);
  const scrolledBack = await position();
  await swipe(context, page, { x: 200, y: 600 }, { x: 200, y: 100 });
  await page.waitForFunction((before) => window.term.buffer.active.viewportY > before, scrolledBack);
  await context.close();
});

test('should send wheel reports to an application that tracks the mouse', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, "printf '\\033[?1000h\\033[?1006h'; cat -v", { returns: false });
  await page.waitForFunction(() => window.term.modes.mouseTrackingMode !== 'none');
  await swipe(context, page, { x: 200, y: 200 }, { x: 200, y: 500 });
  await waitForScreen(page, /\^\[\[<64;\d+;\d+M/);
  await page.click('#cw-bar button[aria-label="Control C"]');
  await typeLine(page, "printf '\\033[?1000l\\033[?1006l'");
  await context.close();
});

test('should send arrow keys on a sideways swipe only when turned on', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, 'cat -v', { returns: false });
  await swipe(context, page, { x: 100, y: 300 }, { x: 300, y: 300 });
  await page.waitForTimeout(SETTLE_MS);
  assert.doesNotMatch(await screenText(page), /\^\[\[C/);
  await openMenu(page);
  await menuEntry(page, 'Swipe sideways').click();
  await page.click('.cw-menu-close');
  await swipe(context, page, { x: 100, y: 300 }, { x: 300, y: 300 });
  await swipe(context, page, { x: 300, y: 300 }, { x: 200, y: 300 });
  await waitForScreen(page, /(\^\[\[C){4,}/);
  await waitForScreen(page, /(\^\[\[D){2,}/);
  await page.click('#cw-bar button[aria-label="Control C"]');
  await context.close();
});

test('should paste the clipboard on a long press, but not on a tap', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { readText: async () => 'from-clipboard' }, configurable: true });
  });
  const session = await context.newCDPSession(page);
  const press = async (milliseconds) => {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 300, id: 1 }] });
    await page.waitForTimeout(milliseconds);
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await press(100);
  await page.waitForTimeout(SETTLE_MS);
  assert.doesNotMatch(await screenText(page), /from-clipboard/);
  await press(750);
  await waitForScreen(page, /from-clipboard/);
  await context.close();
});

const touchWith = async (context, page) => {
  const session = await context.newCDPSession(page);
  return (type, ...points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
};
const view = (page) => page.evaluate(() => {
  const box = document.querySelector('.xterm-screen').getBoundingClientRect();
  const bar = document.querySelector('#cw-bar').getBoundingClientRect();
  const compose = document.querySelector('#cw-compose').getBoundingClientRect();
  return { width: box.width, left: box.left, top: box.top, font: window.term.options.fontSize,
    grid: window.term.cols + 'x' + window.term.rows, bar: bar.width + 'x' + bar.height, compose: compose.top };
});

test('should zoom the terminal with two fingers, and leave the text size and the rest of the page alone', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await page.waitForTimeout(500);
  const touch = await touchWith(context, page);
  const before = await view(page);
  await touch('touchStart', [180, 400], [230, 400]);
  await touch('touchMove', [155, 400], [255, 400]);
  await touch('touchMove', [130, 400], [280, 400]);
  await touch('touchEnd');
  await page.waitForTimeout(300);
  const zoomed = await view(page);
  assert.ok(Math.abs(zoomed.width / before.width - 3) < 0.05, JSON.stringify(zoomed));
  for (const same of ['font', 'grid', 'bar', 'compose']) {
    assert.equal(zoomed[same], before[same], same);
  }
  // The spot between the fingers has stayed there.
  assert.ok(Math.abs((205 - zoomed.left) / 3 - (205 - before.left)) < 2, JSON.stringify({ before, zoomed }));

  await swipe(context, page, { x: 200, y: 400 }, { x: 260, y: 430 });
  const moved = await view(page);
  assert.ok(moved.left > zoomed.left + 40 && moved.top > zoomed.top + 20, JSON.stringify(moved));
  // The text size still follows the slider, and only that.
  await page.evaluate(() => { const slider = document.querySelector('#cw-size input'); slider.value = '12'; slider.dispatchEvent(new Event('input')); });
  assert.notEqual((await view(page)).grid, before.grid);
  await page.evaluate(() => { const slider = document.querySelector('#cw-size input'); slider.value = '8'; slider.dispatchEvent(new Event('input')); });

  await touch('touchStart', [100, 400], [300, 400]);
  await touch('touchMove', [190, 400], [210, 400]);
  await touch('touchEnd');
  const after = await view(page);
  assert.deepEqual([after.width, after.left, after.top, after.grid], [before.width, before.left, before.top, before.grid]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should press the right place and scroll on from the edge when zoomed', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await typeLine(page, "printf '\\033[?1000h\\033[?1006h'; cat -v", { returns: false });
  await page.waitForFunction(() => window.term.modes.mouseTrackingMode !== 'none');
  await page.evaluate(() => { window.sent = []; window.term.onData((data) => window.sent.push(data)); });
  const touch = await touchWith(context, page);
  await touch('touchStart', [180, 400], [230, 400]);
  await touch('touchMove', [155, 400], [255, 400]);
  await touch('touchEnd');
  const expected = await page.evaluate(() => {
    const box = document.querySelector('.xterm-screen').getBoundingClientRect();
    return `\x1b[<0;${Math.floor((120 - box.left) / box.width * window.term.cols) + 1};${Math.floor((300 - box.top) / box.height * window.term.rows) + 1}M`;
  });
  await page.touchscreen.tap(120, 300);
  await page.waitForFunction(() => window.sent.length >= 2);
  const sent = await page.evaluate(() => window.sent.splice(0));
  assert.deepEqual(sent, [expected, expected.replace('M', 'm')], 'one press, where the finger was');
  await swipe(context, page, { x: 200, y: 200 }, { x: 200, y: 700 });
  assert.equal(await page.evaluate(() => window.sent.some((data) => /<64;/.test(data))), true, 'past the top edge');
  await context.close();
});

test('should open the phone keyboard only from the message box, or for a letter with Ctrl', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  // What decides about the keyboard: a field with the focus that does not ask to be left without.
  const wantsKeyboard = () => page.evaluate(() => /TEXTAREA|INPUT/.test(document.activeElement.tagName) && document.activeElement.inputMode !== 'none');
  assert.equal(await wantsKeyboard(), false);
  await page.tap('#cw-compose-text');
  assert.equal(await wantsKeyboard(), true);
  await page.touchscreen.tap(200, 400);
  await page.waitForTimeout(SETTLE_MS);
  assert.equal(await wantsKeyboard(), false);
  await showKeys(page);
  await page.locator('#cw-bar button[aria-label^="Control, for"]').scrollIntoViewIfNeeded();
  await page.tap('#cw-bar button[aria-label^="Control, for"]');
  assert.equal(await wantsKeyboard(), true);
  await page.keyboard.type('c');
  await page.waitForTimeout(100);
  assert.equal(await wantsKeyboard(), false, 'gone with the letter');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea', 'for a keyboard with keys');
  await context.close();
});

test('should not take a zoomed page for one with the keyboard open', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.waitForTimeout(400);
  const before = await view(page);
  await page.evaluate(() => {
    const real = window.visualViewport;
    for (const [name, value] of [['scale', 2], ['height', real.height / 2], ['offsetTop', 100]]) {
      Object.defineProperty(real, name, { value, configurable: true });
    }
    real.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(SETTLE_MS);
  assert.deepEqual(await view(page), before);
  await context.close();
});

// A program that tracks the mouse, and what it is sent: +1 per step up, -1 per step down.
async function trackWheel(page, isEven) {
  await typeLine(page, "stty -echo; printf '\\033[?1000h\\033[?1006h'; exec sleep 300", { returns: false });
  await page.waitForFunction(() => window.term.modes.mouseTrackingMode !== 'none');
  await page.evaluate((even) => {
    window.claudeWeb.setEvenScroll(even);
    window.steps = [];
    window.term.onData((data) => {
      for (const [, button] of data.matchAll(/\x1b\[<(64|65);/g)) { window.steps.push({ up: button === '64' ? 1 : -1, at: performance.now() }); }
    });
  }, isEven);
}
const lines = (page) => page.evaluate(() => window.steps.reduce((sum, one) => sum + one.up, 0));
const lineHeight = (page) => page.evaluate(() => document.querySelector('.xterm-screen').getBoundingClientRect().height / window.term.rows);

test('should keep the text under the finger when the application moves a line per step', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.route('**/_paste/sessions.json', (route) => route.abort());
  await trackWheel(page, true);
  const touch = await touchWith(context, page);
  const line = await lineHeight(page);
  // Few and large moves, as from a quick finger, then a rest so nothing glides.
  await touch('touchStart', [200, 200]);
  for (const y of [260, 380, 500]) { await touch('touchMove', [200, y]); }
  await page.waitForTimeout(200);
  await touch('touchMove', [200, 500]);
  await touch('touchEnd');
  await page.waitForTimeout(SETTLE_MS);
  assert.ok(Math.abs(await lines(page) - 300 / line) <= 1, `${await lines(page)} lines for ${300 / line}`);
  await context.close();
});

test('should glide on after a quick swipe, slower and slower, until touched', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.route('**/_paste/sessions.json', (route) => route.abort());
  await trackWheel(page, true);
  const touch = await touchWith(context, page);
  const flick = async () => {
    await touch('touchStart', [200, 200]);
    for (let y = 230; y <= 350; y += 30) { await touch('touchMove', [200, y]); await page.waitForTimeout(12); }
    await touch('touchEnd');
    return page.evaluate(() => performance.now());
  };
  // On a busy machine a flick can come out too slow to glide: again, until one does.
  let after = [];
  for (let tries = 0; tries < 4 && after.length <= 10; tries += 1) {
    const left = await flick();
    await page.waitForTimeout(2000);
    after = await page.evaluate((from) => window.steps.filter((one) => one.at > from).map((one) => one.at - from), left);
  }
  assert.ok(after.length > 10, `${after.length} lines more`);
  assert.ok(after.filter((at) => at < 300).length > after.filter((at) => at >= 300 && at < 600).length, 'slows down');
  const settled = await lines(page);
  await page.waitForTimeout(300);
  assert.equal(await lines(page), settled, 'comes to rest');

  await page.evaluate(() => { window.presses = 0; document.querySelector('.xterm-screen').addEventListener('mousedown', () => { window.presses += 1; }); });
  let isGliding = false;
  for (let tries = 0; tries < 8 && !isGliding; tries += 1) {
    await flick();
    const now = await lines(page);
    await page.waitForTimeout(50);
    isGliding = await lines(page) > now;
  }
  assert.equal(isGliding, true);
  await touch('touchStart', [200, 400]);
  const stopped = await lines(page);
  await page.waitForTimeout(100);
  await touch('touchEnd');
  await page.waitForTimeout(300);
  assert.equal(await lines(page), stopped, 'stops at once');
  assert.equal(await page.evaluate(() => window.presses), 0, 'and presses nothing');

  // A key of the tool bar comes last, with no steps after it.
  isGliding = false;
  for (let tries = 0; tries < 8 && !isGliding; tries += 1) {
    await flick();
    isGliding = await page.evaluate(() => new Promise((done) => {
      const before = window.steps.length;
      setTimeout(() => {
        const moved = window.steps.length > before;
        document.querySelector('#cw-bar button').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        window.atPress = window.steps.length;
        done(moved);
      }, 50);
    }));
  }
  assert.equal(isGliding, true);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.steps.length - window.atPress), 0, 'stops for a key too');
  await context.close();
});

test('should send one step per movement to an application with steps of its own', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.route('**/_paste/sessions.json', (route) => route.abort());
  await trackWheel(page, false);
  const touch = await touchWith(context, page);
  await touch('touchStart', [200, 200]);
  for (const y of [300, 400, 500]) { await touch('touchMove', [200, y]); }
  await page.waitForTimeout(200);
  await touch('touchMove', [200, 500]);
  await touch('touchEnd');
  await page.waitForTimeout(SETTLE_MS);
  assert.equal(await lines(page), 3);
  await context.close();
});

test('should scroll by lines with a mouse wheel too', async () => {
  const { page, context } = await openPage(browser);
  await page.route('**/_paste/sessions.json', (route) => route.abort());
  await trackWheel(page, true);
  const line = await lineHeight(page);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(SETTLE_MS);
  assert.equal(await lines(page), Math.trunc(100 / line));
  await context.close();
});

test('should only scroll from the strip on the right, also when zoomed, and let a tap through', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await page.route('**/_paste/sessions.json', (route) => route.abort());
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { readText: async () => { window.hasPasted = true; return 'x'; } }, configurable: true });
  });
  await trackWheel(page, true);
  const strip = await page.locator('#cw-scroll-strip').boundingBox();
  const x = strip.x + strip.width / 2;
  assert.equal(Math.round(strip.x + strip.width), await page.evaluate(() => window.innerWidth));
  const touch = await touchWith(context, page);
  const isHeld = () => page.evaluate(() => document.getElementById('cw-scroll-strip').classList.contains('cw-held'));

  await touch('touchStart', [x, 300]);
  assert.equal(await isHeld(), true);
  await page.waitForTimeout(800);
  await touch('touchEnd');
  assert.equal(await isHeld(), false);
  assert.equal(await page.evaluate(() => Boolean(window.hasPasted)), false, 'a resting finger pastes nothing');

  await page.evaluate(() => { window.presses = 0; document.querySelector('.xterm-screen').addEventListener('mousedown', () => { window.presses += 1; }); });
  await page.touchscreen.tap(x, 300);
  await page.waitForFunction(() => window.presses === 1);

  await touch('touchStart', [180, 400], [230, 400]);
  await touch('touchMove', [155, 400], [255, 400]);
  await touch('touchEnd');
  const zoomed = await view(page);
  await page.evaluate(() => { window.steps = []; });
  await swipe(context, page, { x, y: 300 }, { x, y: 420 });
  await page.waitForFunction(() => window.steps.length > 2);
  assert.ok(await lines(page) > 0);
  assert.deepEqual(await view(page), zoomed, 'the zoomed view stays where it is');
  assert.deepEqual(errors, []);
  await context.close();

  const desk = await openPage(browser);
  assert.equal(await desk.page.locator('#cw-scroll-strip').isVisible(), false);
  await desk.context.close();
});
