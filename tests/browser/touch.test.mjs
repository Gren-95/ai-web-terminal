import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { menuEntry, openBrowser, openMenu, openPage, screenText, showKeys, typeLine } from './helpers.mjs';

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
    await page.waitForTimeout(15);
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
}

test('should scroll the scrollback on a vertical swipe', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await typeLine(page, 'for i in $(seq 200); do echo line $i; done');
  const position = () => page.evaluate(() => window.term.buffer.active.viewportY);
  const bottom = await position();
  await swipe(context, page, { x: 200, y: 200 }, { x: 200, y: 600 });
  const scrolledBack = await position();
  assert.ok(scrolledBack < bottom, `expected to scroll back from ${bottom}, got ${scrolledBack}`);
  await swipe(context, page, { x: 200, y: 600 }, { x: 200, y: 100 });
  assert.ok((await position()) > scrolledBack);
  await context.close();
});

test('should send wheel reports to an application that tracks the mouse', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, "printf '\\033[?1000h\\033[?1006h'; cat -v");
  await swipe(context, page, { x: 200, y: 200 }, { x: 200, y: 500 });
  assert.match(await screenText(page), /\^\[\[<64;\d+;\d+M/);
  await page.click('#cw-bar button[aria-label="Control C"]');
  await typeLine(page, "printf '\\033[?1000l\\033[?1006l'");
  await context.close();
});

test('should send arrow keys on a sideways swipe only when turned on', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await typeLine(page, 'cat -v');
  await swipe(context, page, { x: 100, y: 300 }, { x: 300, y: 300 });
  assert.doesNotMatch(await screenText(page), /\^\[\[C/);
  await openMenu(page);
  await menuEntry(page, 'Swipe sideways').click();
  await page.click('.cw-menu-close');
  await swipe(context, page, { x: 100, y: 300 }, { x: 300, y: 300 });
  await swipe(context, page, { x: 300, y: 300 }, { x: 200, y: 300 });
  const text = await screenText(page);
  assert.match(text, /(\^\[\[C){4,}/);
  assert.match(text, /(\^\[\[D){2,}/);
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
    await page.waitForTimeout(400);
  };
  await press(100);
  assert.doesNotMatch(await screenText(page), /from-clipboard/);
  await press(900);
  assert.match(await screenText(page), /from-clipboard/);
  await context.close();
});
