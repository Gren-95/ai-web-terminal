import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeMenu, menuEntry, openBrowser, openMenu, openPage, pageReady, showKeys, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

const BOX = '#cw-compose-text';
const SEND = '#cw-compose button[aria-label="Send"]';

// Where the parts of the page are, from top to bottom.
function layout(page) {
  return page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    return {
      page: window.innerHeight,
      composeTop: box('cw-compose').top,
      composeBottom: box('cw-compose').bottom,
      barBottom: box('cw-bar').bottom,
      terminalBottom: box('terminal-container').bottom,
      rows: window.term.rows,
    };
  });
}

test('should show the text box on a phone only', async () => {
  const phone = await openPage(browser, { phone: true });
  assert.ok(await phone.page.locator(BOX).isVisible());
  assert.deepEqual(phone.errors, []);
  await phone.context.close();
  const desk = await openPage(browser);
  assert.equal(await desk.page.locator('#cw-compose').isVisible(), false);
  await desk.context.close();
});

test('should keep the text box at the bottom, wherever the tool bar is', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const above = await layout(page);
  assert.ok(Math.abs(above.composeBottom - above.page) < 1);
  assert.ok(above.terminalBottom <= above.composeTop + 1, 'the terminal ends above the box');
  await openMenu(page);
  await menuEntry(page, 'Tool bar below').click();
  await closeMenu(page);
  await page.locator(BOX).waitFor({ state: 'visible' });
  const below = await layout(page);
  assert.ok(Math.abs(below.composeBottom - below.page) < 1);
  assert.ok(below.barBottom <= below.composeTop + 1, 'the bar is above the box');
  await context.close();
});

test('should send a message with Enter, and keep the box focused and empty', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.fill(BOX, 'echo written-$((6*7))');
  await page.focus(BOX);
  await page.click(SEND);
  await waitForScreen(page, /^written-42$/m);
  assert.equal(await page.inputValue(BOX), '');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cw-compose-text');
  await page.fill(BOX, 'echo by-shortcut');
  await page.press(BOX, 'Control+Enter');
  await waitForScreen(page, /^by-shortcut$/m);
  await context.close();
});

test('should send several lines as one paste', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.evaluate(() => {
    window.sent = [];
    // The shell asks where the cursor is; the terminal's answer is not ours.
    window.term.onData((data) => { if (!/^\x1b\[\d+;\d+R$/.test(data)) { window.sent.push(data); } });
  });
  // As Claude Code does, ask for pastes to be marked.
  await page.evaluate(() => new Promise((done) => { window.term.write('\x1b[?2004h', done); }));
  await page.focus(BOX);
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  assert.equal(await page.inputValue(BOX), 'one\ntwo', 'Enter makes a new line');
  await page.click(SEND);
  await page.waitForFunction(() => window.sent.length === 2);
  assert.deepEqual(await page.evaluate(() => window.sent), ['\x1b[200~one\rtwo\x1b[201~', '\r']);
  await context.close();
});

test('should grow with the message up to a limit, and give the room back', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const before = await layout(page);
  await page.fill(BOX, Array(60).fill('line').join('\n'));
  await page.waitForFunction((rows) => window.term.rows < rows, before.rows);
  const grown = await layout(page);
  assert.ok(grown.composeBottom - grown.composeTop < grown.page / 2);
  assert.ok(Math.abs(grown.composeBottom - grown.page) < 1);
  await page.fill(BOX, '');
  await page.waitForFunction((rows) => window.term.rows === rows, before.rows);
  await context.close();
});

test('should keep an unsent message over a reload', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.fill(BOX, 'half written');
  await page.reload();
  await pageReady(page);
  assert.equal(await page.inputValue(BOX), 'half written');
  await context.close();
});

test('should keep the message when the connection is gone', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.fill(BOX, 'do not lose me');
  await page.evaluate(() => { window.claudeWebSocket.isOpen = () => false; });
  await page.click(SEND);
  assert.equal(await page.inputValue(BOX), 'do not lose me');
  await context.close();
});

test('should leave the focus in the box when a key button is pressed', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await showKeys(page);
  await page.focus(BOX);
  await page.click('#cw-bar button[aria-label="Up"]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cw-compose-text');
  await context.close();
});

const REPLIES = '#cw-compose button[aria-label="Quick replies"]';

test('should send a quick reply with one press, and leave the message being written alone', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await page.evaluate(() => {
    window.sent = [];
    window.term.onData((data) => { if (!/^\x1b\[\d+;\d+R$/.test(data)) { window.sent.push(data); } });
  });
  assert.equal(await page.locator('#cw-replies').isVisible(), false, 'only on request');
  await page.fill(BOX, 'half a mess');
  await page.focus(BOX);
  await page.tap(REPLIES);
  assert.deepEqual(await page.locator('#cw-replies button').allTextContents(), ['yes', 'continue', 'anything else', '/compact', '']);
  const box = await page.locator('#cw-compose').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1);
  await page.tap('#cw-replies button:has-text("continue")');
  await page.waitForFunction(() => window.sent.length === 2);
  assert.deepEqual(await page.evaluate(() => window.sent), ['continue', '\r']);
  assert.equal(await page.inputValue(BOX), 'half a mess');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cw-compose-text', 'the keyboard stays');
  assert.equal(await page.locator('#cw-replies').isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should let the quick replies be changed, and bring the first ones back', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const edit = async (lines) => {
    await page.tap('#cw-replies button[aria-label="Change the quick replies"]');
    await page.fill('#cw-replies-dialog textarea', lines);
    await page.tap('#cw-replies-dialog button[type=submit]');
    return page.locator('#cw-replies button').allTextContents();
  };
  await page.tap(REPLIES);
  assert.deepEqual(await edit(' run the tests \n\nno'), ['run the tests', 'no', '']);
  await page.reload();
  await page.waitForSelector(REPLIES);
  await page.tap(REPLIES);
  assert.deepEqual(await page.locator('#cw-replies button').allTextContents(), ['run the tests', 'no', '']);
  assert.deepEqual(await edit(''), ['yes', 'continue', 'anything else', '/compact', '']);
  await context.close();
});
