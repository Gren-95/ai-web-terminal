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
